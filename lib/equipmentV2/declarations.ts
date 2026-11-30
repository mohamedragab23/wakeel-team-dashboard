/**
 * Equipment V2 — supervisor declarations (fresh rebuild, Phase 1).
 *
 * A supervisor reviews his riders and declares the truth as he sees it:
 * debt / cash paid / already deducted / remaining. The engine COMPARES the
 * declaration against the ledger and produces a diff report.
 *
 * HARD RULE (from Mohamed): a declaration NEVER auto-adjusts a debt.
 * A mismatch produces a PENDING-APPROVAL record only. Changing the ledger
 * requires a separate, explicit financial approval (admin/COO only) AND a
 * separate explicit apply step — both audited.
 */

import { EquipmentV2Error } from './pricing';
import { requireNamedApprover, type Actor, type ApproverConfig, type EquipmentLiability } from './liability';

export type SupervisorDeclaration = {
  declarationId: string;
  riderCode: string;
  supervisorId: string;
  cycleId: string;
  declaredDebtPiasters: number;
  declaredCashPaidPiasters: number;
  declaredAlreadyDeductedPiasters: number;
  declaredRemainingPiasters: number;
  submittedAtIso: string;
  submittedByUserId: string;
  /**
   * Only FINAL declarations are authoritative. Draft/interim declarations are
   * kept for the record but never used as the basis for a deduction decision.
   */
  isFinal: boolean;
  /** declarationId of the final declaration this one supersedes, if any. */
  supersedesId?: string | null;
};

/**
 * DECLARATION CARRY-ACROSS-CYCLES (audit F2b).
 *
 * The old code keyed declarations per cycle and DROPPED them next cycle —
 * one of the four stacked exclusions behind the 76,720-vs-1,800 bug. In V2
 * the latest FINAL declaration for a rider stays in force across cycles
 * until a newer final declaration supersedes it. The registry is an
 * append-only list; nothing is ever deleted.
 */
export type DeclarationRegistry = readonly SupervisorDeclaration[];

/** Append a declaration. Returns a NEW registry; the input is untouched. */
export function addDeclaration(
  registry: DeclarationRegistry,
  declaration: SupervisorDeclaration,
): DeclarationRegistry {
  if (!declaration || !declaration.declarationId || !declaration.riderCode) {
    throw new EquipmentV2Error('declarationId and riderCode are required');
  }
  if (registry.some((d) => d.declarationId === declaration.declarationId)) {
    throw new EquipmentV2Error(`declaration ${declaration.declarationId} already exists`);
  }
  return [...registry, declaration];
}

/** Latest FINAL declaration for a rider, regardless of cycle (carries across cycles). */
export function latestFinalDeclarationForRider(
  registry: DeclarationRegistry,
  riderCode: string,
): SupervisorDeclaration | null {
  const finals = registry
    .filter((d) => d.riderCode === riderCode && d.isFinal)
    .sort((a, b) =>
      a.submittedAtIso < b.submittedAtIso ? -1
      : a.submittedAtIso > b.submittedAtIso ? 1
      : a.declarationId < b.declarationId ? -1 : 1,
    );
  return finals.length ? finals[finals.length - 1] : null;
}

/**
 * The declaration in force for a rider in a given cycle: the latest FINAL
 * declaration from that cycle or any EARLIER cycle (in `cycleOrder`,
 * chronological). A final declaration from a LATER cycle never applies
 * retroactively. When `cycleOrder` is empty/unknown, falls back to the
 * latest final declaration overall.
 */
export function effectiveDeclarationForCycle(
  registry: DeclarationRegistry,
  riderCode: string,
  cycleId: string,
  cycleOrder: readonly string[] = [],
): SupervisorDeclaration | null {
  const finals = registry.filter((d) => d.riderCode === riderCode && d.isFinal);
  if (!finals.length) return null;
  const pos = cycleOrder.indexOf(cycleId);
  const eligible =
    pos < 0
      ? finals
      : finals.filter((d) => {
          const dPos = cycleOrder.indexOf(d.cycleId);
          return dPos >= 0 && dPos <= pos;
        });
  if (!eligible.length) return null;
  eligible.sort((a, b) =>
    a.submittedAtIso < b.submittedAtIso ? -1
    : a.submittedAtIso > b.submittedAtIso ? 1
    : a.declarationId < b.declarationId ? -1 : 1,
  );
  return eligible[eligible.length - 1];
}

export type FieldDiff = {
  field: 'debt' | 'cashPaid' | 'alreadyDeducted' | 'remaining';
  ledgerPiasters: number;
  declaredPiasters: number;
  diffPiasters: number; // declared - ledger
  matches: boolean;
};

export type DeclarationDiff = {
  declarationId: string;
  riderCode: string;
  liabilityId: string;
  cycleId: string;
  fields: FieldDiff[];
  hasMismatch: boolean;
  /** Largest absolute per-field difference (piasters). */
  maxAbsDiffPiasters: number;
};

/**
 * Compare a declaration to the ledger. PURE — reads both inputs, mutates
 * neither, and returns only a diff report.
 */
export function compareDeclaration(
  declaration: SupervisorDeclaration,
  liability: EquipmentLiability,
): DeclarationDiff {
  if (declaration.riderCode !== liability.riderCode) {
    throw new EquipmentV2Error(
      `declaration rider ${declaration.riderCode} does not match liability rider ${liability.riderCode}`,
    );
  }
  const fields: FieldDiff[] = [
    diffField('debt', liability.originalDebtPiasters, declaration.declaredDebtPiasters),
    diffField('cashPaid', liability.cashPaidPiasters, declaration.declaredCashPaidPiasters),
    diffField('alreadyDeducted', liability.talabatDeductedPiasters, declaration.declaredAlreadyDeductedPiasters),
    diffField('remaining', liability.remainingPiasters, declaration.declaredRemainingPiasters),
  ];
  const hasMismatch = fields.some((f) => !f.matches);
  return {
    declarationId: declaration.declarationId,
    riderCode: declaration.riderCode,
    liabilityId: liability.liabilityId,
    cycleId: declaration.cycleId,
    fields,
    hasMismatch,
    maxAbsDiffPiasters: Math.max(...fields.map((f) => Math.abs(f.diffPiasters))),
  };
}

function diffField(field: FieldDiff['field'], ledger: number, declared: number): FieldDiff {
  return { field, ledgerPiasters: ledger, declaredPiasters: declared, diffPiasters: declared - ledger, matches: declared === ledger };
}

export type DeclarationReviewStatus = 'matched' | 'mismatch_pending_review';

export type DeclarationReview = {
  diff: DeclarationDiff;
  status: DeclarationReviewStatus;
  /** True whenever any field mismatches — a human must review it. */
  requiresFinancialApproval: boolean;
  /**
   * The adjustment the declaration IMPLIES, if any. This is a PROPOSAL only:
   * it is never applied to the ledger by this function.
   */
  proposedAdjustment: {
    setCashPaidPiasters: number;
    setTalabatDeductedPiasters: number;
    setRemainingPiasters: number;
  } | null;
};

/**
 * Review a declaration against the ledger. NEVER mutates the ledger.
 * Matched declarations need no approval; mismatched ones are parked as
 * pending financial review with a (non-applied) proposed adjustment.
 */
export function reviewDeclaration(
  declaration: SupervisorDeclaration,
  liability: EquipmentLiability,
): DeclarationReview {
  const diff = compareDeclaration(declaration, liability);
  if (!diff.hasMismatch) {
    return { diff, status: 'matched', requiresFinancialApproval: false, proposedAdjustment: null };
  }
  return {
    diff,
    status: 'mismatch_pending_review',
    requiresFinancialApproval: true,
    proposedAdjustment: {
      setCashPaidPiasters: declaration.declaredCashPaidPiasters,
      setTalabatDeductedPiasters: declaration.declaredAlreadyDeductedPiasters,
      setRemainingPiasters: declaration.declaredRemainingPiasters,
    },
  };
}

export type DeclarationAdjustmentApproval = {
  approvalId: string;
  declarationId: string;
  liabilityId: string;
  riderCode: string;
  approvedByUserId: string;
  approvedAtIso: string;
  /** The exact values the financial reviewer approved. */
  approvedCashPaidPiasters: number;
  approvedTalabatDeductedPiasters: number;
  approvedRemainingPiasters: number;
  /** True only while the approval has not yet been applied. */
  pending: boolean;
};

/**
 * Financial approval of a declaration's proposed adjustment.
 * MOHAMED ONLY (named-approver gate). Returns an approval record — it does
 * NOT touch the ledger. Throws when the review has no mismatch to approve.
 */
export function approveDeclarationAdjustment(
  review: DeclarationReview,
  approver: Actor,
  approvalId: string,
  approverConfig: ApproverConfig,
  nowIso: string = new Date().toISOString(),
): DeclarationAdjustmentApproval {
  requireNamedApprover(approver, 'approve a declaration adjustment', approverConfig);
  if (!review.requiresFinancialApproval || !review.proposedAdjustment) {
    throw new EquipmentV2Error('this declaration has no mismatch to approve');
  }
  return {
    approvalId,
    declarationId: review.diff.declarationId,
    liabilityId: review.diff.liabilityId,
    riderCode: review.diff.riderCode,
    approvedByUserId: approver.userId,
    approvedAtIso: nowIso,
    approvedCashPaidPiasters: review.proposedAdjustment.setCashPaidPiasters,
    approvedTalabatDeductedPiasters: review.proposedAdjustment.setTalabatDeductedPiasters,
    approvedRemainingPiasters: review.proposedAdjustment.setRemainingPiasters,
    pending: true,
  };
}

/**
 * Apply an ALREADY-APPROVED adjustment to the ledger. This is the ONLY
 * function that changes a liability from a declaration, and it requires the
 * approval record. The caller must audit the change separately.
 * Returns the updated liability and the consumed (no-longer-pending) approval.
 */
export function applyApprovedDeclarationAdjustment(
  liability: EquipmentLiability,
  approval: DeclarationAdjustmentApproval,
  nowIso: string = new Date().toISOString(),
): { liability: EquipmentLiability; approval: DeclarationAdjustmentApproval } {
  if (!approval.pending) {
    throw new EquipmentV2Error(`approval ${approval.approvalId} was already applied`);
  }
  if (approval.liabilityId !== liability.liabilityId) {
    throw new EquipmentV2Error('approval does not belong to this liability');
  }
  if (approval.approvedRemainingPiasters < 0) {
    throw new EquipmentV2Error('approved remaining cannot be negative');
  }
  const next: EquipmentLiability = {
    ...liability,
    cashPaidPiasters: approval.approvedCashPaidPiasters,
    talabatDeductedPiasters: approval.approvedTalabatDeductedPiasters,
    remainingPiasters: approval.approvedRemainingPiasters,
    status: approval.approvedRemainingPiasters === 0 ? 'settled' : 'open',
    updatedAtIso: nowIso,
  };
  return { liability: next, approval: { ...approval, pending: false } };
}
