/**
 * Equipment V2 — installment schedule over payout cycles (fresh rebuild, Phase 1).
 *
 * Rules from Mohamed (2026-11-29):
 * - Liability is split over 3 payout cycles (900 -> 300/300/300, 800 -> 267/267/266).
 *   The 800 ladder is rounded to whole EGP per Mohamed's decision (2026-11-29):
 *   the Talabat deductions sheet takes whole EGP only, so the engine holds
 *   the rounded schedule as the single source of truth — never 266.67.
 * - A rider activated MID-cycle starts deductions from the NEXT cycle.
 * - Unpaid amounts CARRY FORWARD to the next cycle (never silently dropped).
 *
 * Anti-bug rule (the 76,720-vs-1,800 bug): an expected-deductions total must
 * be the sum of EVERY rider's true remaining due for the cycle. A rider is
 * NEVER silently excluded — if a rider cannot be scheduled, they appear in
 * `needsReview` with a reason, and the total still counts what is known.
 * All money is integer piasters.
 */

import { EquipmentV2Error, splitInstallments, INSTALLMENT_CYCLE_COUNT } from './pricing';
import { computeRemaining, type EquipmentLiability } from './liability';

/** Minimal payout-cycle reference (V2's own shape; maps to lib/payoutCycles types). */
export type PayoutCycleRef = {
  cycleId: string;
  cycleNumber: number;
  /** YYYY-MM-DD, inclusive. */
  startDate: string;
  /** YYYY-MM-DD, inclusive. */
  endDate: string;
};

export type CycleInstallment = {
  cycleId: string;
  cycleNumber: number;
  installmentIndex: number; // 0-based within the 3-installment ladder
  duePiasters: number;
  paidPiasters: number;
  /** Amount carried into this installment from an earlier unpaid cycle. */
  carriedInPiasters: number;
};

export type InstallmentSchedule = {
  liabilityId: string;
  riderCode: string;
  installments: CycleInstallment[];
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertIsoDate(v: string, field: string): void {
  if (!ISO_DATE_RE.test(v) || Number.isNaN(new Date(`${v}T00:00:00.000Z`).getTime())) {
    throw new EquipmentV2Error(`${field} must be a valid YYYY-MM-DD date`);
  }
}

/**
 * First cycle a rider's deductions may start in.
 *
 * - Activation on or before a cycle's start date -> that cycle.
 * - Activation INSIDE a cycle (after start, on/before end) -> the NEXT cycle.
 * - Activation before the first listed cycle -> the first cycle.
 * - Activation after every listed cycle -> null (no cycle available yet).
 */
export function resolveFirstDeductionCycle(
  activationDateIso: string,
  cycles: PayoutCycleRef[],
): PayoutCycleRef | null {
  assertIsoDate(activationDateIso, 'activationDateIso');
  const sorted = [...cycles].sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
  for (const cycle of sorted) {
    assertIsoDate(cycle.startDate, 'cycle.startDate');
    assertIsoDate(cycle.endDate, 'cycle.endDate');
    if (activationDateIso <= cycle.startDate) return cycle;
    if (activationDateIso <= cycle.endDate) {
      // Activated mid-cycle: deductions start the NEXT cycle.
      const idx = sorted.indexOf(cycle);
      return sorted[idx + 1] ?? null;
    }
  }
  return null;
}

/**
 * Build the 3-installment schedule for a liability, starting at the first
 * deduction cycle for the rider's activation date.
 * Returns null when no future cycle exists (activation after all cycles).
 */
export function buildInstallmentSchedule(
  liability: EquipmentLiability,
  activationDateIso: string,
  cycles: PayoutCycleRef[],
): InstallmentSchedule | null {
  const sorted = [...cycles].sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
  const first = resolveFirstDeductionCycle(activationDateIso, sorted);
  if (!first) return null;
  const firstIdx = sorted.indexOf(first);
  const parts = splitInstallments(liability.originalDebtPiasters, INSTALLMENT_CYCLE_COUNT);
  const installments: CycleInstallment[] = [];
  for (let i = 0; i < INSTALLMENT_CYCLE_COUNT; i++) {
    const cycle = sorted[firstIdx + i];
    if (!cycle) break; // fewer cycles left than installments: rest stays unscheduled (see carryForward)
    installments.push({
      cycleId: cycle.cycleId,
      cycleNumber: cycle.cycleNumber,
      installmentIndex: i,
      duePiasters: parts[i],
      paidPiasters: 0,
      carriedInPiasters: 0,
    });
  }
  return { liabilityId: liability.liabilityId, riderCode: liability.riderCode, installments };
}

/** Apply a payment/deduction to one installment of a schedule (pure). */
export function applyToInstallment(
  schedule: InstallmentSchedule,
  cycleId: string,
  amountPiasters: number,
): InstallmentSchedule {
  if (!Number.isInteger(amountPiasters) || amountPiasters <= 0) {
    throw new EquipmentV2Error('amount must be a positive integer (piasters)');
  }
  const idx = schedule.installments.findIndex((s) => s.cycleId === cycleId);
  if (idx < 0) {
    throw new EquipmentV2Error(`cycle ${cycleId} is not in the installment schedule`);
  }
  const inst = schedule.installments[idx];
  const unpaid = inst.duePiasters - inst.paidPiasters;
  if (amountPiasters > unpaid) {
    throw new EquipmentV2Error(`amount ${amountPiasters} exceeds unpaid ${unpaid} piasters for cycle ${cycleId}`);
  }
  const next = schedule.installments.map((s, i) =>
    i === idx ? { ...s, paidPiasters: s.paidPiasters + amountPiasters } : s,
  );
  return { ...schedule, installments: next };
}

/**
 * Carry one closed cycle's unpaid amount forward to the NEXT cycle's due
 * (recorded as carried-in). Only the cycle that just closed is carried —
 * future cycles are not touched, so nothing is double-carried.
 * If the closed cycle is the last one, its unpaid stays on it (still owed,
 * never dropped) and `carriedPiasters` is 0.
 */
export function carryForwardUnpaid(
  schedule: InstallmentSchedule,
  closedCycleId: string,
): { schedule: InstallmentSchedule; carriedPiasters: number } {
  const installments = schedule.installments.map((s) => ({ ...s }));
  const idx = installments.findIndex((s) => s.cycleId === closedCycleId);
  if (idx < 0) {
    throw new EquipmentV2Error(`cycle ${closedCycleId} is not in the installment schedule`);
  }
  const unpaid = installments[idx].duePiasters - installments[idx].paidPiasters;
  if (unpaid <= 0 || idx === installments.length - 1) {
    return { schedule: { ...schedule, installments }, carriedPiasters: 0 };
  }
  installments[idx + 1].duePiasters += unpaid;
  installments[idx + 1].carriedInPiasters += unpaid;
  return { schedule: { ...schedule, installments }, carriedPiasters: unpaid };
}

/**
 * Total still owed across the whole schedule. Carried-in amounts are NOT
 * double-counted: each installment contributes (due - carriedIn - paid).
 */
export function scheduleRemainingPiasters(schedule: InstallmentSchedule): number {
  return schedule.installments.reduce(
    (sum, s) => sum + Math.max(0, s.duePiasters - s.carriedInPiasters - s.paidPiasters),
    0,
  );
}

export type ExpectedDeductionsLine = {
  riderCode: string;
  liabilityId: string;
  cycleId: string;
  duePiasters: number;
  remainingPiasters: number;
};

export type ExpectedDeductionsReport = {
  cycleId: string;
  /** Sum of EVERY included rider's due — never silently reduced. */
  totalDuePiasters: number;
  lines: ExpectedDeductionsLine[];
  /**
   * Riders that could NOT be scheduled for this cycle (e.g. no future cycle
   * yet, missing activation date). They are REPORTED here — never dropped.
   */
  needsReview: { riderCode: string; liabilityId: string; reason: string }[];
};

/** Equipment-specific Talabat reconciliation, not a requested deduction. */
export type VerifiedEquipmentActual = {
  evidenceId: string;
  liabilityId: string;
  riderCode: string;
  cycleId: string;
  actualPiasters: number;
  actualDate: string;
};

/**
 * Expected deductions file for one payout cycle.
 *
 * This is the regression guard for the old 76,720-vs-1,800 bug: the total is
 * always the exact sum of the listed lines, every liability with a remaining
 * balance and a due installment in this cycle is included, and anything that
 * cannot be scheduled lands in `needsReview` instead of vanishing.
 */
export function computeExpectedDeductions(
  liabilities: EquipmentLiability[],
  schedules: Map<string, InstallmentSchedule>,
  cycleId: string,
  cycles?: readonly PayoutCycleRef[],
  actuals: readonly VerifiedEquipmentActual[] = [],
): ExpectedDeductionsReport {
  const lines: ExpectedDeductionsLine[] = [];
  const needsReview: ExpectedDeductionsReport['needsReview'] = [];
  for (const liability of liabilities) {
    const remaining = computeRemaining(liability);
    if (remaining <= 0) continue; // settled: nothing due, correctly excluded
    const schedule = schedules.get(liability.liabilityId);
    if (!schedule) {
      needsReview.push({
        riderCode: liability.riderCode,
        liabilityId: liability.liabilityId,
        reason: 'no installment schedule built for this liability',
      });
      continue;
    }
    if (cycles) {
      const ordered = [...cycles].sort((a, b) => a.startDate.localeCompare(b.startDate));
      const currentIndex = ordered.findIndex((cycle) => cycle.cycleId === cycleId);
      if (currentIndex < 0 || schedule.installments.some((part) => !ordered.some((cycle) => cycle.cycleId === part.cycleId))) {
        needsReview.push({ riderCode: liability.riderCode, liabilityId: liability.liabilityId, reason: 'cannot place installment in payout cycle order' });
        continue;
      }
      const firstIndex = ordered.findIndex((cycle) => cycle.cycleId === schedule.installments[0]?.cycleId);
      if (firstIndex < 0) {
        needsReview.push({ riderCode: liability.riderCode, liabilityId: liability.liabilityId, reason: 'installment schedule is empty' });
        continue;
      }
      // Before the first eligible cycle nothing is due. Thereafter the
      // cumulative scheduled amount, less recorded payments, carries over.
      if (currentIndex < firstIndex) continue;
      let verifiedPaid = 0;
      let missingEvidence = false;
      for (let index = firstIndex; index < currentIndex; index++) {
        const matches = actuals.filter((item) => item.liabilityId === liability.liabilityId && item.riderCode === liability.riderCode && item.cycleId === ordered[index].cycleId);
        if (matches.length !== 1 || !matches[0].evidenceId || !/^\d{4}-\d{2}-\d{2}$/.test(matches[0].actualDate) || matches[0].actualDate > ordered[currentIndex].endDate || !Number.isSafeInteger(matches[0].actualPiasters) || matches[0].actualPiasters < 0) {
          missingEvidence = true;
          break;
        }
        verifiedPaid += matches[0].actualPiasters;
      }
      if (missingEvidence || verifiedPaid + liability.cashPaidPiasters > liability.originalDebtPiasters || (liability.talabatDeductedPiasters !== 0 && liability.talabatDeductedPiasters !== verifiedPaid)) {
        needsReview.push({ riderCode: liability.riderCode, liabilityId: liability.liabilityId, reason: 'prior-cycle equipment payment requires unambiguous verified Talabat evidence' });
        continue;
      }
      const scheduled = schedule.installments.reduce((sum, part) => {
        const index = ordered.findIndex((cycle) => cycle.cycleId === part.cycleId);
        return index <= currentIndex ? sum + part.duePiasters : sum;
      }, 0);
      const paid = liability.cashPaidPiasters + verifiedPaid;
      const verifiedRemaining = Math.max(0, liability.originalDebtPiasters - paid);
      const due = Math.min(remaining, verifiedRemaining, Math.max(0, scheduled - paid));
      if (due > 0) lines.push({ riderCode: liability.riderCode, liabilityId: liability.liabilityId, cycleId, duePiasters: due, remainingPiasters: remaining });
      continue;
    }
    const inst = schedule.installments.find((s) => s.cycleId === cycleId);
    if (!inst) {
      needsReview.push({
        riderCode: liability.riderCode,
        liabilityId: liability.liabilityId,
        reason: `no installment falls in cycle ${cycleId} (may need a later cycle)`,
      });
      continue;
    }
    const due = Math.min(inst.duePiasters - inst.paidPiasters, remaining);
    if (due > 0) {
      lines.push({
        riderCode: liability.riderCode,
        liabilityId: liability.liabilityId,
        cycleId,
        duePiasters: due,
        remainingPiasters: remaining,
      });
    }
  }
  const totalDuePiasters = lines.reduce((sum, l) => sum + l.duePiasters, 0);
  return { cycleId, totalDuePiasters, lines, needsReview };
}
