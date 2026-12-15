/**
 * Equipment V2 — dry-run final sheet generation (Phase 3, flow 4).
 *
 * DRY-RUN ONLY, by design: this module has no apply/post step anywhere.
 * It runs the engine + deductionsSheet.ts for one payout cycle and returns
 * the final Talabat sheet (ID | Deduction | Reason | Contract) for review,
 * plus the equipment report and the declaration review list. Nothing is
 * posted, applied, or written to any sheet by this module — Mohamed
 * reviews the output and uploads the sheet to Talabat's form by hand.
 * Financial Apply stays OFF (trigger agreed 2026-11-29: 2 clean dry-run
 * cycles with matching totals + Mohamed's review each cycle).
 *
 * Anti-bug rule: a rider is NEVER silently excluded. Liabilities that
 * cannot be scheduled (no activation date, no future cycle) land in
 * `equipmentReport.needsReview`; declaration mismatches land in
 * `declarationReviews` as 'mismatch_pending_review' (ledger NOT changed).
 */

import {
  buildInstallmentSchedule,
  computeExpectedDeductions,
  type ExpectedDeductionsReport,
  type InstallmentSchedule,
  type PayoutCycleRef,
  type VerifiedEquipmentActual,
} from './installments';
import {
  buildDeductionsSheet,
  type DeductionsSheet,
  type SupervisorSheetLine,
} from './deductionsSheet';
import { reviewDeductionsForCycle, type DeductionReviewItem } from './supervisorDeductions';
import type { SupervisorDeclaration } from './declarations';
import type { StoredLiability } from './sheetsStoreV2';
import { computeRemaining } from './liability';

export type DryRunInput = {
  cycleId: string;
  /** All payout cycles, chronological (for scheduling + declaration order). */
  cycles: PayoutCycleRef[];
  /** V2 liabilities (new only — old 800 liabilities stay as-is). */
  liabilities: StoredLiability[];
  /** Supervisor other-deductions for this cycle (already validated). */
  supervisorLines: SupervisorSheetLine[];
  /** All V2 declarations (the review uses the effective final one per rider). */
  declarations: readonly SupervisorDeclaration[];
  actuals?: readonly VerifiedEquipmentActual[];
};

export type DryRunResult = {
  /** Always 'dry-run' — there is no other mode. */
  mode: 'dry-run';
  cycleId: string;
  sheet: DeductionsSheet;
  equipmentReport: ExpectedDeductionsReport;
  declarationReviews: DeductionReviewItem[];
  generatedAtIso: string;
};

export function buildDryRunSheet(input: DryRunInput, nowIso: string = new Date().toISOString()): DryRunResult {
  const { cycleId, cycles, liabilities, supervisorLines, declarations } = input;
  if (!cycleId || typeof cycleId !== 'string') {
    throw new Error('cycleId must be a non-empty string');
  }
  const cycleOrder = cycles.map((c) => c.cycleId);
  const schedules = new Map<string, InstallmentSchedule>();
  for (const liability of liabilities) {
    if (computeRemaining(liability) <= 0) continue;
    if (!liability.activationDateIso) continue; // -> needsReview via computeExpectedDeductions
    try {
      const schedule = buildInstallmentSchedule(liability, liability.activationDateIso, cycles);
      if (schedule) schedules.set(liability.liabilityId, schedule);
    } catch {
      // A malformed record belongs in needsReview, not a failed entire cycle.
    }
  }
  const equipmentReport = computeExpectedDeductions(liabilities, schedules, cycleId, cycles, input.actuals);
  // The schedule remains an informational report only. Equipment appears in
  // the export exclusively when a supervisor entered it for this cycle.
  const sheet = buildDeductionsSheet({ cycleId, equipmentLines: [], supervisorLines });
  const declarationReviews = reviewDeductionsForCycle({
    declarations,
    liabilities,
    cycleId,
    cycleOrder,
  });
  return {
    mode: 'dry-run',
    cycleId,
    sheet,
    equipmentReport,
    declarationReviews,
    generatedAtIso: nowIso,
  };
}
