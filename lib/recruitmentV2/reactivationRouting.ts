/**
 * Recruitment V2 — routing workedBefore candidates to the reactivation
 * lecture flow (fix 2026-12-02).
 *
 * DEFECT (verified live 2026-12-02, rider Karim 2833082): the lectures
 * page sent EVERY candidate through the generic gated lectures route,
 * which demands all papers before lecture registration. A reactivated
 * rider (workedBefore = 'نعم') must NOT be papers-gated for the
 * lecture: his papers were completed in his first cycle, and the
 * no-gate reactivation lecture flow already exists
 * (reactivationLecture.ts + /api/recruitment-v2/reactivation) — the
 * lectures page just never routed workedBefore candidates to it.
 *
 * This module is the pure routing decision, so it stays unit-testable
 * without the sheet store:
 * - isReactivationCandidate: the candidate row's workedBefore flag
 *   (col 23, 'نعم' / 'لا').
 * - findLinkedReactivation: the reactivation record that belongs to a
 *   candidate — matched by rider code first (the canonical key), then
 *   by normalized phone (digits only, +20 / leading zero ignored — the
 *   same convention as the intake duplicate guard). The phone fallback
 *   matters because the code is never written at intake (intake.ts
 *   P1-4) — it is linked later, or only known after the reactivation
 *   is confirmed against the import tab.
 *
 * Rules preserved (Mohamed): activation still requires the rider on
 * the Talabat reactivation import tab (only 'Approved & Created');
 * activation = lecture + 1 day; no Friday lectures. Those live in the
 * reactivation route/engine, not here — this module only decides WHICH
 * flow a candidate belongs to.
 */

import { normalizePhoneForCompare } from './intake';
import type { ReactivationRecord } from './store';

/** True when the candidate worked at Talabat before (col 23 = 'نعم'). */
export function isReactivationCandidate(workedBefore: unknown): boolean {
  return String(workedBefore ?? '').trim() === 'نعم';
}

export type ReactivationLinkCandidate = {
  riderCode?: unknown;
  phone?: unknown;
};

/**
 * The reactivation record for a candidate, if one exists. Code match
 * wins; otherwise a normalized-phone match links the record (the
 * candidate row may not carry the code yet). Returns null when nothing
 * links — the lectures page then offers the "confirm reactivation"
 * action instead of lecture buttons.
 */
export function findLinkedReactivation(
  candidate: ReactivationLinkCandidate,
  reactivations: readonly ReactivationRecord[]
): ReactivationRecord | null {
  const code = String(candidate.riderCode ?? '').trim();
  if (code) {
    const byCode = reactivations.find(
      (r) => String(r.riderCode ?? '').trim() === code
    );
    if (byCode) return byCode;
  }
  const phone = normalizePhoneForCompare(String(candidate.phone ?? ''));
  if (phone) {
    const byPhone = reactivations.find(
      (r) => normalizePhoneForCompare(String(r.phone ?? '')) === phone
    );
    if (byPhone) return byPhone;
  }
  return null;
}
