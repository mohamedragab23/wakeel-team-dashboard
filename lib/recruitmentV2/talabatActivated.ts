/**
 * Recruitment V2 — activated-riders reader (Phase 2, read-only).
 *
 * Mohamed's resolution (2026-11-30 20:43): when a rider is activated,
 * Talabat adds him to its activated-riders sheet and the dashboard reads
 * the RiderCode from that row — it NEVER invents a code.
 *
 * The Talabat sheet itself is Talabat-owned and Mohamed has NO permission
 * to share it (2026-11-30 21:04), so the dashboard NEVER reads it
 * directly. Instead the data is pulled into the production sheet with
 * IMPORTRANGE, and this reader reads the import tab:
 *
 *   Spreadsheet: the production sheet (PRODUCTION_SPREADSHEET_ID)
 *   Tab:         «الطيارين_المفعلين_طلبات»
 *   Source:      =IMPORTRANGE("1oLXmngKTrh7vppAgp2mpNw5WuvTJld5yFOzNAGPOsAQ",
 *                  "'Riders Accounts'!A:R")
 *   Verified 2026-11-30 21:13: source tab "Riders Accounts", headers A–R,
 *   Rider ID = column M, 7-digit numeric codes, ~317 data rows.
 *
 * The reader is defensive: it finds the import tab by title, detects the
 * Rider ID column by header name (common variants, Arabic + English),
 * matches the rider by name or phone, and fails closed with a clear Arabic
 * error whenever the tab, the column, or the rider cannot be found. An
 * empty import tab (IMPORTRANGE not yet allowed / not synced) is an
 * error, never a silent "not found".
 *
 * Shared tab-reading lives in importTab.ts (also used by the Reactivation
 * reader, Phase 3).
 */

import { RecruitmentV2Error } from './errors';
import {
  ACTIVATED_RIDERS_IMPORT_TAB_TITLE,
  getRecruitmentV2SpreadsheetId,
} from './config';
import { riderCodeError } from './activation';
import { normalizeGovernorate as normalizeArabic } from './roles';
import {
  buildImportTabClient,
  normalizeImportHeader,
  normalizeImportPhone,
  readImportTab,
  NAME_HEADERS,
  PHONE_HEADERS,
  RIDER_ID_HEADERS,
  type ImportTabClient,
} from './importTab';

/** The Sheets client shape — same as ImportTabClient (kept for callers). */
export type TalabatSheetsClient = ImportTabClient;

export type ActivatedRiderLookup = {
  /** Candidate name as the manager knows it (Talabat spelling may differ slightly). */
  name?: string;
  phone?: string;
};

export type ActivatedRiderResult = {
  riderCode: string;
  matchedName: string;
  matchedPhone: string;
  /** 1-based row number in the import tab (header = row 1). */
  sheetRow: number;
  sheetTitle: string;
};

/**
 * Find an activated rider's RiderCode in the IMPORTRANGE import tab by
 * name or phone. Never invents a code: no match, no readable tab, an
 * empty (not yet synced) import, or no Rider ID column all fail closed
 * with a clear error.
 */
export async function findActivatedRiderCode(
  lookup: ActivatedRiderLookup,
  client?: TalabatSheetsClient,
  spreadsheetId: string = getRecruitmentV2SpreadsheetId()
): Promise<ActivatedRiderResult> {
  const name = String(lookup.name ?? '').trim();
  const phone = normalizeImportPhone(String(lookup.phone ?? ''));
  if (!name && !phone) {
    throw new RecruitmentV2Error('للبحث عن كود التفعيل لازم اسم الطيار أو تليفونه');
  }
  const sheets = client ?? (await buildImportTabClient());
  const { title, values } = await readImportTab(
    sheets,
    spreadsheetId,
    ACTIVATED_RIDERS_IMPORT_TAB_TITLE
  );
  const header = values[0].map(normalizeImportHeader);
  const riderCol = header.findIndex((h) => RIDER_ID_HEADERS.has(h));
  if (riderCol < 0) {
    throw new RecruitmentV2Error(
      'عمود كود الطيار مش موجود في تاب الاستيراد (العناوين المتوقعة: Rider ID / كود الطيار) — كود الطيار لم يُقرأ.'
    );
  }
  const nameCol = header.findIndex((h) => NAME_HEADERS.has(h));
  const phoneCol = header.findIndex((h) => PHONE_HEADERS.has(h));
  const wantName = name ? normalizeArabic(name) : '';
  for (let i = 1; i < values.length; i++) {
    const row = values[i] || [];
    const rowName = nameCol >= 0 ? normalizeArabic(String(row[nameCol] ?? '')) : '';
    const rowPhone = phoneCol >= 0 ? normalizeImportPhone(String(row[phoneCol] ?? '')) : '';
    const nameMatch = !!wantName && !!rowName && rowName === wantName;
    const phoneMatch = !!phone && !!rowPhone && rowPhone === phone;
    if (!nameMatch && !phoneMatch) continue;
    const code = String(row[riderCol] ?? '').trim();
    const codeErr = riderCodeError(code);
    if (codeErr) {
      throw new RecruitmentV2Error(
        `الكود المقروء من تاب الاستيراد غير صالح («${code}») — ${codeErr}`
      );
    }
    return {
      riderCode: code,
      matchedName: String(row[nameCol >= 0 ? nameCol : 0] ?? '').trim(),
      matchedPhone: String(row[phoneCol >= 0 ? phoneCol : 0] ?? '').trim(),
      sheetRow: i + 1,
      sheetTitle: title,
    };
  }
  throw new RecruitmentV2Error(
    'الطيار مش موجود في تاب الاستيراد «الطيارين_المفعلين_طلبات» — تأكد إنه ' +
      'اتفعّل فعلاً وظهر في شيت طلبات، وإن الاستيراد متزامن.'
  );
}
