/**
 * Recruitment V2 — distribution of REACTIVATED riders (pure).
 *
 * Mohamed's decision 2026-12-01 00:47: the recruitment manager picks the
 * supervisor for a reactivated rider too — same as for a new rider (he
 * asks Mohamed, Mohamed decides, the manager picks the supervisor's name
 * from the dashboard). So distribution is NOT admin-only: a recruitment
 * manager may distribute a reactivated rider in HIS governorate(s)
 * (pipe-list aware — WA-020 general sees all 3 governorates, WA-023
 * Seif sees الإسكندرية only); admin (Mohamed) may distribute anyone;
 * girls can never distribute.
 *
 * Gate: only AFTER pickup is done — the repeated lecture was attended,
 * the activation was confirmed (lecture+1, same old RiderCode), and the
 * equipment was re-issued. Distributing earlier is a hard error, with a
 * message naming the missing step.
 *
 * On assignment the EXISTING المناديب row is updated via upsertRiderRow
 * (supervisor D/E + status H → 'نشط' only; never duplicated, never
 * clobbers name/phone/region/join-date/contract). If no row exists for
 * the code (edge case), buildRiderRow creates it (Part Time, end =
 * activation + 1 year) — the same builder as the candidate distribution.
 * The assignment is recorded on the reactivation record itself
 * (distributedSupervisorCode / distributedByUserId / distributedAtIso,
 * cols R–T of «إعادة_تفعيل_V2») — that record is the audit trail. NO
 * funnel event is appended: the funnel counts distinct *candidates* and
 * a reactivationId would land as an orphan event (same deliberate choice
 * as the reactivation lecture steps).
 */

import { canManagerAccessCandidate } from './roles';
import { REACTIVATION_LECTURE_ATTENDED } from './reactivationLecture';

export type ReactivationDistributionInput = {
  reactivationId: string;
  riderCode: string;
  governorate: string;
  /** '' | 'حاضر' | 'غائب' — the repeated lecture's attendance. */
  lectureAttendance: string;
  /** True once activation is confirmed against the import tab (lecture+1). */
  activationConfirmed: boolean;
  /** True once the equipment was re-issued (pickup done). */
  equipmentReissued: boolean;
  /** Supervisor code already recorded on the reactivation record ('' if none). */
  distributedSupervisorCode: string;
};

export type ReactivationSupervisorInput = {
  code: string;
  name: string;
};

export type ValidateReactivationDistributionResult =
  | { ok: true; alreadyAssigned: boolean }
  | { ok: false; error: string; forbidden?: boolean };

/**
 * True when a reactivated rider has finished pickup and may be
 * distributed: repeated lecture attended, activation confirmed, and
 * equipment re-issued. Used by the reactivation page to decide when to
 * show the supervisor picker.
 */
export function isReactivationReadyForDistribution(
  r: Pick<
    ReactivationDistributionInput,
    'lectureAttendance' | 'activationConfirmed' | 'equipmentReissued'
  >
): boolean {
  return (
    String(r.lectureAttendance ?? '').trim() === REACTIVATION_LECTURE_ATTENDED &&
    r.activationConfirmed === true &&
    r.equipmentReissued === true
  );
}

export function validateReactivationDistribution(input: {
  actorRole: string;
  /** The manager's dataZone (pipe-separated governorates); ignored for admin. */
  actorGovernorate?: string;
  reactivation: ReactivationDistributionInput | null;
  supervisorCode: string;
  supervisors: readonly ReactivationSupervisorInput[];
}): ValidateReactivationDistributionResult {
  const actorRole = String(input.actorRole ?? '').trim();
  if (actorRole !== 'admin' && actorRole !== 'recruitment_manager') {
    return {
      ok: false,
      error: 'التوزيع متاح لمسئول التعيينات أو الأدمن فقط',
      forbidden: true,
    };
  }
  if (!input.reactivation) {
    return { ok: false, error: 'إعادة التفعيل غير موجودة' };
  }
  const rec = input.reactivation;
  if (actorRole === 'recruitment_manager') {
    const gov = String(input.actorGovernorate ?? '').trim();
    if (!gov || !canManagerAccessCandidate(gov, String(rec.governorate ?? ''))) {
      return {
        ok: false,
        error: 'إعادة التفعيل دي مش من محافظتك — التوزيع للمحافظات بتاعتك بس',
        forbidden: true,
      };
    }
  }
  if (String(rec.lectureAttendance ?? '').trim() !== REACTIVATION_LECTURE_ATTENDED) {
    return {
      ok: false,
      error: 'التوزيع بعد المحاضرة — الطيار المعاد تفعيله لازم يحضر المحاضرة الأول',
    };
  }
  if (rec.activationConfirmed !== true) {
    return {
      ok: false,
      error: 'التوزيع بعد التفعيل — لازم يتأكد تفعيل الطيار الأول (المحاضرة + يوم)',
    };
  }
  if (rec.equipmentReissued !== true) {
    return {
      ok: false,
      error: 'التوزيع بعد الاستلام — لازم تُعاد صرف المعدات للطيار الأول',
    };
  }
  const supervisorCode = String(input.supervisorCode ?? '').trim();
  if (!supervisorCode) {
    return { ok: false, error: 'كود المشرف مطلوب' };
  }
  const supervisor = input.supervisors.find(
    (s) => String(s.code ?? '').trim() === supervisorCode
  );
  if (!supervisor) {
    return {
      ok: false,
      error: `المشرف «${supervisorCode}» غير موجود في ورقة المشرفين — اختر مشرفاً من القائمة`,
    };
  }
  if (String(rec.distributedSupervisorCode ?? '').trim() === supervisorCode) {
    return { ok: true, alreadyAssigned: true };
  }
  return { ok: true, alreadyAssigned: false };
}
