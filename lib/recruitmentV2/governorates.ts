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
