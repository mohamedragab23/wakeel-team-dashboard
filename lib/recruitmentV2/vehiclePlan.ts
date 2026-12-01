/**
 * Recruitment V2 — vehicle plan (what the rider will work with).
 *
 * Decision (2026-12-01, intake vehicle/equipment field): this is a NEW
 * field, NOT an extension of `vehicleType` — and the grep behind that
 * decision is recorded here so nobody re-litigates it:
 *
 * - `vehicleType` (candidate col 22) is binary by construction:
 *   `VEHICLE_TYPE_VALUES = ['موتوسيكل', 'عجلة']` (lib/recruitment/types.ts),
 *   the sheet parser coerces anything else to 'موتوسيكل'
 *   (`asEnum(..., VEHICLE_TYPE_VALUES, 'موتوسيكل')`), the outreach lead
 *   reader is binary too, and the delivery/equipment side derives the
 *   bag type from a moto/bike bit (`bicycleBagHeld ? 'bicycle' :
 *   'motorcycle'`). Storing 'معهوش وعايز يأجر' / 'معهوش وعايز يقسّط'
 *   in `vehicleType` would silently become 'موتوسيكل' on the next read.
 * - So the intake answer lives in its own append-only V2 column
 *   `vehiclePlan` (candidate col 57 — see CANDIDATE_V2_COLS in store.ts)
 *   with exactly these 4 values, and `vehicleType` keeps meaning "the
 *   vehicle the rider actually has": موتوسيكل → 'موتوسيكل', عجلة →
 *   'عجلة', rent/installments → '' (not known yet — the manager sets
 *   the real vehicle at the office when the rider gets one).
 *
 * Papers branching (papers.ts `isLicenseRequired`): a license is
 * required ONLY for 'موتوسيكل'. Bicycle riders need no license (P1-6),
 * and rent/installments riders have no vehicle yet, so no license
 * either — the license question is decided later, when they actually
 * get a motorcycle.
 *
 * This module is import-free on purpose (same pattern as
 * ./governorates.ts) so 'use client' pages can import the option list
 * without pulling in the server-only store chain.
 */

/** Exactly the 4 intake answers — nothing else is a valid vehicle plan. */
export const VEHICLE_PLAN_VALUES = [
  'موتوسيكل',
  'عجلة',
  'معهوش وعايز يأجر',
  'معهوش وعايز يقسّط',
] as const;

export type VehiclePlan = (typeof VEHICLE_PLAN_VALUES)[number];

/** Normalize a raw value to a known plan, or '' when missing/unknown. */
export function normalizeVehiclePlan(value: unknown): VehiclePlan | '' {
  const v = String(value ?? '').trim();
  return (VEHICLE_PLAN_VALUES as readonly string[]).includes(v)
    ? (v as VehiclePlan)
    : '';
}

export function isKnownVehiclePlan(value: unknown): value is VehiclePlan {
  return normalizeVehiclePlan(value) !== '';
}

/**
 * The `vehicleType` (col 22) for an intake plan. Rent/installments
 * riders have no vehicle yet, so this is '' — unknown, not motorcycle.
 * Callers that need a non-empty fallback (legacy rows) should default
 * to 'موتوسيكل' themselves; papers.ts fails closed the same way.
 */
export function vehicleTypeForPlan(
  plan: VehiclePlan | '' | unknown
): 'موتوسيكل' | 'عجلة' | '' {
  const p = normalizeVehiclePlan(plan);
  if (p === 'موتوسيكل') return 'موتوسيكل';
  if (p === 'عجلة') return 'عجلة';
  return '';
}
