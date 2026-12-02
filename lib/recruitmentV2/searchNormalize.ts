/**
 * Recruitment — shared search/display normalizers (client-safe: no imports).
 *
 * One place for the three rules the walkthrough proved were applied
 * inconsistently across pages (2026-12-01):
 * - Names: Arabic-insensitive (alef/hamza forms, ة/ه, ى/ي) — the
 *   documents search already did this; the candidates list did not.
 * - Phones: stored WITHOUT the leading zero (Google Sheets strips it
 *   when a phone is stored as a number — see phonesMatchForDuplicate in
 *   lib/recruitment/phaseB), so search must compare digit-normalized
 *   and display must restore the zero for Egyptian mobiles.
 * - Display: a stored 10-digit mobile starting with 1 is shown with
 *   its leading 0 (01000000002, not 1000000002).
 */

/** Arabic-insensitive comparison form: alef forms → ا, ة → ه, ى → ي. */
export function normalizeArabicForSearch(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

/**
 * Digits only, Arabic-Indic digits converted to Western, an Egypt +20
 * prefix and one leading zero dropped — «٠١٠٠» and «0100» and «100»
 * all compare equal.
 */
export function normalizePhoneDigits(value: unknown): string {
  let digits = String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
  if (digits.startsWith('20')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

/**
 * Display a stored phone. A stored 10-digit Egyptian mobile starting
 * with 1 lost its leading 0 to Sheets numeric coercion — show it with
 * the 0 restored. Anything else is returned as stored.
 */
export function displayEgyptianPhone(value: unknown): string {
  const raw = String(value ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  if (/^1\d{9}$/.test(digits)) return `0${digits}`;
  return raw;
}

/** True when the query matches the stored phone (digit substring, ≥4 digits). */
export function phoneMatchesQuery(storedPhone: unknown, query: unknown): boolean {
  const q = normalizePhoneDigits(query);
  if (q.length < 4) return false;
  return normalizePhoneDigits(storedPhone).includes(q);
}

/** True when the query matches the name (Arabic-insensitive substring). */
export function nameMatchesQuery(fullName: unknown, query: unknown): boolean {
  const q = normalizeArabicForSearch(query);
  if (!q) return false;
  return normalizeArabicForSearch(fullName).includes(q);
}
