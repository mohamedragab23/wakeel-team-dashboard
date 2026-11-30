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
  PAPER_TYPE_LABELS_AR,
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
};

export type RegisterLectureResult =
  | { ok: true; lecture: LectureRegistration }
  | { ok: false; error: string };

/**
 * Register a lecture for a candidate. Fails closed when the date is a
 * Friday / invalid, or when papers are incomplete without a valid Mohamed
 * exception (the missing list is still reported in the error).
 */
export function registerLecture(input: {
  candidateId: string;
  lectureDateIso: string;
  checklist: PapersChecklist;
  exception?: MohamedException | null;
  mohamedUserId: string;
}): RegisterLectureResult {
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) return { ok: false, error: 'معرّف المرشح مطلوب' };
  const dateErr = lectureDateError(input.lectureDateIso);
  if (dateErr) return { ok: false, error: dateErr };
  const gate = canRegisterLecture(
    input.checklist,
    input.exception ?? null,
    input.mohamedUserId
  );
  if (!gate.allowed) {
    const missing = gate.missing.map((t) => PAPER_TYPE_LABELS_AR[t]).join('، ');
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
    },
  };
}

export type LectureAttendanceRecord = {
  candidateId: string;
  lectureDateIso: string;
  attended: boolean;
  absenceReason: string | null;
};

export type ConfirmAttendanceResult =
  | { ok: true; attendance: LectureAttendanceRecord }
  | { ok: false; error: string };

/**
 * Confirm lecture attendance. Attending requires a valid, non-Friday
 * lecture date; absence requires a written reason (existing rule from
 * the legacy pipeline — validateLectureAttendancePatch).
 */
export function confirmLectureAttendance(input: {
  candidateId: string;
  lectureDateIso: string;
  attended: boolean;
  absenceReason?: string;
}): ConfirmAttendanceResult {
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) return { ok: false, error: 'معرّف المرشح مطلوب' };
  if (!parseIsoDate(input.lectureDateIso)) {
    return { ok: false, error: 'تاريخ المحاضرة غير صحيح — استخدم الصيغة YYYY-MM-DD' };
  }
  if (input.attended) {
    const dateErr = lectureDateError(input.lectureDateIso);
    if (dateErr) return { ok: false, error: dateErr };
    return {
      ok: true,
      attendance: {
        candidateId,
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
      candidateId,
      lectureDateIso: input.lectureDateIso,
      attended: false,
      absenceReason: reason,
    },
  };
}
