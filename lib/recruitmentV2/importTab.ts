/**
 * Recruitment V2 — shared IMPORTRANGE import-tab reader (Phase 3).
 *
 * Both Talabat import tabs live in the production sheet (never read the
 * Talabat-owned sheet directly — Mohamed has no share permission on it):
 *   «الطيارين_المفعلين_طلبات» — Riders Accounts (new activations)
 *   «إعادة_التفعيل_طلبات»     — Reactivation (returning riders)
 *
 * Shared rules (fail closed, clear Arabic errors):
 * - the tab is found BY TITLE (never by gid — IMPORTRANGE tabs are ours);
 * - an empty tab (IMPORTRANGE not yet allowed / not synced) is an error,
 *   never a silent "not found";
 * - header detection is by normalized header name (the real Talabat
 *   headers carry trailing punctuation, e.g. "Rider Name:_", and stray
 *   spaces, e.g. "Starting Point ");
 * - a RiderCode is never invented: no match, no column, or a non-numeric
 *   code all fail closed.
 */

import { RecruitmentV2Error } from './errors';
import { getRecruitmentV2SpreadsheetId } from './config';

/** Minimal Sheets client shape (the real client comes from googleSheetsAuth). */
export type ImportTabClient = {
  spreadsheets: {
    get: (params: { spreadsheetId: string }) => Promise<{
      data: {
        sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
      };
    }>;
    values: {
      get: (params: { spreadsheetId: string; range: string }) => Promise<{
        data: { values?: unknown[][] };
      }>;
    };
  };
};

/**
 * Strip ALL non-letter/non-digit characters, not just spaces/underscores:
 * the real Talabat headers carry trailing punctuation ("Rider Name:_",
 * "Phone Number:_", "Vehicle type:-", "Starting Point ") which must not
 * break detection.
 */
export function normalizeImportHeader(h: unknown): string {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Phone digits, ignoring the +20 country code and a leading 0. */
export function normalizeImportPhone(phone: unknown): string {
  let digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.startsWith('20')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

/** Header-name variants (normalized) for the Rider ID column. */
export const RIDER_ID_HEADERS = new Set([
  'riderid',
  'ridercode',
  'rider',
  'id',
  'كودالطيار',
  'كودالمندوب',
]);
/** Header-name variants for the rider-name column. */
export const NAME_HEADERS = new Set(['ridername', 'name', 'اسمالطيار', 'الاسم']);
/** Header-name variants for the phone column. */
export const PHONE_HEADERS = new Set([
  'phone',
  'phonenumber',
  'phoneno',
  'mobile',
  'رقمالهاتف',
  'التليفون',
  'هاتف',
]);
/** Header-name variants for the status column (reactivation tab). */
export const STATUS_HEADERS = new Set(['status', 'الحالة', 'الحاله']);

export function toImportError(e: unknown, tabTitle: string): RecruitmentV2Error {
  const msg = e instanceof Error ? e.message : String(e);
  if (/403|permission|forbidden/i.test(msg)) {
    return new RecruitmentV2Error(
      'تعذر قراءة شيت الإنتاج — تأكد إن حساب الخدمة (service account) بتاع ' +
        'الداشبورد لسه Editor على شيت الإنتاج. كود الطيار لم يُقرأ.'
    );
  }
  if (e instanceof RecruitmentV2Error) return e;
  return new RecruitmentV2Error(`تعذر قراءة تاب «${tabTitle}»: ${msg}`);
}

export type ImportTabRead = {
  title: string;
  /** All rows including the header (row 1). */
  values: unknown[][];
};

/**
 * Read an IMPORTRANGE import tab by title. Throws a clear Arabic error
 * when the tab is missing or empty (not yet allowed / not synced).
 */
export async function readImportTab(
  client: ImportTabClient,
  spreadsheetId: string,
  tabTitle: string
): Promise<ImportTabRead> {
  let meta: {
    data: { sheets?: Array<{ properties?: { sheetId?: number; title?: string } }> };
  };
  try {
    meta = await client.spreadsheets.get({ spreadsheetId });
  } catch (e) {
    throw toImportError(e, tabTitle);
  }
  const tab = (meta.data.sheets ?? []).find(
    (s) => s.properties?.title === tabTitle
  );
  const title = tab?.properties?.title;
  if (!title) {
    throw new RecruitmentV2Error(
      `تاب الاستيراد «${tabTitle}» مش موجود في شيت الإنتاج — لازم يتعمل تاب ` +
        `IMPORTRANGE يسحب البيانات من شيت طلبات. كود الطيار لم يُقرأ.`
    );
  }
  let values: unknown[][];
  try {
    const res = await client.spreadsheets.values.get({
      spreadsheetId,
      range: `${title}!A:ZZ`,
    });
    values = (res.data.values ?? []) as unknown[][];
  } catch (e) {
    throw toImportError(e, tabTitle);
  }
  if (values.length <= 1) {
    throw new RecruitmentV2Error(
      `تاب الاستيراد «${tabTitle}» فاضي — غالباً معادلة IMPORTRANGE لسه ` +
        `متوافق عليها من حساب operations أو لسه متزامنتش. كود الطيار لم يُقرأ.`
    );
  }
  return { title, values };
}

export async function buildImportTabClient(): Promise<ImportTabClient> {
  const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
  const sheets = await getSheetsClientFor('main');
  return sheets as unknown as ImportTabClient;
}

export function getImportSpreadsheetId(): string {
  return getRecruitmentV2SpreadsheetId();
}
