/**
 * Recruitment V2 — reactivated-riders reader (Phase 3, read-only).
 *
 * Mohamed's correction (2026-11-30 21:51): a rider who worked, left, and
 * came back is a REACTIVATION — he lands in Talabat's "Reactivation" tab
 * of the same Wakeel Hiring sheet, and the dashboard must pull that tab
 * too. Same pattern as the activated-riders reader: the dashboard NEVER
 * reads the Talabat sheet directly; the data is pulled into the production
 * sheet with IMPORTRANGE and this reader reads the import tab:
 *
 *   Spreadsheet: the production sheet (PRODUCTION_SPREADSHEET_ID)
 *   Tab:         «إعادة_التفعيل_طلبات»
 *   Source:      Talabat "Reactivation" tab (source gid 94895213)
 *   Verified 2026-11-30: headers A–O (15 cols) —
 *     Timestamp | Rider Name | Rider ID | National ID Number |
 *     Phone Number | Zone Name | Contract Name | Vehicle Type |
 *     Starting Point | Status | Comment | Working? | هيشتغل ولا لا |
 *     هيشتغل امته | RC
 *   Rider ID = column C, Status = column J. 117 data rows at check time.
 *   Status values seen: 'Approved & Created' (88) = reactivated,
 *   'Terminated' (18) and 'Rejected' (11) are NOT reactivations.
 *
 * A reactivated rider links to the EXISTING rider with the SAME RiderCode
 * (he was a rider before — no new code is issued), AND he REPEATS the
 * lecture before he can be activated/distributed — Mohamed's decision
 * 2026-12-01 00:03 ("اه بيعيد المحاضرة"), which overturned the Phase 3
 * assumption that he skips the lecture. The lecture step itself lives in
 * reactivationLecture.ts (no papers gate — papers were already submitted
 * at first hiring); the pickup gate lives in pickup.ts. The reader itself
 * only reports what Talabat recorded.
 *
 * Fail-closed like the activation reader: missing tab, missing Rider ID /
 * Status column, empty tab, non-numeric code, or a matched row whose
 * status is not 'Approved & Created' all throw clear Arabic errors.
 * A code is never invented.
 */

import { RecruitmentV2Error } from './errors';
import {
  REACTIVATION_IMPORT_TAB_TITLE,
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
  STATUS_HEADERS,
  type ImportTabClient,
} from './importTab';

/** The only Status value that counts as a reactivation. */
export const REACTIVATED_STATUS = 'Approved & Created';

export type ReactivatedRiderLookup = {
  name?: string;
  phone?: string;
  /** When the manager already knows the rider's (old) code. */
  riderCode?: string;
};

export type ReactivatedRiderResult = {
  riderCode: string;
  matchedName: string;
  matchedPhone: string;
  /** Talabat status as recorded — always REACTIVATED_STATUS here. */
  status: string;
  zone: string;
  /** 1-based row number in the import tab (header = row 1). */
  sheetRow: number;
  sheetTitle: string;
};

function normalizeStatus(s: unknown): string {
  return String(s ?? '').trim().toLowerCase();
}

/**
 * Find a reactivated rider in the IMPORTRANGE import tab by name, phone,
 * or rider code. Only rows whose Status is 'Approved & Created' count —
 * a matched row with any other status fails closed naming that status.
 */
export async function findReactivatedRider(
  lookup: ReactivatedRiderLookup,
  client?: ImportTabClient,
  spreadsheetId: string = getRecruitmentV2SpreadsheetId()
): Promise<ReactivatedRiderResult> {
  const name = String(lookup.name ?? '').trim();
  const phone = normalizeImportPhone(String(lookup.phone ?? ''));
  const code = String(lookup.riderCode ?? '').trim();
  if (!name && !phone && !code) {
    throw new RecruitmentV2Error(
      'للبحث عن إعادة تفعيل لازم اسم الطيار أو تليفونه أو كود المندوب'
    );
  }
  if (code) {
    const codeErr = riderCodeError(code);
    if (codeErr) throw new RecruitmentV2Error(`كود المندوب غير صالح — ${codeErr}`);
  }
  const sheets = client ?? (await buildImportTabClient());
  const { title, values } = await readImportTab(
    sheets,
    spreadsheetId,
    REACTIVATION_IMPORT_TAB_TITLE
  );
  const header = values[0].map(normalizeImportHeader);
  const riderCol = header.findIndex((h) => RIDER_ID_HEADERS.has(h));
  if (riderCol < 0) {
    throw new RecruitmentV2Error(
      'عمود كود الطيار مش موجود في تاب إعادة التفعيل (العناوين المتوقعة: Rider ID / كود الطيار) — كود الطيار لم يُقرأ.'
    );
  }
  const statusCol = header.findIndex((h) => STATUS_HEADERS.has(h));
  if (statusCol < 0) {
    throw new RecruitmentV2Error(
      'عمود الحالة (Status) مش موجود في تاب إعادة التفعيل — إعادة التفعيل لم تُقرأ.'
    );
  }
  const nameCol = header.findIndex((h) => NAME_HEADERS.has(h));
  const phoneCol = header.findIndex((h) => PHONE_HEADERS.has(h));
  const zoneCol = header.findIndex((h) => h === 'zonename');
  const wantName = name ? normalizeArabic(name) : '';
  for (let i = 1; i < values.length; i++) {
    const row = values[i] || [];
    const rowCode = String(row[riderCol] ?? '').trim();
    const rowName = nameCol >= 0 ? normalizeArabic(String(row[nameCol] ?? '')) : '';
    const rowPhone = phoneCol >= 0 ? normalizeImportPhone(String(row[phoneCol] ?? '')) : '';
    const codeMatch = !!code && !!rowCode && rowCode === code;
    const nameMatch = !!wantName && !!rowName && rowName === wantName;
    const phoneMatch = !!phone && !!rowPhone && rowPhone === phone;
    if (!codeMatch && !nameMatch && !phoneMatch) continue;
    const statusRaw = String(row[statusCol] ?? '').trim();
    if (normalizeStatus(statusRaw) !== normalizeStatus(REACTIVATED_STATUS)) {
      throw new RecruitmentV2Error(
        `الطيار موجود في تاب إعادة التفعيل بس حالته «${statusRaw || 'بدون حالة'}» — ` +
          `إعادة التفعيل المعتمدة بس هي «${REACTIVATED_STATUS}».`
      );
    }
    const codeErr = riderCodeError(rowCode);
    if (codeErr) {
      throw new RecruitmentV2Error(
        `الكود المقروء من تاب إعادة التفعيل غير صالح («${rowCode}») — ${codeErr}`
      );
    }
    return {
      riderCode: rowCode,
      matchedName: String(row[nameCol >= 0 ? nameCol : 0] ?? '').trim(),
      matchedPhone: String(row[phoneCol >= 0 ? phoneCol : 0] ?? '').trim(),
      status: statusRaw,
      zone: zoneCol >= 0 ? String(row[zoneCol] ?? '').trim() : '',
      sheetRow: i + 1,
      sheetTitle: title,
    };
  }
  throw new RecruitmentV2Error(
    'الطيار مش موجود في تاب إعادة التفعيل «إعادة_التفعيل_طلبات» — تأكد إنه ' +
      'اتسجل كإعادة تفعيل في شيت طلبات، وإن الاستيراد متزامن.'
  );
}
