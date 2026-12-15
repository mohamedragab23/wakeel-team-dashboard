import { egpToPiasters } from './amounts';

/** Review bounds for a combined Talabat deduction. Nothing is posted or applied. */
export function equipmentAllocationBounds(input: {
  actualTotalEgp: number;
  equipmentRequestedEgp: number;
  otherRequestedEgp: number;
}): { minimumEgp: number; maximumEgp: number; requiresReview: true } {
  const { actualTotalEgp: actual, equipmentRequestedEgp: equipment, otherRequestedEgp: other } = input;
  const actualP = egpToPiasters(actual), equipmentP = egpToPiasters(equipment), otherP = egpToPiasters(other);
  if (!Number.isSafeInteger(equipmentP + otherP) || actualP > equipmentP + otherP) {
    throw new Error('Actual total exceeds the confirmed submitted components');
  }
  return { minimumEgp: Math.max(0, actualP - otherP) / 100, maximumEgp: Math.min(actualP, equipmentP) / 100, requiresReview: true };
}

/** Approval records are separate from the financial ledger and never mutate it. */
export type ReviewedEquipmentAllocation = {
  evidenceId: string;
  liabilityId: string;
  riderCode: string;
  cycleId: string;
  actualPiasters: number;
  actualDate: string;
  reportReference: string;
  approvedBy: string;
  approvedAt: string;
};

export function approveEquipmentAllocation(input: {
  evidenceId: string;
  liabilityId: string;
  riderCode: string;
  cycleId: string;
  actualTotalEgp: number;
  equipmentRequestedEgp: number;
  otherRequestedEgp: number;
  equipmentAllocatedEgp: number;
  actualDate: string;
  reportReference: string;
  approvedBy: string;
  requiredApprover: string;
  approvedAt: string;
  confirmed: boolean;
  confirmedCompleteComponents: boolean;
}): ReviewedEquipmentAllocation {
  const bounds = equipmentAllocationBounds(input);
  if (!input.confirmed || !input.confirmedCompleteComponents || !input.approvedBy || input.approvedBy !== input.requiredApprover) throw new Error('Named administrator and complete components confirmation required');
  if (!input.evidenceId.trim() || !input.liabilityId.trim() || !input.riderCode.trim() || !input.cycleId.trim() || !input.reportReference.trim()) throw new Error('Evidence identity and report reference required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.actualDate) || Number.isNaN(Date.parse(input.approvedAt))) throw new Error('Valid dates required');
  const allocatedPiasters = egpToPiasters(input.equipmentAllocatedEgp);
  if (allocatedPiasters < egpToPiasters(bounds.minimumEgp) || allocatedPiasters > egpToPiasters(bounds.maximumEgp)) throw new Error('Allocation is outside the possible bounds');
  return Object.freeze({ evidenceId:input.evidenceId, liabilityId:input.liabilityId, riderCode:input.riderCode, cycleId:input.cycleId, actualPiasters:allocatedPiasters, actualDate:input.actualDate, reportReference:input.reportReference, approvedBy:input.approvedBy, approvedAt:input.approvedAt });
}

/** Read-only payment view, deduplicated by cycle and evidence. */
export function reviewedLiabilitySummary(input: {
  liabilityId: string;
  riderCode: string;
  originalPiasters: number;
  cashPaidPiasters: number;
  allocations: readonly ReviewedEquipmentAllocation[];
}): { originalPiasters: number; cashPaidPiasters: number; talabatPaidPiasters: number; remainingPiasters: number; settled: boolean } {
  const {liabilityId, riderCode, originalPiasters, cashPaidPiasters} = input;
  if (!liabilityId || !riderCode || !Number.isSafeInteger(originalPiasters) || !Number.isSafeInteger(cashPaidPiasters) || cashPaidPiasters < 0 || originalPiasters < cashPaidPiasters) throw new Error('Invalid liability');
  const selected = input.allocations.filter((item) => item.liabilityId === liabilityId);
  const ids = new Set<string>();
  const cycles = new Set<string>();
  let paid = 0;
  for (const item of selected) {
    if (item.riderCode !== riderCode || !item.evidenceId || !item.cycleId || ids.has(item.evidenceId) || cycles.has(item.cycleId) || !Number.isSafeInteger(item.actualPiasters) || item.actualPiasters < 0) throw new Error('Conflicting allocation evidence requires review');
    ids.add(item.evidenceId);
    cycles.add(item.cycleId);
    paid += item.actualPiasters;
  }
  if (!Number.isSafeInteger(paid) || paid + cashPaidPiasters > originalPiasters) throw new Error('Confirmed payments exceed liability');
  const remainingPiasters = originalPiasters - cashPaidPiasters - paid;
  return {originalPiasters, cashPaidPiasters, talabatPaidPiasters:paid, remainingPiasters, settled:remainingPiasters === 0};
}
