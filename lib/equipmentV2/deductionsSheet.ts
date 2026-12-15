/**
 * Equipment V2 — final deductions sheet generator (fresh rebuild, Phase 2).
 *
 * THE REAL FLOW (from Mohamed, 2026-11-29):
 * A rider is actually deducted when Mohamed uploads a deductions sheet
 * (شيت الاستقطاع) to Talabat's "فورم الاستقطاعات". The system does NOT post
 * deductions into any wallet — Financial Apply stays OFF. This module builds
 * the final sheet, ready for Mohamed to review and upload by hand.
 *
 * SHEET FORMAT (from Mohamed's example file, 77 riders, 89,544 EGP total):
 *   4 columns, header row: ID | Deduction | Reason | Contract
 *   ONE row per rider. Contract is always "Wakeel".
 *
 * MERGE RULE (confirmed by Mohamed, 2026-11-29):
 * - All deduction components, including equipment, are entered by the supervisor.
 * - One row per rider with the TOTAL deduction; the Reason column lists ALL
 *   components joined with " + ", each rendered as "<label> <amount>", e.g.
 *   "معدات 300 + سلفه 200 + مديونية سابقه 100" for a total of 600.
 * - Reason labels are used VERBATIM as given — "سوالب سابقة" and
 *   "مديونية سابقه" are kept as two different labels, never normalized or
 *   mapped to each other. "معدات" is the equipment label; "سلفه" is the
 *   advance label; "خصم تشغيل" is the operating-deduction label.
 * - Component order in Reason: equipment first, then supervisor lines in
 *   the order they were given.
 * - Row order follows first-appearance order of the rider in the inputs.
 *   Rows are NEVER sorted by rider code (the example file is not sorted).
 *
 * VALIDATION (fail-closed — the anti-bug rule from Phase 1):
 * A rider row is produced ONLY when every component amount is a positive
 * integer (whole EGP) and the total is > 0 and the rider code is present.
 * Anything else lands in `exceptions` with a reason and produces NO row —
 * nothing is ever silently dropped. A duplicate equipment line (same rider
 * + cycle + installment) is the ONE exception to "no row": the first line
 * counts once, the duplicate is reported in `exceptions`.
 *
 * RESOLVED — 800-EGP installments are whole EGP (267/267/266):
 * Per Mohamed's decision (2026-11-29) the Talabat sheet takes whole EGP
 * only, so the engine splits an 800 liability as 26700/26700/26600
 * piasters. Those lines are whole EGP and place on the sheet normally.
 * The fractional-amount rejection below still guards against genuinely
 * fractional amounts (e.g. a supervisor entering a non-integer amount) —
 * it is a validation guard, not an 800 workaround.
 */

import { PIASTERS_PER_EGP } from './pricing';
import { IdempotencyStore } from './idempotency';
import type { ExpectedDeductionsLine } from './installments';

export const DEDUCTIONS_SHEET_HEADER = ['ID', 'Deduction', 'Reason', 'Contract'] as const;
export const DEDUCTIONS_SHEET_CONTRACT = 'Wakeel' as const;
export const EQUIPMENT_REASON_LABEL = 'معدات';

/** One equipment component of a rider's deduction, for one payout cycle. */
export type EquipmentSheetLine = {
  riderCode: string;
  cycleId: string;
  /** 0-based index within the 3-installment ladder. */
  installmentIndex: number;
  /** Whole EGP, positive integer. Fractional amounts are rejected. */
  amountEgp: number;
  liabilityId?: string;
};

/** One supervisor-decided deduction component (label used verbatim). */
export type SupervisorSheetLine = {
  riderCode: string;
  /** Whole EGP, positive integer. */
  amountEgp: number;
  /** Verbatim label as the supervisor wrote it — never normalized. */
  reason: string;
};

/** One sheet row: [ID, Deduction, Reason, Contract]. */
export type DeductionsSheetRow = [string, number, string, typeof DEDUCTIONS_SHEET_CONTRACT];

export type DeductionsSheetException = {
  riderCode: string;
  reason: string;
};

export type DeductionsSheetTotals = {
  riderCount: number;
  grandTotal: number;
  /** Subtotal per verbatim reason label, over produced rows only. */
  byReason: Record<string, number>;
};

export type DeductionsSheet = {
  cycleId: string;
  header: readonly ['ID', 'Deduction', 'Reason', 'Contract'];
  rows: DeductionsSheetRow[];
  exceptions: DeductionsSheetException[];
  totals: DeductionsSheetTotals;
};

export type BuildDeductionsSheetInput = {
  cycleId: string;
  equipmentLines: EquipmentSheetLine[];
  supervisorLines: SupervisorSheetLine[];
};

/**
 * Bridge from the engine's expected-deductions output (piasters) to a
 * sheet equipment line (whole EGP). Engine amounts are whole EGP by
 * construction (see pricing.splitInstallments — whole-EGP rounding per
 * Mohamed's decision 2026-11-29), so this division is exact. Never round
 * here: the rounding rule lives in the engine, the single source of truth.
 */
export function expectedDeductionLineToSheetLine(
  line: ExpectedDeductionsLine,
  installmentIndex: number,
): EquipmentSheetLine {
  return {
    riderCode: line.riderCode,
    cycleId: line.cycleId,
    installmentIndex,
    amountEgp: line.duePiasters / PIASTERS_PER_EGP,
    liabilityId: line.liabilityId,
  };
}

type Component = { label: string; amountEgp: number };

function amountProblem(amount: unknown, riderCode: string, context: string): string | null {
  if (typeof amount !== 'number' || Number.isNaN(amount)) {
    return `rider ${riderCode}: ${context} amount is not a number`;
  }
  if (!Number.isInteger(amount)) {
    return (
      `rider ${riderCode}: ${context} amount ${amount} EGP is not a whole number of EGP ` +
      `(the Talabat sheet takes whole EGP only)`
    );
  }
  if (amount <= 0) {
    return `rider ${riderCode}: ${context} amount ${amount} EGP is not positive`;
  }
  return null;
}

/**
 * Build the final deductions sheet for one payout cycle.
 *
 * Pure function. Equipment lines are deduplicated by rider + cycle +
 * installment (idempotency key); supervisor lines are kept in the order
 * given. Riders with any blocking problem produce NO row and appear in
 * `exceptions` instead — except duplicates, which are reported while the
 * row is still produced from the first line.
 */
export function buildDeductionsSheet(input: BuildDeductionsSheetInput): DeductionsSheet {
  const { cycleId, equipmentLines, supervisorLines } = input;
  if (!cycleId || typeof cycleId !== 'string') {
    throw new Error('cycleId must be a non-empty string');
  }
  if (!Array.isArray(equipmentLines) || !Array.isArray(supervisorLines)) {
    throw new Error('equipmentLines and supervisorLines must be arrays');
  }

  const exceptions: DeductionsSheetException[] = [];
  const seenEquipment = new IdempotencyStore();

  // Per-rider accumulation, in first-appearance order.
  const riders = new Map<string, { equipment: Component[]; supervisor: Component[] }>();
  const blocked = new Set<string>();
  const order: string[] = [];

  const ensureRider = (riderCode: string) => {
    let rider = riders.get(riderCode);
    if (!rider) {
      rider = { equipment: [], supervisor: [] };
      riders.set(riderCode, rider);
      order.push(riderCode);
    }
    return rider;
  };

  for (const line of equipmentLines) {
    const riderCode = typeof line?.riderCode === 'string' ? line.riderCode : '';
    if (!riderCode) {
      exceptions.push({ riderCode: '', reason: 'equipment line is missing riderCode' });
      continue;
    }
    if (line.cycleId !== cycleId) {
      blocked.add(riderCode);
      exceptions.push({
        riderCode,
        reason: `equipment line cycleId ${String(line.cycleId)} does not match sheet cycleId ${cycleId}`,
      });
      continue;
    }
    if (!Number.isInteger(line.installmentIndex) || line.installmentIndex < 0) {
      blocked.add(riderCode);
      exceptions.push({
        riderCode,
        reason: `equipment line installmentIndex ${String(line.installmentIndex)} is not a non-negative integer`,
      });
      continue;
    }
    const problem = amountProblem(line.amountEgp, riderCode, 'equipment');
    if (problem) {
      blocked.add(riderCode);
      exceptions.push({ riderCode, reason: problem });
      continue;
    }
    const key = `deductions-sheet:${cycleId}:${riderCode}:${line.installmentIndex}`;
    const once = seenEquipment.applyOnce(key, () => line);
    if (once.duplicate) {
      exceptions.push({
        riderCode,
        reason: `duplicate equipment line for rider ${riderCode}, cycle ${cycleId}, installment ${line.installmentIndex} (counted once)`,
      });
      continue;
    }
    ensureRider(riderCode).equipment.push({ label: EQUIPMENT_REASON_LABEL, amountEgp: line.amountEgp });
  }

  for (const line of supervisorLines) {
    const riderCode = typeof line?.riderCode === 'string' ? line.riderCode : '';
    if (!riderCode) {
      exceptions.push({ riderCode: '', reason: 'supervisor line is missing riderCode' });
      continue;
    }
    if (typeof line.reason !== 'string' || line.reason.trim() === '') {
      blocked.add(riderCode);
      exceptions.push({ riderCode, reason: 'supervisor line has an empty reason label' });
      continue;
    }
    const problem = amountProblem(line.amountEgp, riderCode, `supervisor (${line.reason})`);
    if (problem) {
      blocked.add(riderCode);
      exceptions.push({ riderCode, reason: problem });
      continue;
    }
    const rider = ensureRider(riderCode);
    if (line.reason === EQUIPMENT_REASON_LABEL) {
      if (rider.equipment.length > 0) {
        blocked.add(riderCode);
        exceptions.push({ riderCode, reason: 'أكثر من قسط معدات لنفس الطيار والدورة — راجع الطلبات' });
        continue;
      }
      rider.equipment.push({ label: line.reason, amountEgp: line.amountEgp });
    } else {
      rider.supervisor.push({ label: line.reason, amountEgp: line.amountEgp });
    }
  }

  const rows: DeductionsSheetRow[] = [];
  const byReason: Record<string, number> = {};
  let grandTotal = 0;

  for (const riderCode of order) {
    if (blocked.has(riderCode)) continue;
    const rider = riders.get(riderCode);
    if (!rider) continue;
    const components = [...rider.equipment, ...rider.supervisor];
    const total = components.reduce((sum, c) => sum + c.amountEgp, 0);
    if (total <= 0) {
      exceptions.push({ riderCode, reason: `rider ${riderCode} has zero total deduction` });
      continue;
    }
    const reason = components.map((c) => `${c.label} ${c.amountEgp}`).join(' + ');
    rows.push([riderCode, total, reason, DEDUCTIONS_SHEET_CONTRACT]);
    grandTotal += total;
    for (const c of components) {
      byReason[c.label] = (byReason[c.label] ?? 0) + c.amountEgp;
    }
  }

  return {
    cycleId,
    header: DEDUCTIONS_SHEET_HEADER,
    rows,
    exceptions,
    totals: { riderCount: rows.length, grandTotal, byReason },
  };
}
