/**
 * Recruitment V2 — candidate documents: Drive upload + checklist building
 * (Phase 2).
 *
 * Documents live in the NEW folder Mohamed confirmed 2026-11-30:
 *   "مستندات المرشحين" — ID 1gI49sZuhpNnqrV_DHveffgpx8pC3Vk9u
 * (NOT the equipment photos folder — IDs/licenses are sensitive).
 *
 * Auth: the same service account the dashboard uses for Sheets, with the
 * Drive `drive.file` scope — same pattern as lib/equipmentV2/drivePhotos.ts.
 * The folder must be shared with that service account as Editor; the share
 * itself is pending Mohamed's confirmation, so a 403 surfaces a clear
 * Arabic message instead of a raw error. Uploads are streamed, never base64.
 *
 * The Drive client is injectable (second argument) so tests can pass a fake
 * client and never touch the network.
 */

import { Readable } from 'node:stream';
import { RecruitmentV2Error } from './errors';
import { normalizeGovernorate } from './roles';
import { getDocumentsFolderId } from './config';
import { RECEIPT_AMANAH_KIND } from './config';
import {
  normalizeDocType,
  type PaperRef,
  type PaperType,
  type PapersChecklist,
  type Receipt,
} from './papers';

export type DriveUploadClient = {
  files: {
    create: (params: {
      requestBody: { name: string; parents?: string[]; mimeType?: string };
      media: { mimeType: string; body: unknown };
      fields?: string;
      supportsAllDrives?: boolean;
    }) => Promise<{ data: { id?: string | null; webViewLink?: string | null } }>;
  };
};

/** Headers of the مستندات_المرشحين_V2 tab (created in the production sheet). */
export const V2_DOCUMENT_HEADERS = [
  'docId',
  'candidateId',
  'docType',
  'driveFileId',
  'driveFileName',
  'uploadedBy',
  'uploadedAt',
  'amountEgp',
  'dateIso',
  'familyContactsCount',
] as const;

export type CandidateDoc = {
  docId: string;
  candidateId: string;
  docType: PaperType;
  driveFileId: string;
  driveFileName: string;
  uploadedBy: string;
  uploadedAt: string;
  /** Receipts only: amount in EGP. */
  amountEgp: number | null;
  /** Receipts only: ISO date. */
  dateIso: string;
  /** Insurance declaration only: how many family contacts were on file. */
  familyContactsCount: number | null;
};

export function docToRow(doc: CandidateDoc): unknown[] {
  return [
    doc.docId,
    doc.candidateId,
    doc.docType,
    doc.driveFileId,
    doc.driveFileName,
    doc.uploadedBy,
    doc.uploadedAt,
    doc.amountEgp ?? '',
    doc.dateIso ?? '',
    doc.familyContactsCount ?? '',
  ];
}

export function docFromRow(row: unknown[]): CandidateDoc | null {
  const docId = String(row[0] ?? '').trim();
  const candidateId = String(row[1] ?? '').trim();
  const docType = String(row[2] ?? '').trim();
  if (!docId || !candidateId || !docType) return null;
  const amountRaw = String(row[7] ?? '').trim();
  const countRaw = String(row[9] ?? '').trim();
  return {
    docId,
    candidateId,
    // Legacy 'id_card' / 'license' rows read as the front side (P1-6
    // compat — see normalizeDocType in papers.ts). No header change:
    // docType is stored as a plain value in مستندات_المرشحين_V2, so the
    // new types ('social_media_papers', 'id_card_front', …) need no
    // sheet change at all.
    docType: normalizeDocType(docType),
    driveFileId: String(row[3] ?? '').trim(),
    driveFileName: String(row[4] ?? '').trim(),
    uploadedBy: String(row[5] ?? '').trim(),
    uploadedAt: String(row[6] ?? '').trim(),
    amountEgp: amountRaw === '' ? null : Number(amountRaw),
    dateIso: String(row[8] ?? '').trim(),
    familyContactsCount: countRaw === '' ? null : Number(countRaw),
  };
}

export type CandidateSearchMatch = {
  candidateId: string;
  fullName: string;
  phone: string;
  governorate: string;
};

/**
 * Candidate-row columns in مرشحين_التعيين used by the documents search
 * (same layout the documents route already reads: id 0, name 1, phone 2,
 * governorate 24).
 */
const CANDIDATE_SEARCH_COLS = { candidateId: 0, fullName: 1, phone: 2, governorate: 24 } as const;

/** Digits only, Arabic-Indic digits converted to Western — «٠١٠١» matches «0101». */
export function normalizePhoneDigits(value: unknown): string {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
}

/**
 * P2-14 — find candidates by name or phone for the documents page
 * (the page used to accept only a pasted candidateId).
 *
 * - Name: case-insensitive substring, alef/hamza-insensitive (same
 *   normalization as governorate comparison), so «احمد» finds «أحمد».
 * - Phone: digit substring (spaces/dashes/Arabic digits ignored), at
 *   least 4 digits — a 1–3 digit query would match nearly every phone.
 * - Rows outside the caller's scope (governorate) are skipped via
 *   `isInScope` — the route passes the same manager-scope rule the
 *   candidateId lookup enforces, so a manager only ever sees his
 *   governorate's candidates. Admin passes () => true.
 * - A candidateId query is NOT matched here — the page keeps its
 *   dedicated candidateId lookup for that.
 */
export function searchCandidatesForDocuments(
  rows: readonly (readonly unknown[])[],
  query: string,
  isInScope: (governorate: string) => boolean
): CandidateSearchMatch[] {
  const q = String(query ?? '').trim();
  if (!q) return [];
  const qName = normalizeGovernorate(q);
  const qDigits = normalizePhoneDigits(q);
  const matches: CandidateSearchMatch[] = [];
  for (const row of rows) {
    const candidateId = String(row[CANDIDATE_SEARCH_COLS.candidateId] ?? '').trim();
    if (!candidateId) continue;
    const fullName = String(row[CANDIDATE_SEARCH_COLS.fullName] ?? '').trim();
    const phone = String(row[CANDIDATE_SEARCH_COLS.phone] ?? '').trim();
    const governorate = String(row[CANDIDATE_SEARCH_COLS.governorate] ?? '').trim();
    if (!isInScope(governorate)) continue;
    const nameHit = qName.length > 0 && normalizeGovernorate(fullName).includes(qName);
    const phoneHit = qDigits.length >= 4 && normalizePhoneDigits(phone).includes(qDigits);
    if (!nameHit && !phoneHit) continue;
    matches.push({ candidateId, fullName, phone, governorate });
  }
  return matches;
}

export type UploadDocumentPhotoInput = {
  /** Raw file bytes (from the multipart upload). Never a base64 string. */
  buffer: Buffer;
  mimeType: string;
  originalName?: string;
  candidateId: string;
  docType: PaperType;
  /** Defaults to the confirmed documents folder. Override only for tests. */
  folderId?: string;
};

export type UploadDocumentPhotoResult = {
  fileId: string;
  fileName: string;
  webViewLink: string | null;
  folderId: string;
};

const SAFE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

export function buildDocumentPhotoFileName(
  candidateId: string,
  docType: PaperType,
  originalName?: string
): string {
  const clean = String(originalName ?? '')
    .replace(/[^\w.\-() ]/g, '')
    .trim();
  const ext = clean.includes('.') ? clean.split('.').pop()!.toLowerCase() : 'jpg';
  const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].includes(ext) ? ext : 'jpg';
  const safeCandidate = String(candidateId ?? '').replace(/[^\w\-]/g, '') || 'candidate';
  return `DOC-${safeCandidate}-${docType}-${Date.now().toString(36)}.${safeExt}`;
}

async function buildDriveClient(): Promise<DriveUploadClient> {
  // Lazy imports: this module must stay importable in the dependency-free
  // unit-test environment (no node_modules here) — the Google clients are
  // only needed when a real upload runs.
  const [{ google }, { getMainServiceAccountCredentials }] = await Promise.all([
    import('googleapis'),
    import('@/lib/googleSheetsAuth'),
  ]);
  let creds: { client_email: string; private_key: string };
  try {
    creds = getMainServiceAccountCredentials();
  } catch {
    throw new RecruitmentV2Error(
      'رفع المستندات غير مهيأ — بيانات اعتماد حساب الخدمة غير موجودة. ' +
        'اضبط GOOGLE_SHEETS_007SUP_CREDENTIALS_JSON (أو متغيرات البريد+المفتاح).'
    );
  }
  const auth = new google.auth.GoogleAuth({
    credentials: creds,
    scopes: ['https://www.googleapis.com/auth/drive.file'],
  });
  const authClient = await auth.getClient();
  return google.drive({ version: 'v3', auth: authClient as never }) as unknown as DriveUploadClient;
}

/**
 * Upload one candidate document photo into the confirmed documents folder.
 * Throws RecruitmentV2Error with a clear Arabic message on bad input,
 * missing config, or a Drive 403 (folder not shared with the service account).
 */
export async function uploadDocumentPhoto(
  input: UploadDocumentPhotoInput,
  driveClient?: DriveUploadClient
): Promise<UploadDocumentPhotoResult> {
  if (!input || !Buffer.isBuffer(input.buffer) || input.buffer.length === 0) {
    throw new RecruitmentV2Error('صورة المستند مطلوبة');
  }
  if (input.buffer.length > 20 * 1024 * 1024) {
    throw new RecruitmentV2Error('حجم الصورة أكبر من 20 ميجابايت');
  }
  const mimeType = String(input.mimeType ?? '').trim().toLowerCase();
  if (!SAFE_MIME.has(mimeType)) {
    throw new RecruitmentV2Error('صورة المستند لازم تكون JPG أو PNG أو WebP');
  }
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) {
    throw new RecruitmentV2Error('معرّف المرشح مطلوب لرفع المستند');
  }
  const folderId =
    String(input.folderId ?? '').trim() || getDocumentsFolderId();
  const fileName = buildDocumentPhotoFileName(candidateId, input.docType, input.originalName);
  const client = driveClient ?? (await buildDriveClient());
  try {
    const res = await client.files.create({
      requestBody: { name: fileName, parents: [folderId], mimeType },
      media: { mimeType, body: Readable.from(input.buffer) },
      fields: 'id,webViewLink',
      supportsAllDrives: true,
    });
    const fileId = res?.data?.id;
    if (!fileId) {
      throw new RecruitmentV2Error('رفع المستند على Drive فشل — لم يرجع معرّف ملف');
    }
    return { fileId, fileName, webViewLink: res.data.webViewLink ?? null, folderId };
  } catch (e) {
    if (e instanceof RecruitmentV2Error) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    if (/403|forbidden|permission/i.test(msg)) {
      throw new RecruitmentV2Error(
        'رفع المستند مرفوض من Drive (403) — فولدر «مستندات المرشحين» لازم يتشارك مع ' +
          'حساب الخدمة (service account) بتاع الداشبورد كـ Editor. الملف لم يُرفع.'
      );
    }
    throw new RecruitmentV2Error(`رفع المستند على Drive فشل: ${msg}`);
  }
}

/**
 * Fix 4 (walkthrough 2026-12-01) — false upload success: the first
 * social-media upload reported «تم رفع المستند.» but the sheet row never
 * landed, so the client claimed success for a doc that did not exist.
 * After appendDoc the route MUST re-read and confirm the new docId is
 * present before returning success.
 */
export function isDocPersisted(docs: readonly CandidateDoc[], docId: string): boolean {
  const id = String(docId ?? '').trim();
  if (!id) return false;
  return docs.some((d) => String(d?.docId ?? '').trim() === id);
}

/**
 * Re-read the candidate's docs and confirm `docId` persisted. Returns the
 * fresh list too, so the caller (documents POST) can return it as
 * data.docs without a second read (Fix 9). The store is structural —
 * no import of the Sheets store, so no import cycle (store.ts imports
 * this module).
 */
export async function confirmDocPersisted(
  store: { listDocs(candidateId: string): Promise<CandidateDoc[]> },
  candidateId: string,
  docId: string
): Promise<{ persisted: boolean; docs: CandidateDoc[] }> {
  const docs = await store.listDocs(candidateId);
  return { persisted: isDocPersisted(docs, docId), docs };
}

/**
 * Build a PapersChecklist from the candidate's stored document rows.
 * Receipts come from `receipt` docs (amount + date + photo); the insurance
 * declaration carries the family-contacts count recorded at upload time
 * (falling back to the live contacts count passed in). Legacy 'id_card' /
 * 'license' rows count as the front side (P1-6 compat); the back side is
 * still required. Vehicle branching lives in missingPapers(), which the
 * caller feeds with the candidate's vehicleType.
 */
export function buildChecklistFromDocs(
  docs: readonly CandidateDoc[],
  familyContactsCount?: number
): PapersChecklist {
  const refFor = (docType: PaperType): PaperRef | null => {
    const d = docs.find((x) => normalizeDocType(x.docType) === docType);
    if (!d || !d.driveFileId) return null;
    return { driveFileId: d.driveFileId, driveFileName: d.driveFileName, uploadedByUserId: d.uploadedBy, uploadedAtIso: d.uploadedAt };
  };
  const insuranceDoc = docs.find((x) => x.docType === 'insurance_declaration');
  const insurance: PapersChecklist['insuranceDeclaration'] = insuranceDoc?.driveFileId
    ? {
        driveFileId: insuranceDoc.driveFileId,
        driveFileName: insuranceDoc.driveFileName,
        uploadedByUserId: insuranceDoc.uploadedBy,
        uploadedAtIso: insuranceDoc.uploadedAt,
        familyContactsCount:
          familyContactsCount ?? insuranceDoc.familyContactsCount ?? 0,
      }
    : null;
  const receipts: Receipt[] = docs
    .filter((x) => x.docType === 'receipt' && x.driveFileId)
    .map((x) => ({
      kind: RECEIPT_AMANAH_KIND,
      amountEgp: x.amountEgp ?? 0,
      dateIso: x.dateIso ?? '',
      photoDriveFileId: x.driveFileId,
    }));
  const checklist: PapersChecklist = {    idCardFront: refFor('id_card_front'),
    idCardBack: refFor('id_card_back'),
    licenseFront: refFor('license_front'),
    licenseBack: refFor('license_back'),
    uniformSelfie: refFor('uniform_selfie'),
    whiteBackgroundPhoto: refFor('white_background_photo'),
    insuranceDeclaration: insurance,
    receipts,
    ndaPledge: refFor('nda_pledge'),
    socialMediaPapers: refFor('social_media_papers'),
  };
  return checklist;
}
