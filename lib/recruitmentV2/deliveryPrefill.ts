/**
 * Recruitment V2 — equipment delivery prefill (pure, P2-15).
 *
 * The delivery form used to ask for rider code / name / zone / supervisor /
 * activation date as free text. Now the rider's record fills them:
 * - the «جاهز للاستلام» page links here with the pickup row's data, and
 * - the form itself can look a rider up by code in the pickup list.
 *
 * This module imports NOTHING and must stay import-free: both the pickup
 * page and the delivery page are 'use client' components. The input type
 * is structural (not PickupRow) on purpose — importing pickup.ts would
 * drag in ./config + ./roles.
 *
 * Editable-after-prefill rule (documented here and on the form):
 * - riderCode: ALWAYS editable — it is the lookup key.
 * - supervisorCode: ALWAYS editable — a reactivated rider may not be
 *   distributed yet (no supervisor in the pickup record), and the
 *   المناديب roster is the final authority at submit time.
 * - riderName / zone / activationDateIso: read-only once prefilled from
 *   a record (they come from the candidate/distribution record — the
 *   source of truth), unlockable with the form's «تعديل يدوي» toggle
 *   for a genuine correction.
 */

export type DeliveryPrefill = {
  riderCode: string;
  riderName: string;
  zone: string;
  supervisorCode: string;
  activationDateIso: string;
};

/** Minimal pickup-row shape the prefill mapping needs. */
export type PrefillSourceRow = {
  kind: 'new' | 'reactivation';
  riderCode: string;
  fullName: string;
  zone: string;
  supervisorCode: string;
  activationDate?: string;
  reactivatedAtIso?: string;
};

export const DELIVERY_FORM_PATH = '/recruitment/equipment-v2-delivery';

/** Rider codes are numeric: trim, unify Arabic-Indic digits, drop leading zeros. */
export function normalizeRiderCodeForLookup(code: unknown): string {
  const digits = String(code ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
  return digits.replace(/^0+/, '');
}

/**
 * Map a pickup row to the delivery form's fields. New riders carry the
 * activation date; reactivations carry the reactivation date (YYYY-MM-DD
 * slice of the ISO timestamp).
 */
export function mapPickupRowToDeliveryPrefill(row: PrefillSourceRow): DeliveryPrefill {
  const activationDateIso =
    row.kind === 'new'
      ? String(row.activationDate ?? '').trim()
      : String(row.reactivatedAtIso ?? '').slice(0, 10);
  return {
    riderCode: String(row.riderCode ?? '').trim(),
    riderName: String(row.fullName ?? '').trim(),
    zone: String(row.zone ?? '').trim(),
    supervisorCode: String(row.supervisorCode ?? '').trim(),
    activationDateIso,
  };
}

/** Find a pickup row by rider code (normalized match — leading zeros / Arabic digits do not matter). */
export function findPickupRowByRiderCode<T extends { riderCode: string }>(
  rows: readonly T[],
  riderCode: string
): T | null {
  const want = normalizeRiderCodeForLookup(riderCode);
  if (!want) return null;
  for (const row of rows) {
    if (normalizeRiderCodeForLookup(row.riderCode) === want) return row;
  }
  return null;
}

/** Build the delivery-form link for a pickup row (empty fields omitted). */
export function buildDeliveryFormLink(row: PrefillSourceRow): string {
  const prefill = mapPickupRowToDeliveryPrefill(row);
  const params = new URLSearchParams();
  if (prefill.riderCode) params.set('riderCode', prefill.riderCode);
  if (prefill.riderName) params.set('riderName', prefill.riderName);
  if (prefill.zone) params.set('zone', prefill.zone);
  if (prefill.supervisorCode) params.set('supervisorCode', prefill.supervisorCode);
  if (prefill.activationDateIso) params.set('activationDate', prefill.activationDateIso);
  const query = params.toString();
  return query ? `${DELIVERY_FORM_PATH}?${query}` : DELIVERY_FORM_PATH;
}

/** Parse the delivery form's query params back into a prefill (missing = ''). */
export function parseDeliveryPrefillParams(search: string | URLSearchParams): DeliveryPrefill {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  return {
    riderCode: String(params.get('riderCode') ?? '').trim(),
    riderName: String(params.get('riderName') ?? '').trim(),
    zone: String(params.get('zone') ?? '').trim(),
    supervisorCode: String(params.get('supervisorCode') ?? '').trim(),
    activationDateIso: String(params.get('activationDate') ?? '').trim(),
  };
}
