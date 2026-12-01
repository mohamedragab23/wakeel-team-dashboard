/**
 * Recruitment V2 — governorates (client-safe constants).
 *
 * The 3 governorates El Wakeel hires in (Mohamed, 2026-11-30 21:44 —
 * no Giza): الإسكندرية، القاهرة، المنصورة.
 *
 * This module imports NOTHING and must stay import-free. The advertising
 * intake page and the reactivation page are 'use client' components and
 * need this list for their governorate dropdowns — importing it from
 * intake.ts pulled in ./store → lib/googleSheets → lib/requestTrace →
 * next/headers, which broke the Netlify production build (deploy
 * 6b0e07a6, 2026-12-01: "You're importing a component that needs
 * next/headers"). intake.ts re-exports the constant so server code is
 * unaffected.
 */

export const INTAKE_GOVERNORATES = ['الإسكندرية', 'القاهرة', 'المنصورة'] as const;

/**
 * Normalize a governorate spelling for comparison (same rules as
 * normalizeGovernorate in ./roles: trim, collapse whitespace, unify
 * alef forms أإآ → ا, ة → ه, ى → ي, lowercase Latin). Duplicated here
 * on purpose: this module must stay import-free (client-safe), so it
 * cannot import the server-side roles.ts helper.
 */
export function normalizeGovernorateSpelling(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

/**
 * Map a saved governorate value to its canonical spelling from
 * INTAKE_GOVERNORATES, so old rows saved with a spelling variant
 * (e.g. «الاسكندرية» without hamza, «القاهره» with ه) still display
 * correctly in the dropdown. Unknown values (e.g. «الجيزة» — not a
 * hiring governorate) are returned unchanged so the UI can still show
 * the saved value instead of silently blanking it.
 */
export function canonicalGovernorate(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const norm = normalizeGovernorateSpelling(raw);
  for (const g of INTAKE_GOVERNORATES) {
    if (normalizeGovernorateSpelling(g) === norm) return g;
  }
  return raw;
}
