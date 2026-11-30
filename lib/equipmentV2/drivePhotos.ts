/**
 * Equipment V2 — delivery photo upload to Google Drive (Phase 3, flow 1).
 *
 * Photos go to the EXISTING folder Mohamed confirmed 2026-11-30:
 *   "فولدر صور التسليمات والمعدات"
 *   ID 17CxCIPGITKU7RnBB7ciFcYcmVOzUkzvL (owner operations@wakeel-eg.com)
 *
 * NEVER create a new folder from code, and NEVER store photos as base64 in
 * Sheets (the old approach — slow full-sheet scans, broken Vercel links).
 *
 * Auth: the same service account the dashboard uses for Sheets, with the
 * Drive `drive.file` scope. The folder must be shared with that service
 * account as Editor — otherwise the upload fails with a clear 403 message
 * (see uploadDeliveryPhoto). Uploads are streamed, not base64.
 *
 * The Drive client is injectable (second argument) so tests can pass a fake
 * client and never touch the network.
 */

import { Readable } from 'node:stream';
import { EquipmentV2Error } from './pricing';
import { getDeliveryPhotosFolderId } from './config';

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

export type UploadDeliveryPhotoInput = {
  /** Raw file bytes (from the multipart upload). Never a base64 string. */
  buffer: Buffer;
  mimeType: string;
  /** Original file name, used only to derive a safe stored name. */
  originalName?: string;
  riderCode: string;
  deliveryId: string;
  /** Defaults to the confirmed folder. Override only for tests. */
  folderId?: string;
};

export type UploadDeliveryPhotoResult = {
  fileId: string;
  fileName: string;
  webViewLink: string | null;
  folderId: string;
};

const SAFE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

export function buildDeliveryPhotoFileName(
  riderCode: string,
  deliveryId: string,
  originalName?: string,
): string {
  const clean = String(originalName ?? '')
    .replace(/[^\w.\-() ]/g, '')
    .trim();
  const ext = clean.includes('.') ? clean.split('.').pop()!.toLowerCase() : 'jpg';
  const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].includes(ext) ? ext : 'jpg';
  return `EQ-${riderCode}-${deliveryId}.${safeExt}`;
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
    throw new EquipmentV2Error(
      'Drive upload is not configured — the Google service account credentials are missing. ' +
        'Set GOOGLE_SHEETS_007SUP_CREDENTIALS_JSON (or the classic email+key env vars).',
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
 * Upload one delivery photo into the confirmed Drive folder.
 * Throws EquipmentV2Error with a clear Arabic message on bad input, missing
 * config, or a Drive 403 (folder not shared with the service account).
 */
export async function uploadDeliveryPhoto(
  input: UploadDeliveryPhotoInput,
  driveClient?: DriveUploadClient,
): Promise<UploadDeliveryPhotoResult> {
  if (!input || !Buffer.isBuffer(input.buffer) || input.buffer.length === 0) {
    throw new EquipmentV2Error('صورة إثبات التسليم مطلوبة');
  }
  if (input.buffer.length > 20 * 1024 * 1024) {
    throw new EquipmentV2Error('حجم الصورة أكبر من 20 ميجابايت');
  }
  const mimeType = String(input.mimeType ?? '').trim().toLowerCase();
  if (!SAFE_MIME.has(mimeType)) {
    throw new EquipmentV2Error('صورة إثبات التسليم لازم تكون JPG أو PNG أو WebP');
  }
  const riderCode = String(input.riderCode ?? '').trim();
  const deliveryId = String(input.deliveryId ?? '').trim();
  if (!riderCode || !deliveryId) {
    throw new EquipmentV2Error('كود الطيار ومعرّف التسليم مطلوبان لرفع الصورة');
  }
  const folderId = String(input.folderId ?? '').trim() || getDeliveryPhotosFolderId();
  const fileName = buildDeliveryPhotoFileName(riderCode, deliveryId, input.originalName);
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
      throw new EquipmentV2Error('رفع الصورة على Drive فشل — لم يرجع معرّف ملف');
    }
    return { fileId, fileName, webViewLink: res.data.webViewLink ?? null, folderId };
  } catch (e) {
    if (e instanceof EquipmentV2Error) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    if (/403|forbidden|permission/i.test(msg)) {
      throw new EquipmentV2Error(
        'رفع الصورة مرفوض من Drive (403) — فولدر صور التسليمات والمعدات لازم يتشارك مع ' +
          'حساب الخدمة (service account) بتاع الداشبورد كـ Editor. الملف لم يُرفع.',
      );
    }
    throw new EquipmentV2Error(`رفع الصورة على Drive فشل: ${msg}`);
  }
}
