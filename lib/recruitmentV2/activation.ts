/**
 * Recruitment V2 — activation rules (pure, Phase 1; repointed Phase 3).
 *
 * Decisions from Mohamed (plan §6):
 * - §6.6: activation date MUST be lecture date + 1 day, and no lecture on
 *   Friday — enforced as engine rules, with an admin (Mohamed) exception
 *   that must carry a recorded reason.
 * - §6.5 (CORRECTED 2026-11-30 21:51): there is NO Looker confirmation.
 *   "Activated" means the rider activated AND appears in Talabat's
 *   activated-riders import tab («الطيارين_المفعلين_طلبات» in the
 *   production sheet). Confirmation records the import evidence (the
 *   RiderCode as read from the import tab + its sheet row) — the code is
 *   never invented, and a confirmation whose code does not match the
 *   record is rejected.
 * - OPEN (not decided): who creates the المناديب row / where the RiderCode
 *   comes from. Activation linking therefore REQUIRES an existing المناديب
 *   row: the rider code must be valid and is never invented here.
 */

import { isRiderCode, normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { addDaysIso, isFridayIso, parseIsoDate } from './dates';

/** An exception granted by Mohamed (the manager/COO). Reason is mandatory. */
export type MohamedException = {
  grantedByUserId: string;
  reason: string;
  grantedAtIso?: string;
};

/**
 * A Mohamed exception is valid only when it names Mohamed's user id and
 * carries a non-empty reason. The caller passes the expected Mohamed user
 * id (configured at deploy time); the engine never hardcodes who Mohamed is.
 */
export function isValidMohamedException(
  exception: MohamedException | null | undefined,
  mohamedUserId: string
): boolean {
  if (!exception) return false;
  const by = String(exception.grantedByUserId ?? '').trim();
  const reason = String(exception.reason ?? '').trim();
  const expected = String(mohamedUserId ?? '').trim();
  if (!by || !expected || by !== expected) return false;
  return reason.length > 0;
}

export const LECTURE_FRIDAY_AR =
  'لا توجد محاضرات يوم الجمعة — اختر يوماً آخر لميعاد المحاضرة';
export const LECTURE_DATE_INVALID_AR =
  'تاريخ المحاضرة غير صحيح — استخدم الصيغة YYYY-MM-DD';

export function lectureDateError(lectureDateIso: string): string | null {
  if (!parseIsoDate(lectureDateIso)) return LECTURE_DATE_INVALID_AR;
  if (isFridayIso(lectureDateIso)) return LECTURE_FRIDAY_AR;
  return null;
}

export function activationDateError(input: {
  lectureDateIso: string;
  activationDateIso: string;
  exception?: MohamedException | null;
  mohamedUserId: string;
}): string | null {
  const { lectureDateIso, activationDateIso } = input;
  if (!parseIsoDate(lectureDateIso)) return LECTURE_DATE_INVALID_AR;
  if (!parseIsoDate(activationDateIso)) {
    return 'تاريخ التفعيل غير صحيح — استخدم الصيغة YYYY-MM-DD';
  }
  const expected = addDaysIso(lectureDateIso, 1);
  if (activationDateIso === expected) return null;
  if (isValidMohamedException(input.exception, input.mohamedUserId)) return null;
  return (
    `تاريخ التفعيل يجب أن يكون اليوم التالي للمحاضرة ` +
    `(محاضرة ${lectureDateIso} → تفعيل ${expected}) — أو استثناء مبرر من محمد`
  );
}

export function riderCodeError(riderCode: string): string | null {
  const trimmed = String(riderCode ?? '').trim();
  if (!trimmed) return 'كود المندوب مطلوب عند التفعيل';
  const normalized = normalizeRiderCodeForPerformance(trimmed);
  if (!normalized || !isRiderCode(normalized)) {
    return 'كود المندوب غير صالح (يجب أن يكون رقماً فقط حسب النظام الحالي)';
  }
  return null;
}

/**
 * P2-13 — why a V2 activation did NOT happen, persisted on the candidate
 * (activationNotActivatedReason, col 50) so the reason is visible later
 * on the lectures page instead of living only in an error toast.
 * Kinds: the lecture was never attended; the rider was not found in the
 * Talabat import tab (or the import could not be read); any other
 * validation failure (Friday lecture, activation date ≠ lecture + 1,
 * invalid code). `detail` is the underlying error text when there is
 * one — it is stored verbatim for the import/validation kinds so the
 * exact cause survives.
 */
export type ActivationFailureKind = 'not_attended' | 'import_not_found' | 'validation';

export function buildNotActivatedReason(
  kind: ActivationFailureKind,
  detail: string
): string {
  const d = String(detail ?? '').trim();
  switch (kind) {
    case 'not_attended':
      return 'لم يتم التفعيل — لم يُؤكَّد حضور المحاضرة بعد';
    case 'import_not_found':
      return (
        d ||
        'لم يتم التفعيل — الطيار غير موجود في تاب الاستيراد «الطيارين_المفعلين_طلبات»'
      );
    case 'validation':
      return d || 'لم يتم التفعيل — راجع شروط التفعيل (المحاضرة + يوم، والكود من تاب الاستيراد)';
  }
}

export type ActivationStatus = 'pending_import' | 'confirmed';

export type ActivationRecord = {
  candidateId: string;
  lectureDateIso: string;
  activationDateIso: string;
  riderCode: string;
  status: ActivationStatus;
  /** True once the activation is confirmed against the import tab. */
  importConfirmed: boolean;
  confirmedByUserId: string | null;
  confirmedAtIso: string | null;
  /** Import-tab evidence: the row the code was read from. */
  importSheetRow: number | null;
  importSheetTitle: string | null;
  exception: MohamedException | null;
};

export type ActivationBuildResult =
  | { ok: true; record: ActivationRecord }
  | { ok: false; error: string };

/**
 * Build an activation record. Validates: lecture date (not Friday),
 * activation = lecture + 1 (unless a valid Mohamed exception), and a valid
 * rider code that already exists in المناديب (the code is checked by the
 * caller against the sheet; the engine never invents a row — see §6 open Q).
 * The record starts as `pending_import` until the activation is confirmed
 * against the imported Talabat tab (the code read from there).
 */
export function buildActivationRecord(input: {
  candidateId: string;
  lectureDateIso: string;
  activationDateIso: string;
  riderCode: string;
  exception?: MohamedException | null;
  mohamedUserId: string;
}): ActivationBuildResult {
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) return { ok: false, error: 'معرّف المرشح مطلوب' };
  const lectureErr = lectureDateError(input.lectureDateIso);
  if (lectureErr) return { ok: false, error: lectureErr };
  const activationErr = activationDateError(input);
  if (activationErr) return { ok: false, error: activationErr };
  const codeErr = riderCodeError(input.riderCode);
  if (codeErr) return { ok: false, error: codeErr };
  return {
    ok: true,
    record: {
      candidateId,
      lectureDateIso: input.lectureDateIso,
      activationDateIso: input.activationDateIso,
      riderCode: normalizeRiderCodeForPerformance(input.riderCode),
      status: 'pending_import',
      importConfirmed: false,
      confirmedByUserId: null,
      confirmedAtIso: null,
      importSheetRow: null,
      importSheetTitle: null,
      exception: input.exception ?? null,
    },
  };
}

/**
 * Confirm the activation against the imported Talabat tab (Mohamed's
 * correction 2026-11-30 21:51 — NO Looker): the rider was found in
 * «الطيارين_المفعلين_طلبات» and the RiderCode was read from that row.
 * The confirming code MUST match the record's code — a mismatch means the
 * wrong import row was used and the confirmation is rejected.
 * Idempotent — confirming an already-confirmed record returns it unchanged.
 */
export function confirmActivationAgainstImport(
  record: ActivationRecord,
  input: {
    confirmedByUserId: string;
    confirmedAtIso: string;
    riderCode: string;
    importSheetRow: number;
    importSheetTitle: string;
  }
): ActivationRecord {
  if (!record.activationDateIso) {
    throw new Error('لا يمكن تأكيد تفعيل بدون تاريخ تفعيل');
  }
  if (record.status === 'confirmed') return record;
  const by = String(input.confirmedByUserId ?? '').trim();
  if (!by) {
    throw new Error('اسم من أكد التفعيل مطلوب');
  }
  if (!parseIsoDate(String(input.confirmedAtIso ?? '').slice(0, 10))) {
    throw new Error('تاريخ التأكيد غير صحيح');
  }
  const code = normalizeRiderCodeForPerformance(String(input.riderCode ?? '').trim());
  if (!code || code !== record.riderCode) {
    throw new Error(
      'كود التفعيل المقروء من تاب الاستيراد لا يطابق كود المرشح — التأكيد مرفوض'
    );
  }
  if (!Number.isInteger(input.importSheetRow) || input.importSheetRow < 2) {
    throw new Error('رقم صف الاستيراد غير صحيح');
  }
  if (!String(input.importSheetTitle ?? '').trim()) {
    throw new Error('اسم تاب الاستيراد مطلوب');
  }
  return {
    ...record,
    status: 'confirmed',
    importConfirmed: true,
    confirmedByUserId: by,
    confirmedAtIso: input.confirmedAtIso,
    importSheetRow: input.importSheetRow,
    importSheetTitle: String(input.importSheetTitle).trim(),
  };
}
