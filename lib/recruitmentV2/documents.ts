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
import { DOCUMENTS_FOLDER_ID } from './config';
import { RECEIPT_AMANAH_KIND } from './config';
import {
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
    docType: docType as PaperType,
    driveFileId: String(row[3] ?? '').trim(),
    driveFileName: String(row[4] ?? '').trim(),
    uploadedBy: String(row[5] ?? '').trim(),
    uploadedAt: String(row[6] ?? '').trim(),
    amountEgp: amountRaw === '' ? null : Number(amountRaw),
    dateIso: String(row[8] ?? '').trim(),
    familyContactsCount: countRaw === '' ? null : Number(countRaw),
  };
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
  const folderId = String(input.folderId ?? '').trim() || DOCUMENTS_FOLDER_ID;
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
 * Build a PapersChecklist from the candidate's stored document rows.
 * Receipts come from `receipt` docs (amount + date + photo); the insurance
 * declaration carries the family-contacts count recorded at upload time
 * (falling back to the live contacts count passed in).
 */
export function buildChecklistFromDocs(
  docs: readonly CandidateDoc[],
  familyContactsCount?: number
): PapersChecklist {
  const refFor = (docType: PaperType): PaperRef | null => {
    const d = docs.find((x) => x.docType === docType);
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
  const checklist: PapersChecklist = {    idCard: refFor('id_card'),
    license: refFor('license'),
    uniformSelfie: refFor('uniform_selfie'),
    whiteBackgroundPhoto: refFor('white_background_photo'),
    insuranceDeclaration: insurance,
    receipts,
    ndaPledge: refFor('nda_pledge'),
  };
  return checklist;
}
