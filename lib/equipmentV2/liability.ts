/**
 * Equipment V2 — liability ledger (fresh rebuild, Phase 1).
 *
 * A liability is the permanent record of what a rider owes for equipment.
 * It is IMMUTABLE in the functional sense: every operation returns a NEW
 * record; nothing mutates an existing one in place. Money is integer
 * piasters (see pricing.ts).
 *
 * Approval gate: ONLY the admin/COO role (Mohamed) can approve a delivery
 * or close a payout cycle. Supervisors and the recruitment manager cannot.
 * The gate lives here so no other module can create a liability or settle
 * money without it.
 */

import {
  EquipmentV2Error,
  priceBreakdown,
  type AdminPricingSnapshot,
  type BagType,
  type PriceBreakdownInput,
} from './pricing';

export type ActorRole = 'admin' | 'supervisor' | 'recruitment_manager';

export type Actor = {
  userId: string;
  name: string;
  role: ActorRole;
};

/**
 * NAMED-APPROVER GATE (audit F5).
 *
 * "ONLY Mohamed" means a NAMED approver, not "any admin". The old code let
 * any admin with the equipment permission approve deliveries and close
 * cycles — and an admin with NO permissions field at all got full access.
 * This gate fails CLOSED:
 *  - the approver must have role 'admin' AND userId === config.mohamedUserId
 *  - if no named approver is configured (empty/missing userId), NOTHING passes
 * There is intentionally no fallback to "any admin".
 */
export type ApproverConfig = {
  /** The userId of Mohamed (COO) — the only person who may approve/close. */
  mohamedUserId: string;
};

export function requireNamedApprover(actor: Actor, action: string, config: ApproverConfig | undefined): void {
  if (!config || !config.mohamedUserId) {
    throw new EquipmentV2Error(
      `no named approver is configured — refusing to ${action} (fail-closed)`,
    );
  }
  if (actor.role !== 'admin' || actor.userId !== config.mohamedUserId) {
    throw new EquipmentV2Error(
      `only Mohamed (COO, user ${config.mohamedUserId}) can ${action} (attempted by role "${actor.role}", user ${actor.userId})`,
    );
  }
}

export type LiabilityStatus = 'open' | 'settled';

export type EquipmentLiability = {
  liabilityId: string;
  riderCode: string;
  riderName: string;
  bagType: BagType;
  /** 'new' delivery or a paid replacement handled by El Wakeel. */
  deliveryKind: 'new' | 'replacement';
  /** Original debt at creation (90000 or 80000 piasters; 0 is impossible here). */
  originalDebtPiasters: number;
  cashPaidPiasters: number;
  talabatDeductedPiasters: number;
  remainingPiasters: number;
  status: LiabilityStatus;
  /** Who approved the delivery (Mohamed only — see the named-approver gate). */
  approvedByUserId: string;
  /** The price snapshot that priced this liability — never recomputed. */
  priceSnapshot: AdminPricingSnapshot;
  createdAtIso: string;
  updatedAtIso: string;
};

export type CreateLiabilityInput = PriceBreakdownInput & {
  liabilityId: string;
  riderCode: string;
  riderName: string;
  deliveryKind?: 'new' | 'replacement';
  /** Cash the rider paid at delivery time (piasters, usually 0). */
  cashPaidAtDeliveryPiasters?: number;
};

/**
 * Create a liability when MOHAMED approves an equipment delivery.
 *
 * Returns `null` when the delivery is a FREE bag replacement at Talabat
 * itself — that creates NO liability at El Wakeel (per Mohamed 2026-11-29).
 *
 * Throws when the approver is not the named approver (Mohamed), when no
 * named approver is configured (fail-closed), when required fields are
 * missing, or when cash paid at delivery exceeds the total.
 */
export function createLiabilityOnApproval(
  input: CreateLiabilityInput,
  approver: Actor,
  approverConfig: ApproverConfig,
  pricing: AdminPricingSnapshot | undefined = undefined,
  nowIso: string = new Date().toISOString(),
): EquipmentLiability | null {
  requireNamedApprover(approver, 'approve an equipment delivery', approverConfig);
  if (!input || !input.liabilityId || !input.riderCode) {
    throw new EquipmentV2Error('liabilityId and riderCode are required');
  }
  const breakdown = priceBreakdown(input, pricing);
  if (breakdown.isFreeTalabatReplacement) {
    return null;
  }
  const cashAtDelivery = input.cashPaidAtDeliveryPiasters ?? 0;
  if (!Number.isInteger(cashAtDelivery) || cashAtDelivery < 0) {
    throw new EquipmentV2Error('cashPaidAtDeliveryPiasters must be a non-negative integer');
  }
  if (cashAtDelivery > breakdown.totalPiasters) {
    throw new EquipmentV2Error('cash paid at delivery cannot exceed the total liability');
  }
  const remaining = breakdown.totalPiasters - cashAtDelivery;
  return {
    liabilityId: input.liabilityId,
    riderCode: input.riderCode,
    riderName: input.riderName ?? '',
    bagType: breakdown.bagType,
    deliveryKind: input.deliveryKind ?? 'new',
    originalDebtPiasters: breakdown.totalPiasters,
    cashPaidPiasters: cashAtDelivery,
    talabatDeductedPiasters: 0,
    remainingPiasters: remaining,
    status: remaining === 0 ? 'settled' : 'open',
    approvedByUserId: approver.userId,
    priceSnapshot: breakdown.pricingSnapshot,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

/** True remaining: original - cash paid - Talabat deducted, never below 0. */
export function computeRemaining(liability: EquipmentLiability): number {
  const remaining =
    liability.originalDebtPiasters - liability.cashPaidPiasters - liability.talabatDeductedPiasters;
  return Math.max(0, remaining);
}

export function isSettled(liability: EquipmentLiability): boolean {
  return computeRemaining(liability) === 0;
}

export type MoneyMovement = {
  liability: EquipmentLiability;
  /** Amount applied by this operation (piasters). */
  appliedPiasters: number;
  balanceBeforePiasters: number;
  balanceAfterPiasters: number;
};

function applyMovement(
  liability: EquipmentLiability,
  amountPiasters: number,
  field: 'cashPaidPiasters' | 'talabatDeductedPiasters',
  nowIso: string,
): MoneyMovement {
  if (!Number.isInteger(amountPiasters) || amountPiasters <= 0) {
    throw new EquipmentV2Error('payment/deduction amount must be a positive integer (piasters)');
  }
  const before = computeRemaining(liability);
  if (amountPiasters > before) {
    throw new EquipmentV2Error(
      `amount ${amountPiasters} exceeds remaining ${before} piasters for liability ${liability.liabilityId}`,
    );
  }
  const next: EquipmentLiability = {
    ...liability,
    [field]: liability[field] + amountPiasters,
    remainingPiasters: before - amountPiasters,
    status: before - amountPiasters === 0 ? 'settled' : 'open',
    updatedAtIso: nowIso,
  };
  return { liability: next, appliedPiasters: amountPiasters, balanceBeforePiasters: before, balanceAfterPiasters: before - amountPiasters };
}

/** Record a cash payment against the liability. Rejects overpayment. */
export function recordCashPayment(
  liability: EquipmentLiability,
  amountPiasters: number,
  nowIso: string = new Date().toISOString(),
): MoneyMovement {
  return applyMovement(liability, amountPiasters, 'cashPaidPiasters', nowIso);
}

/** Record an amount Talabat deducted (e.g. from a payout) against the liability. */
export function recordTalabatDeduction(
  liability: EquipmentLiability,
  amountPiasters: number,
  nowIso: string = new Date().toISOString(),
): MoneyMovement {
  return applyMovement(liability, amountPiasters, 'talabatDeductedPiasters', nowIso);
}
