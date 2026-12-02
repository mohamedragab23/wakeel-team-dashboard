/**
 * Recruitment V2 — lecture registration + attendance (pure, Phase 3).
 *
 * Wires the Phase 1 engines into the lecture step (Mohamed §6.4 + §6.8):
 * - the recruitment manager registers the lecture and confirms attendance
 *   manually on the dashboard;
 * - papers must be COMPLETE before lecture registration, except with a
 *   Mohamed exception (recorded, with reason) — papers.ts gate;
 * - no lecture on Friday (activation.ts rule).
 *
 * The lecture itself is Talabat's — the dashboard only records the plan
 * and the manager's attendance confirmation. Persistence is the candidate
 * row (lecturePlannedDate / lectureDate / lectureAttendance /
 * lectureAbsenceReason / lectureConfirmed) plus funnel events; no new tab.
 */

import { lectureDateError } from './activation';
import {
  canRegisterLecture,
  missingPaperLabels,
  type LectureGateResult,
  type PapersChecklist,
} from './papers';
import type { MohamedException } from './activation';
import { parseIsoDate } from './dates';

export type LectureRegistration = {
  candidateId: string;
  lectureDateIso: string;
  exceptionApplied: boolean;
  missingPapers: LectureGateResult['missing'];
  /** P2-10 — true when this call replaced an already-registered lecture. */
  rescheduled: boolean;
};

export type RegisterLectureResult =
  | { ok: true; lecture: LectureRegistration }
  | { ok: false; error: string };

/**
 * Register a lecture for a candidate. Fails closed when the date is a
 * Friday / invalid, or when papers are incomplete without a valid Mohamed
 * exception (the missing list is still reported in the error).
 *
 * P2-10 — reschedule: passing `existingLectureDateIso` (the currently
 * registered lecture, if any) marks the result `rescheduled: true`, but
 * the rules are EXACTLY the same as first scheduling — Friday block +
 * papers gate (+ Mohamed exception) are re-checked for the new date.
 * A lecture whose attendance was already confirmed ('حضر') cannot be
 * rescheduled — activation is the next step then; pass
 * `alreadyAttended: true` to enforce that.
 */
export function registerLecture(input: {
  candidateId: string;
  lectureDateIso: string;
  checklist: PapersChecklist;
  exception?: MohamedException | null;
  mohamedUserId: string;
  /** Candidate's vehicleType ('موتوسيكل' | 'عجلة') — bicycle riders need no license. */
  vehicleType?: unknown;
  /** Intake vehiclePlan ('موتوسيكل' | 'عجلة' | 'معهوش وعايز يأجر' | 'معهوش وعايز يقسّط') — rent/installments riders need no license; decides before vehicleType. */
  vehiclePlan?: unknown;
  /** Currently registered lecture date, if any — set for a reschedule. */
  existingLectureDateIso?: string | null;
  /** True when attendance was already confirmed — blocks rescheduling. */
  alreadyAttended?: boolean;
}): RegisterLectureResult {
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) return { ok: false, error: 'معرّف المرشح مطلوب' };
  if (input.alreadyAttended) {
    return {
      ok: false,
      error: 'تم تأكيد حضور المحاضرة بالفعل — لا يمكن إعادة جدولة محاضرة محضورة؛ الخطوة التالية هي التفعيل',
    };
  }
  const dateErr = lectureDateError(input.lectureDateIso);
  if (dateErr) return { ok: false, error: dateErr };
  const gate = canRegisterLecture(
    input.checklist,
    input.exception ?? null,
    input.mohamedUserId,
    input.vehicleType,
    input.vehiclePlan
  );
  if (!gate.allowed) {
    // missingPaperLabels (not the bare labels): it counts receipt
    // progress — "مسجل 1 من 2" — so the manager can tell how many of
    // the two required amanah receipts are already recorded.
    const missing = missingPaperLabels(
      input.checklist,
      input.vehicleType,
      input.vehiclePlan
    ).join('، ');
    return {
      ok: false,
      error:
        `الورق غير مكتمل — لا يمكن تسجيل المحاضرة قبل اكتمال الورق ` +
        `(الناقص: ${missing})، إلا باستثناء مبرر من محمد.`,
    };
  }
  return {
    ok: true,
    lecture: {
      candidateId,
      lectureDateIso: input.lectureDateIso,
      exceptionApplied: gate.exceptionApplied,
      missingPapers: gate.missing,
      rescheduled: Boolean(String(input.existingLectureDateIso ?? '').trim()),
    },
  };
}

/**
 * Lecture attendance value for "won't attend at all" (P2-11). Stored in
 * the candidate row's lectureAttendance column (col 8) — the same column
 * as 'حضر' / 'غائب' / 'لم يحضر', so no new sheet column is needed; the
 * reason lives in the existing lectureAbsenceReason column (col 49).
 * Also added to LECTURE_ATTENDANCE_VALUES so the legacy sheet parser
 * reads it through instead of falling back to 'لم يحضر'.
 */
export const LECTURE_WILL_NOT_ATTEND_VALUE = 'لن يحضر أبداً';

export type LectureAttendanceRecord = {
  candidateId: string;
  lectureDateIso: string;
  attended: boolean;
  absenceReason: string | null;
  /** P2-11 — true when the manager recorded "won't attend at all". */
  willNotAttend: boolean;
};

export type ConfirmAttendanceResult =
  | { ok: true; attendance: LectureAttendanceRecord }
  | { ok: false; error: string };

/**
 * Confirm lecture attendance. Attending requires a valid, non-Friday
 * lecture date; absence requires a written reason (existing rule from
 * the legacy pipeline — validateLectureAttendancePatch).
 *
 * P2-11 — `willNotAttend: true` records "won't attend at all" after an
 * absence: attended stays false, a reason is still mandatory, and the
 * record is flagged so the API stores lectureAttendance =
 * 'لن يحضر أبداً' instead of 'غائب'. It cannot be combined with
 * attended=true.
 */
export function confirmLectureAttendance(input: {
  candidateId: string;
  lectureDateIso: string;
  attended: boolean;
  absenceReason?: string;
  willNotAttend?: boolean;
}): ConfirmAttendanceResult {
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) return { ok: false, error: 'معرّف المرشح مطلوب' };
  if (!parseIsoDate(input.lectureDateIso)) {
    return { ok: false, error: 'تاريخ المحاضرة غير صحيح — استخدم الصيغة YYYY-MM-DD' };
  }
  if (input.attended) {
    if (input.willNotAttend) {
      return { ok: false, error: 'لا يمكن تسجيل حضور و"لن يحضر أبداً" معاً' };
    }
    const dateErr = lectureDateError(input.lectureDateIso);
    if (dateErr) return { ok: false, error: dateErr };
    return {
      ok: true,
      attendance: {
        candidateId,
        lectureDateIso: input.lectureDateIso,
        attended: true,
        absenceReason: null,
        willNotAttend: false,
      },
    };
  }
  const reason = String(input.absenceReason ?? '').trim();
  if (!reason) {
    return {
      ok: false,
      error: input.willNotAttend
        ? 'سبب عدم الحضور نهائياً مطلوب عند تسجيل "لن يحضر أبداً"'
        : 'سبب الغياب مطلوب عند تسجيل عدم الحضور',
    };
  }
  return {
    ok: true,
    attendance: {
      candidateId,
      lectureDateIso: input.lectureDateIso,
      attended: false,
      absenceReason: reason,
      willNotAttend: input.willNotAttend === true,
    },
  };
}
