/**
 * Recruitment V2 — ready-for-pickup list + distribution rules (pure, Phase 3).
 *
 * The pickup list REPLACES Mohamed's «متابعة التعيينات» WhatsApp post
 * (plan §6.10): activated riders who have not received their equipment
 * yet, plus reactivated riders whose equipment was not re-issued yet.
 * Reactivated riders are marked as such — a reactivated rider is NOT a
 * new candidate; he links to the existing rider with the same RiderCode.
 * AND (Mohamed's decision 2026-12-01 00:03): a reactivated rider repeats
 * the lecture — he reaches this list ONLY after lecture attendance is
 * confirmed AND his activation is confirmed against the import tab
 * (lecture+1 rule, same as a new rider).
 *
 * Distribution (plan §4.2 + Mohamed's answer 2026-11-30 22:21): Mohamed
 * decides which supervisor the rider goes to; the recruitment manager
 * picks the supervisor's name from the dashboard and the assignment is
 * created (NO LONGER admin-only — the old assertOpsAssignmentPermission
 * rule was superseded by Mohamed's answer). Admin can distribute too.
 * Validation lives in distribution.ts; this file only holds the
 * awaiting-distribution rule.
 */

import { ACTIVATION_STATUS_VALUE } from './config';
import { canManagerAccessCandidate } from './roles';

export type PickupCandidateInput = {
  candidateId: string;
  fullName: string;
  phone: string;
  governorate: string;
  zone: string;
  activationStatus: string;
  activationDate: string;
  equipmentStatus: string;
  riderCode: string;
};

export type ReactivationPickupInput = {
  reactivationId: string;
  riderCode: string;
  fullName: string;
  phone: string;
  governorate: string;
  zone: string;
  reactivatedAtIso: string;
  equipmentReissued: boolean;
  /** Repeated-lecture state (Mohamed 2026-12-01): 'حاضر' once attended. */
  lectureAttendance: string;
  /** True once activation is confirmed against the import tab (lecture+1). */
  activationConfirmed: boolean;
};

export type PickupRow =
  | {
      kind: 'new';
      candidateId: string;
      riderCode: string;
      fullName: string;
      phone: string;
      governorate: string;
      zone: string;
      activationDate: string;
      equipmentStatus: string;
    }
  | {
      kind: 'reactivation';
      reactivationId: string;
      riderCode: string;
      fullName: string;
      phone: string;
      governorate: string;
      zone: string;
      reactivatedAtIso: string;
    };

/** A candidate is ready for pickup: activated, equipment not yet received. */
export function isReadyForPickup(c: PickupCandidateInput): boolean {
  return (
    String(c.activationStatus ?? '').trim() === ACTIVATION_STATUS_VALUE &&
    String(c.equipmentStatus ?? '').trim() !== 'تم الاستلام'
  );
}

/** A candidate awaits distribution: activated, no supervisor assigned yet. */
export function isAwaitingDistribution(c: {
  activationStatus: string;
  finalAssignedSupervisorCode: string;
}): boolean {
  return (
    String(c.activationStatus ?? '').trim() === ACTIVATION_STATUS_VALUE &&
    !String(c.finalAssignedSupervisorCode ?? '').trim()
  );
}

/**
 * A reactivated rider is ready for pickup ONLY after the repeated lecture
 * was attended AND the activation was confirmed against the import tab
 * (lecture+1 rule) AND the equipment was not re-issued yet
 * (Mohamed's decision 2026-12-01 00:03 — he repeats the lecture).
 */
export function isReactivationReadyForPickup(r: ReactivationPickupInput): boolean {
  return (
    String(r.lectureAttendance ?? '').trim() === 'حاضر' &&
    r.activationConfirmed === true &&
    !r.equipmentReissued
  );
}

/**
 * Build the ready-for-pickup list: new activations awaiting equipment +
 * reactivations whose equipment was not re-issued AND whose repeated
 * lecture was attended AND whose activation is confirmed. Scoped to the
 * manager's governorates when a managerGovernorate is given (a general
 * manager's pipe-separated list matches all his governorates); admin
 * (empty governorate) sees everything.
 */
export function buildPickupList(
  candidates: readonly PickupCandidateInput[],
  reactivations: readonly ReactivationPickupInput[],
  managerGovernorate?: string
): PickupRow[] {
  const inScope = (gov: string): boolean => {
    if (!String(managerGovernorate ?? '').trim()) return true;
    return canManagerAccessCandidate(managerGovernorate, gov);
  };
  const rows: PickupRow[] = [];
  for (const c of candidates) {
    if (!isReadyForPickup(c)) continue;
    if (!inScope(c.governorate)) continue;
    rows.push({
      kind: 'new',
      candidateId: c.candidateId,
      riderCode: c.riderCode,
      fullName: c.fullName,
      phone: c.phone,
      governorate: c.governorate,
      zone: c.zone,
      activationDate: c.activationDate,
      equipmentStatus: c.equipmentStatus,
    });
  }
  for (const r of reactivations) {
    if (!isReactivationReadyForPickup(r)) continue;
    if (!inScope(r.governorate)) continue;
    rows.push({
      kind: 'reactivation',
      reactivationId: r.reactivationId,
      riderCode: r.riderCode,
      fullName: r.fullName,
      phone: r.phone,
      governorate: r.governorate,
      zone: r.zone,
      reactivatedAtIso: r.reactivatedAtIso,
    });
  }
  return rows;
}
