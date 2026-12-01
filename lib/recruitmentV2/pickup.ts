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
 *
 * P1-9 (order enforcement): a NEW rider reaches the pickup list ONLY
 * after distribution (finalAssignedSupervisorCode non-empty) — the
 * delivery API enforces the same rule against the المناديب roster, so
 * an undistributed rider can neither appear here nor receive equipment.
 * REACTIVATIONS are deliberately NOT gated here: Mohamed's decision
 * 2026-12-01 00:47 distributes a reactivated rider only AFTER pickup
 * (equipment re-issued), and he already has a المناديب row from his
 * first employment, so the delivery-API roster gate still passes for him.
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
  /**
   * Final assigned supervisor code (col 36 of مرشحين_التعيين).
   * P1-9: a NEW rider is ready for pickup ONLY after distribution —
   * an undistributed rider must not reach the pickup list, because no
   * equipment delivery may be recorded for him (see isReadyForPickup).
   */
  finalAssignedSupervisorCode: string;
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
  /**
   * Supervisor the reactivated rider was distributed to (Mohamed
   * 2026-12-01 00:47: AFTER pickup) — '' until distributed; P2-15 the
   * pickup row carries it so the delivery form can prefill it.
   */
  distributedSupervisorCode?: string;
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
      /**
       * Final assigned supervisor code (col 36) — P2-15: the pickup page
       * links to the equipment delivery form, which prefills the
       * supervisor from this value instead of free text.
       */
      supervisorCode: string;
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
      /**
       * Supervisor the reactivated rider was distributed to AFTER pickup
       * (distributedSupervisorCode) — '' when not distributed yet; the
       * delivery form leaves the supervisor editable in that case.
       */
      supervisorCode: string;
    };

/** True when a supervisor code is assigned (non-empty after trim). */
export function hasSupervisorAssigned(supervisorCode: string | null | undefined): boolean {
  return String(supervisorCode ?? '').trim() !== '';
}

/**
 * A candidate is ready for pickup: activated, DISTRIBUTED (a supervisor
 * assigned — P1-9: equipment may only be delivered to a distributed
 * rider), equipment not yet received.
 */
export function isReadyForPickup(c: PickupCandidateInput): boolean {
  return (
    String(c.activationStatus ?? '').trim() === ACTIVATION_STATUS_VALUE &&
    hasSupervisorAssigned(c.finalAssignedSupervisorCode) &&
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
      supervisorCode: String(c.finalAssignedSupervisorCode ?? '').trim(),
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
      supervisorCode: String(r.distributedSupervisorCode ?? '').trim(),
    });
  }
  return rows;
}
