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
 * - Aliased documents (Mohamed 2026-12-02): the NDA pledge and the
 *   social-media papers are the SAME single document ("التعهد هو هو
 *   السوشيال ميديا") — one upload satisfies both slots. Likewise the
 *   selfie and the white-background photo are interchangeable ("لو فيه
 *   صورة سيلفي مش لازم صورة اليونيفورم والعكس صحيح") — one uploaded
 *   photo satisfies both slots. Each pair is listed only once in the
 *   missing list when neither is present.
 */

import {
  FAMILY_CONTACTS_MIN,
  RECEIPT_AMANAH_AMOUNT_EGP,
  RECEIPT_AMANAH_KIND,
  RECEIPTS_REQUIRED,
  RECEIPTS_TOTAL_EGP,
} from './config';
import { normalizeVehiclePlan } from './vehiclePlan';
import { isValidMohamedException, type MohamedException } from './activation';
import { parseIsoDate } from './dates';

export const PAPER_TYPES = [
  'id_card_front',
  'id_card_back',
  'license_front',
  'license_back',
  'uniform_selfie',
  'white_background_photo',
  'insurance_declaration',
  'receipt',
  'nda_pledge',
  'social_media_papers',
] as const;

export type PaperType = (typeof PAPER_TYPES)[number];

/**
 * Backwards compatibility (2026-12-01, P1-6): ID and license used to be a
 * single upload each ('id_card' / 'license'). Existing rows in
 * مستندات_المرشحين_V2 keep those values — they count as the FRONT side
 * only; the back side is still required. New uploads must use the
 * front/back types (the documents API rejects the legacy values).
 * The legacy values are NOT in PAPER_TYPES so nothing new can be created
 * with them; normalizeDocType() maps them at read time.
 */
export const LEGACY_PAPER_TYPE_MAP: Readonly<Record<string, PaperType>> = {
  id_card: 'id_card_front',
  license: 'license_front',
};

/** Map a stored docType to a current PaperType (legacy → front side). */
export function normalizeDocType(docType: string): PaperType {
  const t = String(docType ?? '').trim();
  if ((PAPER_TYPES as readonly string[]).includes(t)) return t as PaperType;
  const legacy = LEGACY_PAPER_TYPE_MAP[t];
  if (legacy) return legacy;
  return t as PaperType;
}

export const PAPER_TYPE_LABELS_AR: Record<PaperType, string> = {
  id_card_front: 'بطاقة الرقم القومي — الوجه',
  id_card_back: 'بطاقة الرقم القومي — الظهر',
  license_front: 'رخصة القيادة — الوجه (للموتوسيكل فقط)',
  license_back: 'رخصة القيادة — الظهر (للموتوسيكل فقط)',
  uniform_selfie: 'صورة باليونيفورم (سيلفي)',
  white_background_photo: 'صورة خلفية بيضاء',
  insurance_declaration: 'إقرار التأمين ضد الحوادث (ببيانات الأهل)',
  receipt: 'الإيصالات (إيصالا الأمانة — نفس الإيصال مرتين × 10,000 جنيه = 20,000 جنيه)',
  nda_pledge: 'تعهد عدم النشر بعلامة طلبات / اليونيفورم',
  social_media_papers: 'أوراق السوشيال ميديا',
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

/**
 * Vehicle branching (2026-12-01, P1-6, extended with the intake
 * vehicle plan 2026-12-01): a motorcycle license is required ONLY for
 * motorcycle riders ('موتوسيكل'); bicycle riders ('عجلة') need
 * the ID only — no license at all. The candidate's vehicleType comes from
 * the candidate row (col 22); when it is missing/unknown we fail closed
 * and treat the rider as motorcycle (the stored default), so old callers
 * that do not pass a vehicle keep the previous behaviour.
 *
 * Vehicle plan (2026-12-01): when the intake `vehiclePlan` (col 57) is
 * recorded it decides — 'موتوسيكل' needs a license, 'عجلة' does not,
 * and 'معهوش وعايز يأجر' / 'معهوش وعايز يقسّط' do not either (the
 * rider has no vehicle yet; the license question is decided when he
 * actually gets a motorcycle). When no plan is recorded (legacy rows)
 * the old vehicleType rule above applies.
 */
export function isBicycleVehicle(vehicleType: unknown): boolean {
  const v = String(vehicleType ?? '').trim().toLowerCase();
  return v === 'عجلة' || v === 'bicycle' || v === 'bike';
}

/**
 * True only when a driving license is required: the recorded vehicle
 * plan is a motorcycle, or — when no plan was recorded (legacy row) —
 * the vehicleType is not a bicycle (fail-closed as motorcycle).
 */
export function isLicenseRequired(
  vehiclePlan?: unknown,
  vehicleType?: unknown
): boolean {
  const plan = normalizeVehiclePlan(vehiclePlan);
  if (plan) return plan === 'موتوسيكل';
  return !isBicycleVehicle(vehicleType);
}

export type PapersChecklist = {
  idCardFront: PaperRef | null;
  idCardBack: PaperRef | null;
  licenseFront: PaperRef | null;
  licenseBack: PaperRef | null;
  uniformSelfie: PaperRef | null;
  whiteBackgroundPhoto: PaperRef | null;
  insuranceDeclaration: (PaperRef & { familyContactsCount: number }) | null;
  receipts: Receipt[];
  ndaPledge: PaperRef | null;
  socialMediaPapers: PaperRef | null;
};

export function emptyPapersChecklist(): PapersChecklist {
  return {
    idCardFront: null,
    idCardBack: null,
    licenseFront: null,
    licenseBack: null,
    uniformSelfie: null,
    whiteBackgroundPhoto: null,
    insuranceDeclaration: null,
    receipts: [],
    ndaPledge: null,
    socialMediaPapers: null,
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

/**
 * Which paper types are still missing (receipts count as one checklist
 * item). Vehicle branching: bicycle riders never miss a license, and
 * neither do rent/installments riders (no vehicle yet) — see
 * isLicenseRequired. `vehiclePlan` (col 57) decides when recorded;
 * `vehicleType` (col 22) is the legacy fallback.
 *
 * Aliased pairs (Mohamed 2026-12-02) — one upload satisfies both slots:
 * - NDA pledge / social-media papers: the SAME single document.
 * - Selfie / white-background photo: interchangeable.
 * When neither side of a pair is present the item is listed ONCE
 * (under the first type: 'uniform_selfie', 'nda_pledge'); the existing
 * labels are unchanged.
 */
export function missingPapers(
  checklist: PapersChecklist,
  vehicleType?: unknown,
  vehiclePlan?: unknown
): PaperType[] {
  const missing: PaperType[] = [];
  if (!hasRef(checklist.idCardFront)) missing.push('id_card_front');
  if (!hasRef(checklist.idCardBack)) missing.push('id_card_back');
  if (isLicenseRequired(vehiclePlan, vehicleType)) {
    if (!hasRef(checklist.licenseFront)) missing.push('license_front');
    if (!hasRef(checklist.licenseBack)) missing.push('license_back');
  }
  if (!hasRef(checklist.uniformSelfie) && !hasRef(checklist.whiteBackgroundPhoto)) {
    missing.push('uniform_selfie');
  }
  const insurance = checklist.insuranceDeclaration;
  if (!hasRef(insurance)) {
    missing.push('insurance_declaration');
  } else if (Number(insurance.familyContactsCount ?? 0) < FAMILY_CONTACTS_MIN) {
    missing.push('insurance_declaration');
  }
  if (receiptProblems(checklist.receipts).length > 0) missing.push('receipt');
  if (!hasRef(checklist.ndaPledge) && !hasRef(checklist.socialMediaPapers)) {
    missing.push('nda_pledge');
  }
  return missing;
}

export function papersComplete(
  checklist: PapersChecklist,
  vehicleType?: unknown,
  vehiclePlan?: unknown
): boolean {
  return missingPapers(checklist, vehicleType, vehiclePlan).length === 0;
}

/**
 * Arabic labels for the missing papers, with receipt progress counted:
 * when 1 of the 2 required amanah receipts is already recorded the label
 * says so explicitly ("مسجل 1 من 2") instead of only naming the item —
 * the old label alone never told the manager how many copies were done
 * (walkthrough 2026-12-01: the manager could not tell 0 from 1 of 2).
 */
export function missingPaperLabels(
  checklist: PapersChecklist,
  vehicleType?: unknown,
  vehiclePlan?: unknown
): string[] {
  const missing = missingPapers(checklist, vehicleType, vehiclePlan);
  return missing.map((t) => {
    if (t === 'receipt') {
      const done = checklist.receipts.length;
      if (done > 0 && done < RECEIPTS_REQUIRED) {
        const amount = RECEIPT_AMANAH_AMOUNT_EGP.toLocaleString('en-US');
        const total = RECEIPTS_TOTAL_EGP.toLocaleString('en-US');
        return `الإيصالات (إيصالا الأمانة — مسجل ${done} من ${RECEIPTS_REQUIRED} × ${amount} جنيه = ${total} جنيه)`;
      }
    }
    return PAPER_TYPE_LABELS_AR[t];
  });
}

export function papersStatus(
  checklist: PapersChecklist,
  vehicleType?: unknown,
  vehiclePlan?: unknown
): 'complete' | 'incomplete' {
  return papersComplete(checklist, vehicleType, vehiclePlan) ? 'complete' : 'incomplete';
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
  mohamedUserId?: string,
  vehicleType?: unknown,
  vehiclePlan?: unknown
): LectureGateResult {
  const missing = missingPapers(checklist, vehicleType, vehiclePlan);
  if (missing.length === 0) {
    return { allowed: true, missing, exceptionApplied: false };
  }
  const exceptionApplied =
    !!mohamedUserId && isValidMohamedException(exception, mohamedUserId);
  return { allowed: exceptionApplied, missing, exceptionApplied };
}
