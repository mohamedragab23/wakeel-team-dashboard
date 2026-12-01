/**
 * SRS-014 Phase B — pure validation / pipeline helpers (flag-aware callers).
 */
import { isRiderCode, normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { activationDateError, lectureDateError } from '@/lib/recruitmentV2/activation';
import {
  CONTACT_RELATIONSHIP_VALUES,
  type Candidate,
  type ContactRelationship,
  type RecruitmentPipelineStage,
} from './types';

/** User-facing activation block when contacts < 2 and no Admin exception. */
export const ACTIVATION_CONTACTS_BLOCKED_AR =
  'لا يمكن تفعيل المندوب قبل تسجيل جهتي اتصال على الأقل، أو الحصول على موافقة الإدارة على الاستثناء.';

export function normalizeSecurityFeeInput(
  value: unknown
): 'PAID' | 'NOT_PAID' | null {
  const v = String(value ?? '')
    .trim()
    .toUpperCase();
  if (v === 'PAID') return 'PAID';
  if (v === 'NOT_PAID' || v === 'UNPAID') return 'NOT_PAID';
  return null;
}

/** Digits-only phone for duplicate checks (not for display). */
export function normalizeIdentityPhone(phone: string): string {
  return String(phone ?? '').replace(/\D/g, '');
}

/** Sheets may strip a leading 0 when a phone is stored as a number. */
export function phonesMatchForDuplicate(a: string, b: string): boolean {
  const da = normalizeIdentityPhone(a);
  const db = normalizeIdentityPhone(b);
  if (da.length < 8 || db.length < 8) return false;
  if (da === db) return true;
  return da.replace(/^0+/, '') === db.replace(/^0+/, '');
}

export function normalizeNationalId(id: string): string {
  return String(id ?? '').replace(/\D/g, '');
}

export function isValidContactRelationship(value: string): value is ContactRelationship {
  return (CONTACT_RELATIONSHIP_VALUES as readonly string[]).includes(value);
}

export function validateContactInput(input: {
  name: string;
  relationship: string;
  relationshipOther?: string;
  phone: string;
}): string | null {
  if (!input.name.trim() || !input.phone.trim()) {
    return 'الاسم ورقم الهاتف مطلوبان';
  }
  if (!isValidContactRelationship(input.relationship.trim())) {
    return 'صلة القرابة غير صالحة';
  }
  if (input.relationship.trim() === 'أخرى' && !String(input.relationshipOther ?? '').trim()) {
    return 'يجب توضيح صلة القرابة عند اختيار "أخرى"';
  }
  return null;
}

/** Rider codes are numeric (existing system); reject supervisor WA- codes. */
export function validateRiderCodeForActivation(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'كود المندوب مطلوب عند التفعيل';
  const normalized = normalizeRiderCodeForPerformance(trimmed);
  if (!normalized || !isRiderCode(normalized)) {
    return 'كود المندوب غير صالح (يجب أن يكون رقماً فقط حسب النظام الحالي)';
  }
  return null;
}

export function validateLectureAttendancePatch(
  existing: Candidate,
  patch: Partial<Candidate>
): string | null {
  const nextAttendance = patch.lectureAttendance ?? existing.lectureAttendance;
  const attendanceTouched =
    patch.lectureAttendance !== undefined ||
    patch.lectureDate !== undefined ||
    patch.lectureAbsenceReason !== undefined;

  if (!attendanceTouched) return null;

  if (nextAttendance === 'حضر') {
    const date = String(patch.lectureDate ?? existing.lectureDate ?? '').trim();
    if (!date) {
      return 'تاريخ حضور المحاضرة مطلوب عند اختيار حضر';
    }
    return null;
  }

  // P2-11 — 'لن يحضر أبداً' is an absence too: a written reason is
  // required, same as 'لم يحضر' / 'غائب'.
  const isAbsent =
    nextAttendance === 'لم يحضر' ||
    nextAttendance === 'غائب' ||
    nextAttendance === 'لن يحضر أبداً';
  if (isAbsent) {
    const reason = String(patch.lectureAbsenceReason ?? existing.lectureAbsenceReason ?? '').trim();
    if (!reason) {
      return 'سبب عدم الحضور مطلوب عند اختيار لم يحضر';
    }
  }

  return null;
}

/**
 * P0-2 — legacy activation bypass closed (2026-12-01 audit): activation via
 * the legacy PUT may only happen under the V2 rules — the same rules the V2
 * lectures page enforces (lib/recruitmentV2/activation.ts):
 * (a) lecture attendance is confirmed ('حضر' + a lecture date),
 * (b) activation date = lecture date + 1 day (no Mohamed-exception channel
 *     exists on the legacy PUT — an exception goes through the V2
 *     activation route only),
 * (c) the lecture date is not a Friday (no lectures on Friday; note this is
 *     the LECTURE date — a Thursday lecture legitimately activates on a
 *     Friday, exactly as the V2 route allows),
 * (d) the papers gate + (e) the import-tab rider-code match are async
 *     sheet reads and live in validateRecruitmentV2Activation
 *     (lib/recruitment/recruitmentV2.ts), which the PUT route calls when
 *     V2 is ON.
 * The hand-written rider code / manual activation date are also removed
 * from the legacy UI; this validator is the server-side backstop for any
 * direct API call.
 */
export function validateActivationPatch(
  existing: Candidate,
  patch: Partial<Candidate>
): string | null {
  const nextStatus = patch.activationStatus ?? existing.activationStatus;
  const nextConfirmed = patch.activationConfirmed ?? existing.activationConfirmed;
  const becomingActivated =
    nextStatus === 'مفعل - تم القبول' && existing.activationStatus !== 'مفعل - تم القبول';
  /** Confirm-only path must also require an authoritative riderCode (never invent one). */
  const becomingConfirmedActivated =
    nextConfirmed === 'مؤكد' && existing.activationConfirmed !== 'مؤكد';
  const becomingRejected =
    nextStatus === 'مرفوض' && existing.activationStatus !== 'مرفوض';

  const activationTouched =
    patch.activationStatus !== undefined ||
    patch.activationConfirmed !== undefined ||
    patch.activationDate !== undefined ||
    patch.activationNotActivatedReason !== undefined;

  if (becomingActivated || becomingConfirmedActivated) {
    const codeErr = validateRiderCodeForActivation(patch.riderCode ?? existing.riderCode);
    if (codeErr) return codeErr;
    // (a) Lecture attendance must be confirmed — attendance 'حضر' plus a
    // recorded lecture date. A bare lectureConfirmed='مؤكد' without an
    // attended lecture does NOT count (V2 activation route rule).
    const nextAttendance = patch.lectureAttendance ?? existing.lectureAttendance;
    const lectureDate = String(patch.lectureDate ?? existing.lectureDate ?? '').trim();
    if (nextAttendance !== 'حضر' || !lectureDate) {
      return 'لا يمكن التفعيل قبل تأكيد حضور المحاضرة';
    }
    // (c) No lecture on Friday + lecture date must be a real calendar date.
    const lectureErr = lectureDateError(lectureDate);
    if (lectureErr) return lectureErr;
    // (b) Activation date is required and must be lecture date + 1 day.
    const activationDate = String(
      patch.activationDate ?? existing.activationDate ?? ''
    ).trim();
    if (!activationDate) {
      return 'تاريخ التفعيل مطلوب عند التفعيل';
    }
    const dateErr = activationDateError({
      lectureDateIso: lectureDate,
      activationDateIso: activationDate,
      exception: null,
      mohamedUserId: '',
    });
    if (dateErr) return dateErr;
  }

  if (becomingRejected || (activationTouched && nextStatus === 'مرفوض')) {
    const reason = (patch.activationNotActivatedReason ?? existing.activationNotActivatedReason).trim();
    if (!reason) {
      return 'سبب عدم التفعيل مطلوب';
    }
  }

  return null;
}

/**
 * P0-3 — True when the patch newly assigns (or re-assigns) a final Ops
 * supervisor: a non-empty finalAssignedSupervisorCode that differs from
 * the one already on the candidate. A re-save that re-sends the same
 * supervisor is NOT a new assignment (no المناديب write).
 */
export function isNewFinalAssignment(
  existing: Candidate,
  patch: Partial<Candidate>
): boolean {
  if (patch.finalAssignedSupervisorCode === undefined) return false;
  const next = String(patch.finalAssignedSupervisorCode ?? '').trim();
  const prev = String(existing.finalAssignedSupervisorCode ?? '').trim();
  return next !== '' && next !== prev;
}

/** Equipment handover YES/NO with date/reason — recruitment onboarding only. */
export function validateEquipmentHandoverPatch(
  existing: Candidate,
  patch: Partial<Candidate>
): string | null {
  const nextStatus = patch.equipmentStatus ?? existing.equipmentStatus;
  const touched =
    patch.equipmentStatus !== undefined ||
    patch.equipmentDate !== undefined ||
    patch.equipmentNotReceivedReason !== undefined;
  if (!touched) return null;

  if (nextStatus === 'تم الاستلام') {
    const date = String(patch.equipmentDate ?? existing.equipmentDate ?? '').trim();
    if (!date) return 'تاريخ استلام المعدات مطلوب عند اختيار تم الاستلام';
    return null;
  }
  if (nextStatus === 'لم يستلم') {
    const reason = String(
      patch.equipmentNotReceivedReason ?? existing.equipmentNotReceivedReason ?? ''
    ).trim();
    if (!reason) return 'سبب عدم الاستلام مطلوب عند اختيار لم يستلم';
  }
  return null;
}

export function deriveRecruitmentPipelineStage(c: Candidate): RecruitmentPipelineStage {
  const activated = c.activationStatus === 'مفعل - تم القبول' || c.activationConfirmed === 'مؤكد';
  const notActivated = c.activationStatus === 'مرفوض';
  // P2-11 — won't attend at all: terminal lecture state, with a reason in
  // lectureAbsenceReason. Checked before the generic absent branches so a
  // won't-attend rider is never shown as merely awaiting a lecture.
  if (!activated && !notActivated && c.lectureAttendance === 'لن يحضر أبداً') {
    return 'will_not_attend';
  }
  const attended = c.lectureAttendance === 'حضر' || c.lectureConfirmed === 'مؤكد';
  const absent =
    c.lectureAttendance === 'لم يحضر' ||
    c.lectureAttendance === 'غائب' ||
    c.lectureAttendance === 'لن يحضر أبداً';
  const planned = Boolean(c.lecturePlannedDate.trim());
  const today = new Date().toISOString().slice(0, 10);
  const lectureDue = planned && c.lecturePlannedDate <= today;
  const hasOps = Boolean(c.finalAssignedSupervisorCode.trim());

  if (activated && !hasOps) return 'activated_awaiting_ops_assignment';
  if (activated) return 'activated';
  if (notActivated) return 'not_activated';
  if (attended) return 'attended_awaiting_activation';
  if (absent && planned && Boolean(c.lectureAbsenceReason.trim()) && c.lecturePlannedDate > (c.lectureDate || '')) {
    // new planned date after absence → rescheduled
    if (c.lecturePlannedDate && c.lectureDate && c.lecturePlannedDate > c.lectureDate) {
      return 'rescheduled';
    }
  }
  if (absent && lectureDue && c.lectureConfirmed !== 'مؤكد') return 'absent';
  if (planned && !attended) {
    if (lectureDue) return 'absent'; // awaiting confirmation after due date
    return 'awaiting_lecture';
  }
  if (c.hiringDecision === 'هيشتغل' && planned) return 'awaiting_lecture';
  return 'other';
}

export const PIPELINE_STAGE_LABELS_AR: Record<RecruitmentPipelineStage, string> = {
  awaiting_lecture: 'مستني المحاضرة',
  absent: 'غاب — يحتاج تأكيد أو إعادة محاضرة',
  rescheduled: 'محاضرة معاد جدولتها',
  will_not_attend: 'لن يحضر المحاضرة أبداً',
  attended_awaiting_activation: 'حضر — مستني التفعيل وكود المندوب',
  activated: 'اكتمل التعيين',
  not_activated: 'مرفوض / غير مفعّل',
  activated_awaiting_ops_assignment: 'اتفعّل — مستني تعيين مشرف التشغيل (Admin)',
  other: 'مقدم / بيانات أولية',
};
