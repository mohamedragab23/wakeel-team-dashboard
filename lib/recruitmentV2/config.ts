/**
 * Recruitment V2 — engine configuration (pure constants, Phase 1).
 *
 * Decisions from Mohamed (plan §6, 2026-11-30):
 * - Candidate documents live in a NEW separate Drive folder "مستندات المرشحين"
 *   (NOT the equipment photos folder — IDs/licenses are sensitive).
 * - TWO receipts are recorded (amount + date + photo each). Mohamed clarified
 *   2026-11-30 20:43: it is the SAME receipt — the rider signs TWO copies of
 *   the 10,000 EGP amanah receipt, i.e. signs for 20,000 EGP total. So both
 *   receipts are the amanah receipt (kind receipt_10000_amanah, 10,000 each).
 * - Activation = lecture date + 1 day; no lectures on Friday.
 * - One recruitment manager per governorate.
 *
 * No Sheet writes happen here — the engine is pure code + tests.
 */

export const DOCUMENTS_FOLDER_ID = '1gI49sZuhpNnqrV_DHveffgpx8pC3Vk9u';
export const DOCUMENTS_FOLDER_NAME = 'مستندات المرشحين';

/**
 * Drive folder for candidate documents. Env override
 * RECRUITMENT_DOCUMENTS_FOLDER_ID wins over the confirmed default above
 * — same pattern as EQUIPMENT_DELIVERY_PHOTOS_FOLDER_ID in
 * lib/equipmentV2/config.ts (getDeliveryPhotosFolderId). No folder is
 * ever created from code: Mohamed creates the Shared Drive and the new
 * documents folder inside it, shares it with the service account as
 * Content Manager, and then points this variable at the new folder id.
 * Until then the default (the existing, currently empty folder) applies
 * and uploads fail with the clear Arabic 403 message in documents.ts.
 */
export function getDocumentsFolderId(): string {
  return process.env.RECRUITMENT_DOCUMENTS_FOLDER_ID?.trim() || DOCUMENTS_FOLDER_ID;
}

/** Number of receipts a candidate's papers must contain (Mohamed: exactly two). */
export const RECEIPTS_REQUIRED = 2;
/**
 * Both receipts are the SAME 10,000 EGP amanah receipt — the rider signs it
 * twice, i.e. signs for 20,000 EGP total (Mohamed, 2026-11-30 20:43).
 * There is no second kind of receipt.
 */
export const RECEIPT_AMANAH_KIND = 'receipt_10000_amanah';
export const RECEIPT_AMANAH_AMOUNT_EGP = 10000;
/** Total the two amanah receipts sign for. */
export const RECEIPTS_TOTAL_EGP = RECEIPTS_REQUIRED * RECEIPT_AMANAH_AMOUNT_EGP;

/** Minimum family contacts required for activation (same rule as the existing V2 engine). */
export const FAMILY_CONTACTS_MIN = 2;

/**
 * Spreadsheet holding the recruitment V2 tabs. Mohamed's standing decision
 * (2026-11-30): EVERYTHING in the SAME production sheet — no separate
 * sheets. Env RECRUITMENT_V2_SPREADSHEET_ID can override (e.g. a test copy),
 * but the default is the production sheet.
 */
export const PRODUCTION_SPREADSHEET_ID = '1HbSrZQ02CsdU0XqnHUNg168e_khH50ZUdmj-FMyalf0';

export function getRecruitmentV2SpreadsheetId(): string {
  return process.env.RECRUITMENT_V2_SPREADSHEET_ID?.trim() || PRODUCTION_SPREADSHEET_ID;
}

/**
 * Activated-riders import tab (IMPORTRANGE, agreed 2026-11-30 21:04):
 * Mohamed cannot share Talabat's activated-riders sheet (Talabat-owned,
 * no share permission), so the dashboard NEVER reads it directly. The
 * data is pulled into the production sheet with
 *   =IMPORTRANGE("1oLXmngKTrh7vppAgp2mpNw5WuvTJld5yFOzNAGPOsAQ",
 *     "'Riders Accounts'!A:R")
 * and the reader (talabatActivated.ts) reads this tab. The service
 * account already has Editor access on the production sheet, so no new
 * sharing is needed for the read — but the import only flows after
 * Mohamed clicks "Allow access" once from operations@wakeel-eg.com,
 * and IMPORTRANGE refreshes on Google's schedule (a few minutes), so a
 * just-activated rider may not appear immediately.
 */
export const ACTIVATED_RIDERS_IMPORT_TAB_TITLE = 'الطيارين_المفعلين_طلبات';

/**
 * Reactivation import tab (IMPORTRANGE, agreed 2026-11-30 21:51): Talabat's
 * "Reactivation" tab (source gid 94895213) holds riders who worked, left,
 * and came back — "إعادة تفعيل". Same pattern as the activated-riders
 * import: the dashboard NEVER reads the Talabat sheet directly; the data
 * is pulled into this production-sheet tab with IMPORTRANGE and the reader
 * (reactivation.ts) reads this tab. Verified LIVE 2026-11-30: 117 data rows,
 * headers A–O, Rider ID = column C, Status = column J
 * ('Approved & Created' = reactivated; 'Terminated' / 'Rejected' are not).
 */
export const REACTIVATION_IMPORT_TAB_TITLE = 'إعادة_التفعيل_طلبات';

/**
 * Mohamed's user id (his admin login code) — the named approver for
 * exceptions (lecture gate, activation date). Env override for deploy;
 * default is Mohamed's admin code 'admin'.
 */
export function getMohamedUserId(): string {
  return process.env.RECRUITMENT_V2_MOHAMED_USER_ID?.trim() || 'admin';
}

/** Candidate activation status value used by the existing pipeline. */
export const ACTIVATION_STATUS_VALUE = 'مفعل - تم القبول';
/** Lecture attendance value meaning "attended". */
export const LECTURE_ATTENDED_VALUE = 'حضر';
