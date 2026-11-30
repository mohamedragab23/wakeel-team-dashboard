/**
 * Recruitment V2 — papers checklist + lecture gate (pure, Phase 1).
 *
 * Decisions from Mohamed (plan §6):
 * - §6.8: papers must be COMPLETE before lecture registration, except with
 *   a Mohamed exception (recorded, with reason).
 * - §6.9 + Mohamed's clarification 2026-11-30 20:43: receipts are recorded
 *   with amount + date + photo — and there are EXACTLY TWO, BOTH the same
 *   10,000 EGP amanah receipt (the rider signs it twice = 20,000 EGP total).
 *   The receipts list stays generic in shape, but validation requires two
 *   amanah receipts of exactly 10,000 each.
 * - Documents live in Drive folder "مستندات المرشحين" — the engine only
 *   references driveFileIds; the upload itself is a later phase.
 * - Insurance declaration carries the family contacts; at least 2 contacts
 *   are required (same rule as the existing V2 engine).
 */

import {
  FAMILY_CONTACTS_MIN,
  RECEIPT_AMANAH_AMOUNT_EGP,
  RECEIPT_AMANAH_KIND,
  RECEIPTS_REQUIRED,
  RECEIPTS_TOTAL_EGP,
} from './config';
import { isValidMohamedException, type MohamedException } from './activation';
import { parseIsoDate } from './dates';

export const PAPER_TYPES = [
  'id_card',
  'license',
  'uniform_selfie',
  'white_background_photo',
  'insurance_declaration',
  'receipt',
  'nda_pledge',
] as const;

export type PaperType = (typeof PAPER_TYPES)[number];

export const PAPER_TYPE_LABELS_AR: Record<PaperType, string> = {
  id_card: 'بطاقة الرقم القومي',
  license: 'رخصة القيادة',
  uniform_selfie: 'صورة باليونيفورم (سيلفي)',
  white_background_photo: 'صورة خلفية بيضاء',
  insurance_declaration: 'إقرار التأمين ضد الحوادث (ببيانات الأهل)',
  receipt: 'الإيصالات (إيصالا الأمانة — نفس الإيصال مرتين × 10,000 جنيه = 20,000 جنيه)',
  nda_pledge: 'تعهد عدم النشر بعلامة طلبات / اليونيفورم',
};

export type PaperRef = {
  driveFileId: string;
  driveFileName?: string;
  uploadedByUserId?: string;
  uploadedAtIso?: string;
};

/** One receipt: amount + date + photo (Mohamed §6.9 + 20:43 clarification). */
export type Receipt = {
  kind: string;
  amountEgp: number;
  dateIso: string;
  photoDriveFileId: string;
};

export type PapersChecklist = {
  idCard: PaperRef | null;
  license: PaperRef | null;
  uniformSelfie: PaperRef | null;
  whiteBackgroundPhoto: PaperRef | null;
  insuranceDeclaration: (PaperRef & { familyContactsCount: number }) | null;
  receipts: Receipt[];
  ndaPledge: PaperRef | null;
};

export function emptyPapersChecklist(): PapersChecklist {
  return {
    idCard: null,
    license: null,
    uniformSelfie: null,
    whiteBackgroundPhoto: null,
    insuranceDeclaration: null,
    receipts: [],
    ndaPledge: null,
  };
}

function hasRef(ref: PaperRef | null | undefined): ref is PaperRef {
  return !!ref && String(ref.driveFileId ?? '').trim().length > 0;
}

/**
 * Detailed receipt problems (Arabic), empty when receipts are fine.
 * Mohamed's rule (2026-11-30 20:43): EXACTLY two receipts, BOTH the same
 * 10,000 EGP amanah receipt (signed twice = 20,000 EGP total).
 */
export function receiptProblems(receipts: readonly Receipt[]): string[] {
  const problems: string[] = [];
  if (receipts.length < RECEIPTS_REQUIRED) {
    problems.push(
      `المطلوب ${RECEIPTS_REQUIRED} إيصالا أمانة — المسجل حالياً ${receipts.length}`
    );
  }
  if (receipts.length > RECEIPTS_REQUIRED) {
    problems.push(
      `المطلوب ${RECEIPTS_REQUIRED} إيصالا أمانة بالظبط — المسجل حالياً ${receipts.length}`
    );
  }
  const amanahCount = receipts.filter(
    (r) =>
      String(r.kind ?? '').trim() === RECEIPT_AMANAH_KIND &&
      Number(r.amountEgp) === RECEIPT_AMANAH_AMOUNT_EGP
  ).length;
  if (amanahCount < RECEIPTS_REQUIRED) {
    problems.push(
      `إيصالا الأمانة ${RECEIPT_AMANAH_AMOUNT_EGP} جنيه (مرتين = ${RECEIPTS_TOTAL_EGP} جنيه) غير مسجلين كاملين — المسجل ${amanahCount} من ${RECEIPTS_REQUIRED}`
    );
  }
  receipts.forEach((r, i) => {
    const n = i + 1;
    if (!(Number(r.amountEgp) > 0) || !Number.isFinite(Number(r.amountEgp))) {
      problems.push(`الإيصال ${n}: المبلغ غير صحيح`);
    }
    if (!parseIsoDate(r.dateIso)) {
      problems.push(`الإيصال ${n}: التاريخ غير صحيح`);
    }
    if (!String(r.photoDriveFileId ?? '').trim()) {
      problems.push(`الإيصال ${n}: صورة الإيصال مطلوبة`);
    }
  });
  return problems;
}

/** Which paper types are still missing (receipts count as one checklist item). */
export function missingPapers(checklist: PapersChecklist): PaperType[] {
  const missing: PaperType[] = [];
  if (!hasRef(checklist.idCard)) missing.push('id_card');
  if (!hasRef(checklist.license)) missing.push('license');
  if (!hasRef(checklist.uniformSelfie)) missing.push('uniform_selfie');
  if (!hasRef(checklist.whiteBackgroundPhoto)) missing.push('white_background_photo');
  const insurance = checklist.insuranceDeclaration;
  if (!hasRef(insurance)) {
    missing.push('insurance_declaration');
  } else if (Number(insurance.familyContactsCount ?? 0) < FAMILY_CONTACTS_MIN) {
    missing.push('insurance_declaration');
  }
  if (receiptProblems(checklist.receipts).length > 0) missing.push('receipt');
  if (!hasRef(checklist.ndaPledge)) missing.push('nda_pledge');
  return missing;
}

export function papersComplete(checklist: PapersChecklist): boolean {
  return missingPapers(checklist).length === 0;
}

export function papersStatus(
  checklist: PapersChecklist
): 'complete' | 'incomplete' {
  return papersComplete(checklist) ? 'complete' : 'incomplete';
}

export type LectureGateResult = {
  allowed: boolean;
  missing: PaperType[];
  exceptionApplied: boolean;
};

/**
 * Lecture gate (Mohamed §6.8): no lecture registration until papers are
 * complete, unless a valid Mohamed exception (recorded, with reason) is
 * supplied. The exception does NOT mark the papers complete — it only
 * permits this one registration, and the missing list is still reported.
 */
export function canRegisterLecture(
  checklist: PapersChecklist,
  exception?: MohamedException | null,
  mohamedUserId?: string
): LectureGateResult {
  const missing = missingPapers(checklist);
  if (missing.length === 0) {
    return { allowed: true, missing, exceptionApplied: false };
  }
  const exceptionApplied =
    !!mohamedUserId && isValidMohamedException(exception, mohamedUserId);
  return { allowed: exceptionApplied, missing, exceptionApplied };
}
