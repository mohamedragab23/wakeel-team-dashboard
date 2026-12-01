/**
 * Recruitment V2 — المناديب (riders sheet) row builder + upsert decision (pure).
 *
 * Mohamed's answer 2026-11-30 22:21 (on the open Phase 1 §6 question):
 * the recruitment manager asks Mohamed which supervisor the new rider
 * goes to; Mohamed decides; the manager picks the supervisor's name from
 * the dashboard — then a new assignment is created for the rider and
 * added AUTOMATICALLY to the sheet. Standing principle: dashboard ↔
 * sheet two-way sync — anything done on the dashboard reflects in the
 * sheet and vice versa.
 *
 * Row format — verified against BOTH the legacy writer
 * (lib/adminService.ts addRider) and the LIVE المناديب headers
 * (read 2026-11-30 22:40):
 *   A كود | B الاسم | C المنطقة | D كود المشرف | E اسم المشرف |
 *   F رقم الهاتف | G تاريخ الانضمام | H الحالة (نشط/غير نشط) |
 *   I نوع العقد | J تاريخ انتهاء العقد (تلقائي)
 * Live values: المنطقة holds the English zone name ("Alexandria");
 * الحالة is "نشط". Column J holds plain date values, NOT formulas
 * (verified with FORMULA render: 46407, 46488 — serial dates).
 *
 * Only the fields the distribution flow actually knows are written:
 * code, name, region (zone, else governorate), supervisor code + name,
 * phone, join date (activation date, else today), status "نشط".
 * Contract type and end date — Mohamed's decision 2026-11-30 23:53:
 * EVERY rider is "Part Time", and the contract ends exactly 1 year
 * after activation (activated 2026-12-01 → ends 2027-12-01).
 *
 * Upsert semantics (the store implements the sheet side):
 * - No row with this RiderCode → CREATE: append the full 10-column row.
 * - A row already exists → UPDATE (never duplicate): only the supervisor
 *   code/name (cols D/E) and the status (col H → "نشط") are overwritten;
 *   name / region / phone / join date / contract columns are left as
 *   they are, so a later manual fix is never clobbered by a re-run.
 */

import { riderCodeError } from './activation';
import { addYearsIso, isIsoDateString } from './dates';
import { normalizeRiderCodeForPerformance, riderCodesMatch } from '@/lib/riderCodeUtils';
import { RecruitmentV2Error } from './errors';

export const RIDERS_TAB_TITLE = 'المناديب';

/** Contract type for every rider — Mohamed's decision 2026-11-30 23:53. */
export const RIDER_CONTRACT_TYPE = 'Part Time';

/** The 10 المناديب columns (A–J), in sheet order. */
export const RIDER_ROW_COLUMNS = [
  'كود',
  'الاسم',
  'المنطقة',
  'كود المشرف',
  'اسم المشرف',
  'رقم الهاتف',
  'تاريخ الانضمام',
  'الحالة (نشط/غير نشط)',
  'نوع العقد',
  'تاريخ انتهاء العقد (تلقائي)',
] as const;

/** 0-based indexes of the columns the upsert-update path may overwrite. */
export const RIDER_UPDATE_COLS = {
  supervisorCode: 3,
  supervisorName: 4,
  status: 7,
} as const;

export const RIDER_STATUS_ACTIVE = 'نشط';

export type BuildRiderRowInput = {
  riderCode: string;
  fullName: string;
  phone: string;
  /** English zone name (e.g. "Alexandria") — what المناديب.المنطقة holds live. */
  zone: string;
  /** Arabic governorate (e.g. "الإسكندرية") — fallback when no zone. */
  governorate: string;
  supervisorCode: string;
  supervisorName: string;
  /** Activation date (YYYY-MM-DD) — the join date; today when missing. */
  activationDateIso: string;
};

export type BuildRiderRowResult =
  | { ok: true; row: string[] }
  | { ok: false; error: string };

function todayIso(): string {
  return new Date().toISOString().split('T')[0];
}

/**
 * Build the 10-column المناديب row for a newly distributed rider.
 * Fails closed when the code is not a valid numeric rider code, or the
 * name / supervisor is missing — a bad row must never reach the sheet.
 */
export function buildRiderRow(input: BuildRiderRowInput): BuildRiderRowResult {
  const codeErr = riderCodeError(String(input.riderCode ?? ''));
  if (codeErr) return { ok: false, error: codeErr };
  const riderCode = normalizeRiderCodeForPerformance(String(input.riderCode ?? ''));
  const fullName = String(input.fullName ?? '').trim();
  if (!fullName) {
    return { ok: false, error: 'اسم الطيار مطلوب لإنشاء صف المناديب' };
  }
  const supervisorCode = String(input.supervisorCode ?? '').trim();
  if (!supervisorCode) {
    return { ok: false, error: 'كود المشرف مطلوب لإنشاء صف المناديب' };
  }
  const region =
    String(input.zone ?? '').trim() || String(input.governorate ?? '').trim();
  if (!region) {
    return { ok: false, error: 'المنطقة/المحافظة مطلوبة لإنشاء صف المناديب' };
  }
  const activationDateIso = String(input.activationDateIso ?? '').trim();
  const joinDate = isIsoDateString(activationDateIso) ? activationDateIso : todayIso();
  // Contract: Part Time for every rider; ends exactly 1 year after the
  // activation (join) date — Mohamed's decision 2026-11-30 23:53.
  const contractEndDate = addYearsIso(joinDate, 1) ?? '';
  return {
    ok: true,
    row: [
      riderCode,
      fullName,
      region,
      supervisorCode,
      String(input.supervisorName ?? '').trim(),
      String(input.phone ?? '').trim(),
      joinDate,
      RIDER_STATUS_ACTIVE,
      RIDER_CONTRACT_TYPE,
      contractEndDate,
    ],
  };
}

/**
 * Find a rider row by code (normalized match — leading zeros and Arabic
 * digits do not matter, same as the legacy findRiderInSheet). Returns the
 * 0-based index into the data rows (header excluded), or -1 when absent.
 */
export function findRiderRowIndex(
  rows: readonly (readonly unknown[])[],
  riderCode: string
): number {
  const want = normalizeRiderCodeForPerformance(String(riderCode ?? ''));
  if (!want) return -1;
  for (let i = 0; i < rows.length; i++) {
    const code = String(rows[i]?.[0] ?? '').trim();
    if (!code) continue;
    if (riderCodesMatch(code, want)) return i;
  }
  return -1;
}

/**
 * Validate the المناديب header row before any write: the tab must be the
 * real riders sheet, not a renamed or reordered tab. Throws (fail closed)
 * when the header cannot be read or does not match the expected columns.
 */
export function assertRidersHeader(header: readonly unknown[]): void {
  const got = (header ?? []).map((c) => String(c ?? '').trim());
  const mismatch =
    got.length < RIDER_ROW_COLUMNS.length ||
    RIDER_ROW_COLUMNS.some((h, i) => got[i] !== h);
  if (mismatch) {
    throw new RecruitmentV2Error(
      'عناوين ورقة المناديب غير متطابقة مع المتوقع (كود، الاسم، المنطقة، ' +
        'كود المشرف، اسم المشرف، رقم الهاتف، تاريخ الانضمام، الحالة، نوع ' +
        'العقد، تاريخ انتهاء العقد) — لم يُكتب صف المناديب. تأكد إن التاب ' +
        'هو ورقة المناديب الصحيحة ولم يتغير ترتيب أعمدتها.'
    );
  }
}
