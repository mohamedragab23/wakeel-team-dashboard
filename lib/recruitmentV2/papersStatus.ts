/**
 * Recruitment V2 — papersStatus (col 56, BE) writer (Fix 5, walkthrough
 * 2026-12-01).
 *
 * The papersStatus column was NEVER written, so the lectures page showed
 * «الورق: غير مكتمل» even when the documents page said complete. This
 * module is the single place that recomputes the status from the
 * candidate's docs and writes it to CANDIDATE_V2_COLS.papersStatus
 * (col 56):
 * - computeAndWritePapersStatus: read row + docs, compute, write — used
 *   by the documents POST after a confirmed upload.
 * - computePapersStatusForRow: the pure computation over an already
 *   loaded row + docs — used by the lectures POST register so the status
 *   lands in the SAME updateCandidateCells write as the lecture cells.
 *
 * Vehicle branching, receipt rule (exactly 2 × 10,000 EGP) and license
 * rule (motorcycle only) all live in papers.ts — nothing is reimplemented
 * here. The live family-contacts count (contacts tab) wins over the count
 * stored on the insurance doc when it is > 0; otherwise the stored count
 * applies, so old rows keep working (Fix 6).
 */

import { buildChecklistFromDocs, type CandidateDoc } from './documents';
import { papersStatus } from './papers';
import { CANDIDATE_V2_COLS } from './store';

export type PapersStatusValue = 'complete' | 'incomplete';

/** Minimal store surface this module needs (structural — no store import cycle). */
export type PapersStatusStore = {
  listCandidateRows(): Promise<string[][]>;
  listDocs(candidateId: string): Promise<CandidateDoc[]>;
  updateCandidateCells(candidateId: string, cells: Record<number, string>): Promise<void>;
};

/** Candidate-row column of vehicleType (col 22); vehiclePlan is col 57 (CANDIDATE_V2_COLS). */
const VEHICLE_TYPE_COL = 22;

export function computePapersStatusForRow(
  row: readonly unknown[] | null | undefined,
  docs: readonly CandidateDoc[],
  liveFamilyContactsCount?: number
): PapersStatusValue {
  const vehicleType = String(row?.[VEHICLE_TYPE_COL] ?? '');
  const vehiclePlan = String(row?.[CANDIDATE_V2_COLS.vehiclePlan] ?? '');
  const live =
    typeof liveFamilyContactsCount === 'number' && liveFamilyContactsCount > 0
      ? liveFamilyContactsCount
      : undefined;
  const checklist = buildChecklistFromDocs(docs, live);
  return papersStatus(checklist, vehicleType, vehiclePlan);
}

/**
 * Recompute the papers status for a candidate from his row + docs and
 * write it to col 56. Returns the written status. Throws when the
 * candidate row does not exist (the caller decides whether a write
 * failure fails the request — the documents POST treats it as a warning,
 * never as a failed upload, because the doc itself IS saved).
 */
export async function computeAndWritePapersStatus(
  store: PapersStatusStore,
  candidateId: string,
  liveFamilyContactsCount?: number
): Promise<PapersStatusValue> {
  const rows = await store.listCandidateRows();
  const row = rows.find((r) => String(r[0] ?? '').trim() === candidateId) ?? null;
  if (!row) {
    throw new Error('المرشح غير موجود');
  }
  const docs = await store.listDocs(candidateId);
  const status = computePapersStatusForRow(row, docs, liveFamilyContactsCount);
  await store.updateCandidateCells(candidateId, {
    [CANDIDATE_V2_COLS.papersStatus]: status,
  });
  return status;
}
