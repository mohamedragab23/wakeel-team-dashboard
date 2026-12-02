/**
 * Recruitment V2 — girl intake (pure, Phase 2).
 *
 * An advertising girl enters an applicant she talked to on WhatsApp / a
 * social page (Mohamed §6.1). The intake creates a candidate row in
 * مرشحين_التعيين (52 legacy cols + the 5 V2 cols) with the girl and the ad
 * as the source, plus a `girl_intake` funnel event and a notification row
 * for the governorate's recruitment manager (built by funnel.ts).
 *
 * Phone comparison follows the existing duplicate-guard convention
 * (digits only, ignore a leading zero / the +20 country code).
 */

import { defaultCandidateFields, type Candidate } from '@/lib/recruitment/types';
import { candidateToRow } from '@/lib/recruitment/recruitmentSheetParser';
import { CANDIDATE_V2_COLS } from './store';
import {
  normalizeVehiclePlan,
  vehicleTypeForPlan,
  type VehiclePlan,
} from './vehiclePlan';

// INTAKE_GOVERNORATES lives in ./governorates (import-free) so 'use
// client' pages can use the list without pulling in ./store →
// lib/googleSheets → next/headers (that chain broke the Netlify
// production build, deploy 6b0e07a6, 2026-12-01). Re-exported here so
// server code keeps importing it from intake.ts.
export { INTAKE_GOVERNORATES } from './governorates';

export type IntakeInput = {
  fullName: string;
  phone: string;
  governorate: string;
  zone?: string;
  adId?: string;
  adTitle?: string;
  notes?: string;
  /**
   * P1-4: did the applicant work at Talabat before? When 'نعم' the intake
   * form asks for his rider code, which is then linked through the
   * link-rider-code API (validated against the live المناديب sheet) —
   * the code itself is NEVER written here, only the worked-before flag.
   */
  workedBefore?: 'نعم' | 'لا';
  /**
   * What the rider will work with — exactly one of VEHICLE_PLAN_VALUES
   * (موتوسيكل / عجلة / معهوش وعايز يأجر / معهوش وعايز يقسّط). Stored
   * in the NEW append-only V2 column `vehiclePlan` (col 57) — see
   * vehiclePlan.ts for why this is a separate field and NOT an
   * extension of vehicleType (col 22). Required at intake.
   */
  vehiclePlan?: VehiclePlan | string;
};

/** Digits only, drop an Egypt +20 prefix and one leading zero. */
export function normalizePhoneForCompare(phone: string): string {
  let digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.startsWith('20')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

/**
 * Canonical Egyptian mobile for storage: `01XXXXXXXXX` (11 digits).
 *
 * Girls paste numbers copied from WhatsApp (`+20 101 234 5678`), and
 * intake rows are written with USER_ENTERED — Sheets parses a leading
 * `+` as a formula, so the cell becomes `#ERROR!` and the number is
 * lost (6 rows hit so far). Normalizing at write time makes every
 * stored phone a plain digit string Sheets can never mistake for a
 * formula. Rule: strip all non-digits, drop a leading `20` country
 * code, ensure a leading `0`.
 */
export function normalizePhoneForStorage(phone: string): string {
  let digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.startsWith('20')) digits = digits.slice(2);
  if (!digits.startsWith('0')) digits = '0' + digits;
  return digits;
}

/** True when the value normalizes to a valid Egyptian mobile: 11 digits, `01...`. */
export function isValidEgyptianMobile(phone: string): boolean {
  return /^01\d{9}$/.test(normalizePhoneForStorage(phone));
}

export function validateIntakeInput(input: IntakeInput): string[] {
  const problems: string[] = [];
  if (!String(input.fullName ?? '').trim()) {
    problems.push('اسم المتقدم مطلوب');
  }
  const phone = String(input.phone ?? '').trim();
  if (!phone) {
    problems.push('رقم تليفون المتقدم مطلوب');
  } else if (phone.startsWith('=')) {
    // A leading `=` is a formula in Sheets (USER_ENTERED) — reject
    // outright instead of letting the normalizer silently clean it.
    problems.push('رقم التليفون غير صحيح — مينفعش يبدأ بعلامة =');
  } else if (!isValidEgyptianMobile(phone)) {
    problems.push('رقم التليفون غير صحيح — لازم يكون رقم موبايل مصري 11 رقم يبدأ بـ 01');
  }
  if (!String(input.governorate ?? '').trim()) {
    problems.push('المحافظة مطلوبة');
  }
  if (
    input.workedBefore !== undefined &&
    input.workedBefore !== 'نعم' &&
    input.workedBefore !== 'لا'
  ) {
    problems.push('حالة الخبرة السابقة في طلبات غير صحيحة');
  }
  if (!normalizeVehiclePlan(input.vehiclePlan)) {
    problems.push('اختاري هيشتغل بإيه — موتوسيكل / عجلة / معهوش وعايز يأجر / معهوش وعايز يقسّط');
  }
  return problems;
}

export function generateCandidateId(): string {
  return `c_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

export type IntakeCandidateResult = {
  candidate: Candidate & { id: string };
  /** Full 58-column row for مرشحين_التعيين (52 legacy + 6 V2). */
  row58: string[];
  /** The normalized vehicle plan stored in col 57 ('' when not given). */
  vehiclePlan: VehiclePlan | '';
};

/**
 * Build the candidate + its 58-column row from a validated intake.
 * The girl is recorded as the source (sourceGirl = her user id) and the ad
 * as sourceAdId; jobAd carries the ad title for the existing pipeline.
 *
 * Vehicle: the plan (col 57) is the source of truth; vehicleType
 * (col 22) is derived from it — موتوسيكل/عجلة for riders who own one,
 * '' for rent/installments riders (no vehicle yet). When no plan is
 * given (legacy callers) vehicleType keeps its old 'موتوسيكل' default.
 */
export function buildIntakeCandidate(
  input: IntakeInput,
  createdByUserId: string,
  candidateId: string
): IntakeCandidateResult {
  const vehiclePlan = normalizeVehiclePlan(input.vehiclePlan);
  const fields = defaultCandidateFields(
    {
      fullName: String(input.fullName ?? '').trim(),
      // Normalized to canonical `01XXXXXXXXX` — the raw pasted value
      // (`+20...`) would become a `#ERROR!` formula cell in Sheets.
      phone: normalizePhoneForStorage(input.phone),
      jobAd: String(input.adTitle ?? '').trim() || String(input.adId ?? '').trim(),
      governorate: String(input.governorate ?? '').trim(),
      zone: String(input.zone ?? '').trim(),
      notes: String(input.notes ?? '').trim(),
      dataSource: 'direct',
      workedBefore: input.workedBefore === 'نعم' ? 'نعم' : 'لا',
      // vehicleTypeForPlan('') is '' — but defaultCandidateFields would
      // keep '' verbatim, while legacy callers (no plan at all) expect
      // the old 'موتوسيكل' default. Only override when a plan was given.
      ...(vehiclePlan ? { vehicleType: vehicleTypeForPlan(vehiclePlan) as Candidate['vehicleType'] } : {}),
    },
    createdByUserId
  );
  // vehicleTypeForPlan('') is '' — defaultCandidateFields keeps '' (it
  // is not nullish), which is what we want in col 22 for
  // rent/installments riders (unknown yet, not motorcycle).
  const candidate = { ...fields, id: candidateId } as Candidate & { id: string };
  const row52 = candidateToRow(candidate);
  const row58 = [...row52];
  while (row58.length < 58) row58.push('');
  row58[CANDIDATE_V2_COLS.sourceGirl] = createdByUserId;
  row58[CANDIDATE_V2_COLS.sourceAdId] = String(input.adId ?? '').trim();
  row58[CANDIDATE_V2_COLS.appointmentDate] = '';
  row58[CANDIDATE_V2_COLS.appointmentStatus] = '';
  row58[CANDIDATE_V2_COLS.papersStatus] = 'incomplete';
  row58[CANDIDATE_V2_COLS.vehiclePlan] = vehiclePlan;
  return { candidate, row58, vehiclePlan };
}

/** True when this phone matches an existing candidate's phone (duplicate guard). */
export function isDuplicatePhone(phone: string, existingPhones: readonly string[]): boolean {
  const want = normalizePhoneForCompare(phone);
  if (!want) return false;
  return existingPhones.some((p) => normalizePhoneForCompare(p) === want);
}
