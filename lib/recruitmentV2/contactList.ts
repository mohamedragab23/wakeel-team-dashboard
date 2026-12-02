/**
 * Recruitment V2 — contact-list row filter (pure).
 *
 * Walkthrough 2026-12-01: the contact API filtered on a non-empty
 * sourceGirl ("V2 intakes only"), so every office-entered candidate
 * (empty sourceGirl) never appeared on the lectures page or the
 * contacts page. The "V2 intakes only" intent was to keep out
 * legacy/archived rows — the correct discriminator is the pipeline
 * status (candidate row col 15, same fallback as rowToCandidate in
 * lib/recruitment/recruitmentSheetParser.ts): '' (empty = active) or
 * 'active' is active; any other value (e.g. 'archived') is dropped.
 * Rows with an empty id are dropped too.
 *
 * Governorate scoping is applied exactly as the route did before:
 * admins see all governorates, managers only their own
 * (canManagerAccessCandidate).
 */

import { canManagerAccessCandidate } from './roles';

const ID_COL = 0;
const PIPELINE_STATUS_COL = 15;
const GOVERNORATE_COL = 24;

export type ContactListScope = {
  /** True for a recruitment manager (governorate-scoped), false for admin. */
  isManager: boolean;
  /** The manager's governorate (dataZone); ignored for admins. */
  governorate: string;
};

/** True when the row is an active candidate (col 15 '' or 'active'). */
export function isActiveCandidateRow(row: readonly unknown[]): boolean {
  const status = String(row[PIPELINE_STATUS_COL] ?? '')
    .trim()
    .toLowerCase();
  return status === '' || status === 'active';
}

/**
 * Keep the manager's active candidates: drop rows with an empty id,
 * drop non-active pipeline statuses, and — for managers — drop rows
 * outside their governorate. Non-managers (admin) see all governorates.
 */
export function filterContactRows(
  rows: readonly (readonly unknown[])[],
  scope: ContactListScope
): (readonly unknown[])[] {
  return rows.filter((row) => {
    if (!String(row[ID_COL] ?? '').trim()) return false;
    if (!isActiveCandidateRow(row)) return false;
    if (!scope.isManager) return true;
    return canManagerAccessCandidate(
      scope.governorate,
      String(row[GOVERNORATE_COL] ?? '')
    );
  });
}
