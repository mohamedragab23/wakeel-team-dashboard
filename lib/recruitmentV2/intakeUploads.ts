/**
 * Recruitment V2 — girl intake photo uploads (B2).
 *
 * The girls' intake form uploads the photos the applicant already has
 * on WhatsApp — ID front + back, license front + back (motorcycle only),
 * and one personal photo — through the SAME documents system as the
 * office flow (POST /api/recruitment-v2/documents → uploadDocumentPhoto
 * → مستندات_المرشحين_V2 rows), so the papers checklist shows
 * girl-uploaded docs as already present and the recruitment manager at
 * the office uploads ONLY the still-missing papers.
 *
 * Personal-photo mapping (decision): the intake "personal photo" is
 * stored as `white_background_photo` — the formal ID-style photo in
 * the papers checklist. A WhatsApp selfie in uniform is a different
 * paper (`uniform_selfie`) and is NOT what the girl collects here.
 *
 * Uploads happen AFTER the candidate is created (the intake route
 * creates the candidate first; the form then uploads per file), so a
 * Drive failure can never lose the candidate record: each file reports
 * its own success/failure and the manager re-uploads the failures at
 * the office. Girl uploads use the same Drive path as manager uploads,
 * so they fail the same way until the Shared Drive is set up — the
 * Drive 403 surfaces the same clear Arabic message, nothing extra.
 *
 * This module is pure logic over an injected uploader so tests can pass
 * a fake and never touch the network or Drive.
 */

import { normalizeVehiclePlan, type VehiclePlan } from './vehiclePlan';

/** Doc types the intake form can upload (a subset of PAPER_TYPES). */
export type IntakePhotoDocType =
  | 'id_card_front'
  | 'id_card_back'
  | 'license_front'
  | 'license_back'
  | 'white_background_photo';

export const INTAKE_PHOTO_FIELDS: readonly {
  docType: IntakePhotoDocType;
  /** Form field key used by the intake page state. */
  inputKey: string;
  labelAr: string;
}[] = [
  { docType: 'id_card_front', inputKey: 'idCardFront', labelAr: 'بطاقة الرقم القومي — الوجه' },
  { docType: 'id_card_back', inputKey: 'idCardBack', labelAr: 'بطاقة الرقم القومي — الظهر' },
  { docType: 'license_front', inputKey: 'licenseFront', labelAr: 'رخصة القيادة — الوجه (للموتوسيكل فقط)' },
  { docType: 'license_back', inputKey: 'licenseBack', labelAr: 'رخصة القيادة — الظهر (للموتوسيكل فقط)' },
  {
    docType: 'white_background_photo',
    inputKey: 'personalPhoto',
    labelAr: 'صورة شخصية (خلفية بيضاء)',
  },
];

/**
 * Which intake photo doc types apply for a vehicle plan — the license
 * fields show only when the vehicle is a motorcycle (same rule as the
 * documents page). Unknown/missing plan → no license fields: the girl
 * cannot know the vehicle yet, and the office decides.
 */
export function intakePhotoDocTypes(
  vehiclePlan?: VehiclePlan | '' | unknown
): IntakePhotoDocType[] {
  const plan = normalizeVehiclePlan(vehiclePlan);
  const base: IntakePhotoDocType[] = ['id_card_front', 'id_card_back', 'white_background_photo'];
  if (plan === 'موتوسيكل') {
    return ['id_card_front', 'id_card_back', 'license_front', 'license_back', 'white_background_photo'];
  }
  return base;
}

export type IntakePhotoUploadResult = {
  docType: IntakePhotoDocType;
  labelAr: string;
  ok: boolean;
  /** Arabic error message when ok is false ('' when ok). */
  error: string;
};

/**
 * Upload each provided intake photo through `uploadOne` (the page
 * passes a caller that POSTs one file to /api/recruitment-v2/documents).
 * Files that were not provided are skipped (not failures). A per-file
 * failure is reported in that file's result — this function never
 * throws for a per-file failure, so one bad upload never loses the
 * candidate or the other files' results.
 */
export async function uploadIntakePhotos<T>(
  candidateId: string,
  files: Partial<Record<IntakePhotoDocType, T | null | undefined>>,
  uploadOne: (candidateId: string, docType: IntakePhotoDocType, file: T) => Promise<unknown>
): Promise<IntakePhotoUploadResult[]> {
  const results: IntakePhotoUploadResult[] = [];
  for (const field of INTAKE_PHOTO_FIELDS) {
    const file = files[field.docType];
    if (!file) continue;
    try {
      await uploadOne(candidateId, field.docType, file);
      results.push({ docType: field.docType, labelAr: field.labelAr, ok: true, error: '' });
    } catch (e) {
      results.push({
        docType: field.docType,
        labelAr: field.labelAr,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return results;
}

/** True when every attempted intake upload succeeded (no attempts = true). */
export function allIntakePhotosOk(results: readonly IntakePhotoUploadResult[]): boolean {
  return results.every((r) => r.ok);
}
