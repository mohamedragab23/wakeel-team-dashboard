/**
 * Recruitment V2 — strict calendar-date helpers (pure, Phase 1).
 *
 * All dates are calendar dates in `YYYY-MM-DD` form. Day-of-week is computed
 * in UTC so the result never shifts with the server's local timezone:
 * a lecture on "2027-01-01" is a Friday no matter where the code runs.
 */

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type IsoDateParts = { year: number; month: number; day: number };

/** Parse a strict `YYYY-MM-DD` date; null when malformed or not a real calendar day. */
export function parseIsoDate(value: unknown): IsoDateParts | null {
  if (typeof value !== 'string') return null;
  const m = ISO_DATE_RE.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isIsoDateString(value: unknown): value is string {
  return parseIsoDate(value) !== null;
}

/** Day of week for a `YYYY-MM-DD` date: 0 = Sunday … 6 = Saturday. Null when invalid. */
export function dayOfWeekIso(dateIso: string): number | null {
  const parts = parseIsoDate(dateIso);
  if (!parts) return null;
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

/** True when the date is a Friday (day 5). Invalid dates are not Fridays. */
export function isFridayIso(dateIso: string): boolean {
  return dayOfWeekIso(dateIso) === 5;
}

/** Add (or subtract) whole days to a `YYYY-MM-DD` date. Null when invalid. */
export function addDaysIso(dateIso: string, days: number): string | null {
  const parts = parseIsoDate(dateIso);
  if (!parts) return null;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Add (or subtract) whole years to a `YYYY-MM-DD` date. Null when invalid.
 * Same month/day next year; Feb 29 clamps to Feb 28 (no leap day). */
export function addYearsIso(dateIso: string, years: number): string | null {
  const parts = parseIsoDate(dateIso);
  if (!parts) return null;
  const year = parts.year + years;
  const lastDay = new Date(Date.UTC(year, parts.month, 0)).getUTCDate();
  const day = Math.min(parts.day, lastDay);
  const m = String(parts.month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

/** Compare two `YYYY-MM-DD` dates: -1 / 0 / 1. Null when either is invalid. */
export function compareIsoDates(a: string, b: string): number | null {
  const pa = parseIsoDate(a);
  const pb = parseIsoDate(b);
  if (!pa || !pb) return null;
  const ta = Date.UTC(pa.year, pa.month - 1, pa.day);
  const tb = Date.UTC(pb.year, pb.month - 1, pb.day);
  if (ta < tb) return -1;
  if (ta > tb) return 1;
  return 0;
}
