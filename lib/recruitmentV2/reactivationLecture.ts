/**
 * Recruitment V2 — lecture + activation for REACTIVATED riders (pure).
 *
 * Mohamed's decision 2026-12-01 00:03 ("اه بيعيد المحاضرة"): a reactivated
 * rider REPEATS the lecture. This overturns the Phase 3 assumption (he
 * does NOT go through the lecture+1 gate again, having attended one when
 * first hired) — that assumption is now deleted from reactivation.ts and
 * the reactivation route. He keeps the SAME old RiderCode
 * (Mohamed 2026-11-30 22:21).
 *
 * Flow: reactivation confirmed against the import tab
 * («إعادة_التفعيل_طلبات», only 'Approved & Created') → the manager
 * registers a lecture (no Friday, manual attendance confirmation — the
 * same rules as a new rider) → the rider attends → activation is
 * confirmed against the import tab with activation = lecture + 1
 * (or a Mohamed exception) → ONLY THEN does he land in the
 * ready-for-pickup list (pickup.ts gate).
 *
 * Papers are NOT re-required for a reactivation: his papers were already
 * submitted at first hiring. Lecture registration for a reactivation
 * therefore SKIPS the papers gate deliberately — this is a decision, not
 * an oversight. If Mohamed later wants papers re-checked, add the gate
 * here; this module's register function takes no checklist today.
 */

import { lectureDateError } from './activation';
import { parseIsoDate } from './dates';

export const REACTIVATION_LECTURE_ATTENDED = 'حاضر';
export const REACTIVATION_LECTURE_ABSENT = 'غائب';
export const REACTIVATION_ACTIVATION_CONFIRMED = 'مؤكد';

/** Lecture status of a reactivation record, derived from its stored fields. */
export type ReactivationLectureStatus =
  | 'not_registered'
  | 'registered'
  | 'attended'
  | 'absent';

export function reactivationLectureStatus(input: {
  lectureDateIso: string;
  lectureAttendance: string;
}): ReactivationLectureStatus {
  const date = String(input.lectureDateIso ?? '').trim();
  const attendance = String(input.lectureAttendance ?? '').trim();
  if (attendance === REACTIVATION_LECTURE_ATTENDED) return 'attended';
  if (attendance === REACTIVATION_LECTURE_ABSENT) return 'absent';
  if (date) return 'registered';
  return 'not_registered';
}

export type RegisterReactivationLectureResult =
  | { ok: true; lecture: { reactivationId: string; lectureDateIso: string } }
  | { ok: false; error: string };

/**
 * Register a lecture for a reactivated rider. Same date rules as a new
 * rider (valid date, no Friday) — but NO papers gate (see module header:
 * papers were already submitted at first hiring).
 */
export function registerReactivationLecture(input: {
  reactivationId: string;
  lectureDateIso: string;
}): RegisterReactivationLectureResult {
  const reactivationId = String(input.reactivationId ?? '').trim();
  if (!reactivationId) {
    return { ok: false, error: 'معرّف إعادة التفعيل مطلوب' };
  }
  const dateErr = lectureDateError(input.lectureDateIso);
  if (dateErr) return { ok: false, error: dateErr };
  return {
    ok: true,
    lecture: { reactivationId, lectureDateIso: input.lectureDateIso },
  };
}

export type ConfirmReactivationAttendanceResult =
  | {
      ok: true;
      attendance: {
        reactivationId: string;
        lectureDateIso: string;
        attended: boolean;
        absenceReason: string | null;
      };
    }
  | { ok: false; error: string };

/**
 * Confirm lecture attendance for a reactivated rider. Attending requires
 * a valid, non-Friday lecture date; absence requires a written reason
 * (same rule as the candidate flow — lectures.confirmLectureAttendance).
 */
export function confirmReactivationAttendance(input: {
  reactivationId: string;
  lectureDateIso: string;
  attended: boolean;
  absenceReason?: string;
}): ConfirmReactivationAttendanceResult {
  const reactivationId = String(input.reactivationId ?? '').trim();
  if (!reactivationId) {
    return { ok: false, error: 'معرّف إعادة التفعيل مطلوب' };
  }
  if (!parseIsoDate(input.lectureDateIso)) {
    return { ok: false, error: 'تاريخ المحاضرة غير صحيح — استخدم الصيغة YYYY-MM-DD' };
  }
  if (input.attended) {
    const dateErr = lectureDateError(input.lectureDateIso);
    if (dateErr) return { ok: false, error: dateErr };
    return {
      ok: true,
      attendance: {
        reactivationId,
        lectureDateIso: input.lectureDateIso,
        attended: true,
        absenceReason: null,
      },
    };
  }
  const reason = String(input.absenceReason ?? '').trim();
  if (!reason) {
    return { ok: false, error: 'سبب الغياب مطلوب عند تسجيل عدم الحضور' };
  }
  return {
    ok: true,
    attendance: {
      reactivationId,
      lectureDateIso: input.lectureDateIso,
      attended: false,
      absenceReason: reason,
    },
  };
}

export type CanConfirmReactivationActivationResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Gate for confirming a reactivation's activation: the rider must have
 * attended the (repeated) lecture, and must not already be confirmed.
 * The lecture+1 date rule itself is validated by the activation engine
 * (buildActivationRecord) in the route — this function is the attendance
 * gate only, so it stays unit-testable without the import tab.
 */
export function canConfirmReactivationActivation(input: {
  lectureDateIso: string;
  lectureAttendance: string;
  activationConfirmed: boolean;
}): CanConfirmReactivationActivationResult {
  if (input.activationConfirmed) {
    return { ok: false, error: 'إعادة التفعيل دي مفعَّلة بالفعل' };
  }
  const status = reactivationLectureStatus({
    lectureDateIso: input.lectureDateIso,
    lectureAttendance: input.lectureAttendance,
  });
  if (status === 'not_registered') {
    return { ok: false, error: 'لا يمكن التفعيل قبل تسجيل محاضرة لإعادة التفعيل' };
  }
  if (status === 'registered') {
    return { ok: false, error: 'لا يمكن التفعيل قبل تأكيد حضور المحاضرة' };
  }
  if (status === 'absent') {
    return { ok: false, error: 'الطيار غاب عن المحاضرة — سجّل له محاضرة جديدة أولاً' };
  }
  return { ok: true };
}
