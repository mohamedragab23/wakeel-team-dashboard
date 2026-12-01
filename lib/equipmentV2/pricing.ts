/**
 * Equipment V2 — pricing (fresh rebuild, Phase 1).
 *
 * Ground truth from Mohamed (2026-11-29). All money is integer PIASTERS
 * (1 EGP = 100 piasters) — never floats for money.
 *
 *   Bag (pouch) ............ 530 EGP  — same price for motorcycle or bicycle
 *   T-shirt ................ 135 EGP  — rider receives TWO t-shirts, mandatory
 *   Security inquiry ....... 100 EGP
 *
 *   Total 900 EGP = 530 + (2 x 135) + 100
 *   Total 800 EGP = 530 + (2 x 135) — when the rider paid the 100 EGP security
 *   inquiry in CASH at recruitment with the recruitment manager.
 *
 * Free bag replacement happens at TALABAT itself, NOT through El Wakeel:
 * it creates NO liability in this engine (see `isFreeTalabatReplacement`).
 */

export const PIASTERS_PER_EGP = 100;

export const BAG_COST_PIASTERS = 530 * PIASTERS_PER_EGP; // 53000
export const TSHIRT_COST_PIASTERS = 135 * PIASTERS_PER_EGP; // 13500
export const TSHIRTS_PER_RIDER = 2;
export const TSHIRTS_COST_PIASTERS = TSHIRT_COST_PIASTERS * TSHIRTS_PER_RIDER; // 27000
export const SECURITY_INQUIRY_PIASTERS = 100 * PIASTERS_PER_EGP; // 10000

export const FULL_LIABILITY_PIASTERS = BAG_COST_PIASTERS + TSHIRTS_COST_PIASTERS + SECURITY_INQUIRY_PIASTERS; // 90000
export const LIABILITY_AFTER_SECURITY_PAID_PIASTERS =
  FULL_LIABILITY_PIASTERS - SECURITY_INQUIRY_PIASTERS; // 80000

/**
 * SINGLE PRICE AUTHORITY (audit F3).
 *
 * The Admin sheet `أسعار_المعدات` is the one price authority. These constants
 * are FALLBACK DEFAULTS only, used when no Admin snapshot is supplied — the
 * engine must never treat them as a second competing authority. A liability
 * records the snapshot that priced it, so the price is never recomputed
 * from live prices later.
 */
export type PricingSource = 'admin-sheet' | 'defaults';

export type AdminPricingSnapshot = {
  bagPiasters: number;
  tshirtPiasters: number;
  tshirtsCount: number;
  securityInquiryPiasters: number;
  /**
   * Jacket unit price (piasters) — from the Admin sheet's jacket column.
   * ABSENT when unknown (the defaults snapshot has no jacket price:
   * Mohamed never confirmed one). A delivery with jacketCount > 0 and
   * no jacket price here fails closed in priceBreakdown — see P1-8.
   */
  jacketPiasters?: number;
  source: PricingSource;
  /** When the snapshot was captured (ISO), for admin-sheet snapshots. */
  capturedAtIso?: string;
};

/** Fallback defaults = Mohamed's confirmed prices (530 / 135 x2 / 100). */
export const DEFAULT_PRICING_SNAPSHOT: AdminPricingSnapshot = Object.freeze({
  bagPiasters: BAG_COST_PIASTERS,
  tshirtPiasters: TSHIRT_COST_PIASTERS,
  tshirtsCount: TSHIRTS_PER_RIDER,
  securityInquiryPiasters: SECURITY_INQUIRY_PIASTERS,
  source: 'defaults',
});

/** Validate a pricing snapshot; returns it unchanged when valid. */
export function resolvePricingSnapshot(snapshot: AdminPricingSnapshot | undefined): AdminPricingSnapshot {
  const s = snapshot ?? DEFAULT_PRICING_SNAPSHOT;
  for (const [field, value] of [
    ['bagPiasters', s.bagPiasters],
    ['tshirtPiasters', s.tshirtPiasters],
    ['securityInquiryPiasters', s.securityInquiryPiasters],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new EquipmentV2Error(`pricing snapshot ${field} must be a non-negative integer`);
    }
  }
  if (!Number.isInteger(s.tshirtsCount) || s.tshirtsCount < 1) {
    throw new EquipmentV2Error('pricing snapshot tshirtsCount must be an integer >= 1');
  }
  if (s.jacketPiasters !== undefined && (!Number.isInteger(s.jacketPiasters) || s.jacketPiasters < 0)) {
    throw new EquipmentV2Error('pricing snapshot jacketPiasters must be a non-negative integer');
  }
  if (s.source !== 'admin-sheet' && s.source !== 'defaults') {
    throw new EquipmentV2Error('pricing snapshot source must be "admin-sheet" or "defaults"');
  }
  return s;
}

/** Number of payout cycles the liability is split over. */
export const INSTALLMENT_CYCLE_COUNT = 3;

export type BagType = 'motorcycle' | 'bicycle';

export type DeliveryKind = 'new' | 'replacement';

export type PriceBreakdownInput = {
  bagType: BagType;
  /** True when the rider already paid the 100 EGP security inquiry in cash at recruitment. */
  securityPaidUpfront: boolean;
  /**
   * True ONLY when the rider is replacing a bag for free at Talabat itself.
   * A free Talabat replacement creates NO liability at El Wakeel.
   */
  isFreeTalabatReplacement?: boolean;
  deliveryKind?: DeliveryKind;
  /**
   * Delivered quantities (P1-8). Defaults are the fixed package Mohamed
   * confirmed: 1 bag + 2 t-shirts, no jackets. The liability is priced
   * PER ITEM from these counts: bagCount x bag price + tshirtCount x
   * t-shirt price + jacketCount x jacket price + security inquiry
   * (0 when securityPaidUpfront). containerKind ('bag' | 'box') records
   * whether the bag is a pouch or a box — same 530 EGP price either way.
   */
  bagCount?: number;
  containerKind?: 'bag' | 'box';
  tshirtCount?: number;
  jacketCount?: number;
};

export type PriceBreakdown = {
  bagPiasters: number;
  /** Number of bags/pouches (or boxes) priced. */
  bagCount: number;
  /** Whether the bag is a pouch ('bag') or a box ('box') — same price. */
  containerKind: 'bag' | 'box';
  tshirtsPiasters: number;
  tshirtsCount: number;
  /** Jacket cost (0 when jacketCount is 0). */
  jacketPiasters: number;
  jacketCount: number;
  securityInquiryPiasters: number;
  /** Amount the rider still owes after any cash paid upfront (the liability). */
  totalPiasters: number;
  securityPaidUpfront: boolean;
  isFreeTalabatReplacement: boolean;
  bagType: BagType;
  /** The price authority that produced this breakdown (stored on the liability). */
  pricingSnapshot: AdminPricingSnapshot;
};

export class EquipmentV2Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EquipmentV2Error';
  }
}

function isBagType(v: unknown): v is BagType {
  return v === 'motorcycle' || v === 'bicycle';
}

/**
 * Price breakdown for one equipment delivery.
 * `pricing` is the Admin-sheet snapshot when available; the constants are
 * fallback defaults only (see DEFAULT_PRICING_SNAPSHOT).
 * Throws EquipmentV2Error on invalid input. Never returns floats.
 *
 * NOTE on delivery kinds: 'replacement' here means a PAID full-kit re-issue
 * handled by El Wakeel. A FREE bag replacement is done at Talabat itself and
 * must never be modelled as an El Wakeel delivery (see isFreeTalabatReplacement).
 * Per-item replacement pricing (e.g. t-shirt-only 135) is NOT modelled in
 * Phase 1 — that is a pending decision, not something to guess at.
 */
export function priceBreakdown(
  input: PriceBreakdownInput,
  pricing: AdminPricingSnapshot | undefined = undefined,
): PriceBreakdown {
  if (!input || !isBagType(input.bagType)) {
    throw new EquipmentV2Error('bagType must be "motorcycle" or "bicycle"');
  }
  const snapshot = resolvePricingSnapshot(pricing);
  const isFree = input.isFreeTalabatReplacement === true;
  // Quantities (P1-8): defaults are the fixed package (1 bag + 2
  // t-shirts, no jackets). Counts must be whole items, never negative.
  const bagCount = input.bagCount ?? 1;
  const tshirtCount = input.tshirtCount ?? snapshot.tshirtsCount;
  const jacketCount = input.jacketCount ?? 0;
  const containerKind = input.containerKind ?? 'bag';
  for (const [field, value] of [
    ['bagCount', bagCount],
    ['tshirtCount', tshirtCount],
    ['jacketCount', jacketCount],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new EquipmentV2Error(`${field} must be a non-negative integer`);
    }
  }
  if (containerKind !== 'bag' && containerKind !== 'box') {
    throw new EquipmentV2Error('containerKind must be "bag" or "box"');
  }
  if (isFree) {
    // Free bag replacement is done at Talabat itself — zero liability here.
    // Quantities are still recorded (they describe what Talabat replaced),
    // but nothing is priced.
    return {
      bagPiasters: 0,
      bagCount,
      containerKind,
      tshirtsPiasters: 0,
      tshirtsCount: tshirtCount,
      jacketPiasters: 0,
      jacketCount,
      securityInquiryPiasters: 0,
      totalPiasters: 0,
      securityPaidUpfront: false,
      isFreeTalabatReplacement: true,
      bagType: input.bagType,
      pricingSnapshot: snapshot,
    };
  }
  if (bagCount + tshirtCount + jacketCount < 1) {
    throw new EquipmentV2Error('التسليم لازم يشمل صنف واحد على الأقل (شنطة أو تيشيرت أو جاكيت)');
  }
  // Jackets have no Mohamed-confirmed price: the only jacket price is
  // the Admin sheet's jacket column (see parseAdminPricingRows). With no
  // price known, fail closed instead of silently pricing jackets at 0.
  if (jacketCount > 0 && snapshot.jacketPiasters === undefined) {
    throw new EquipmentV2Error(
      'سعر الجاكيت غير محدد في شيت أسعار المعدات — حدّد سعر الجاكيت في شيت الأسعار قبل تسليم جواكت',
    );
  }
  const bagPiasters = snapshot.bagPiasters * bagCount;
  const tshirtsPiasters = snapshot.tshirtPiasters * tshirtCount;
  const jacketPiasters = (snapshot.jacketPiasters ?? 0) * jacketCount;
  const securityPiasters = input.securityPaidUpfront ? 0 : snapshot.securityInquiryPiasters;
  const total = bagPiasters + tshirtsPiasters + jacketPiasters + securityPiasters;
  const isDefaultPackage =
    bagCount === 1 && tshirtCount === snapshot.tshirtsCount && jacketCount === 0;
  if (snapshot.source === 'defaults' && isDefaultPackage &&
    total !== FULL_LIABILITY_PIASTERS && total !== LIABILITY_AFTER_SECURITY_PAID_PIASTERS) {
    // Defensive: with the confirmed default prices the default package
    // can only total 800 or 900 EGP.
    throw new EquipmentV2Error(`unexpected liability total ${total} piasters (expected 80000 or 90000)`);
  }
  if (total <= 0) {
    throw new EquipmentV2Error('liability total must be positive');
  }
  if (total % PIASTERS_PER_EGP !== 0) {
    throw new EquipmentV2Error('liability total must be a whole number of EGP (the Talabat sheet takes whole EGP only)');
  }
  return {
    bagPiasters,
    bagCount,
    containerKind,
    tshirtsPiasters,
    tshirtsCount: tshirtCount,
    jacketPiasters,
    jacketCount,
    securityInquiryPiasters: securityPiasters,
    totalPiasters: total,
    securityPaidUpfront: input.securityPaidUpfront,
    isFreeTalabatReplacement: false,
    bagType: input.bagType,
    pricingSnapshot: snapshot,
  };
}

/**
 * Split an integer-piaster total over N payout cycles so the parts add up
 * EXACTLY (no float drift) AND every part is a whole number of EGP.
 * The Talabat deductions sheet takes whole EGP only, so per Mohamed's
 * decision (2026-11-29) installments are rounded to whole pounds AT THE
 * SOURCE — the engine never holds a fractional-EGP schedule, so what is
 * owed per cycle is exactly what goes on the sheet. The remainder
 * (0..N-1 whole EGP) goes one pound at a time to the EARLIEST
 * installments, so the LAST installment is the smallest — matching the
 * agreed ladders:
 *   90000 -> [30000, 30000, 30000]   (300 / 300 / 300 EGP)
 *   80000 -> [26700, 26700, 26600]   (267 / 267 / 266 EGP)
 */
export function splitInstallments(totalPiasters: number, cycleCount: number = INSTALLMENT_CYCLE_COUNT): number[] {
  if (!Number.isInteger(totalPiasters) || totalPiasters < 0) {
    throw new EquipmentV2Error('totalPiasters must be a non-negative integer');
  }
  if (totalPiasters % PIASTERS_PER_EGP !== 0) {
    throw new EquipmentV2Error('totalPiasters must be a whole number of EGP (the Talabat sheet takes whole EGP only)');
  }
  if (!Number.isInteger(cycleCount) || cycleCount < 1) {
    throw new EquipmentV2Error('cycleCount must be an integer >= 1');
  }
  const totalEgp = totalPiasters / PIASTERS_PER_EGP;
  const baseEgp = Math.floor(totalEgp / cycleCount);
  const remainderEgp = totalEgp - baseEgp * cycleCount;
  const parts: number[] = [];
  for (let i = 0; i < cycleCount; i++) {
    parts.push((baseEgp + (i < remainderEgp ? 1 : 0)) * PIASTERS_PER_EGP);
  }
  return parts;
}

/** Agreed installment ladders, in piasters. */
export function installmentLadder(totalPiasters: number): number[] {
  if (totalPiasters !== FULL_LIABILITY_PIASTERS && totalPiasters !== LIABILITY_AFTER_SECURITY_PAID_PIASTERS) {
    throw new EquipmentV2Error('installment ladder is defined only for 80000 or 90000 piasters');
  }
  return splitInstallments(totalPiasters, INSTALLMENT_CYCLE_COUNT);
}

/** Display helper: integer piasters -> "900.00" EGP string. */
export function formatPiastersAsEgp(piasters: number): string {
  return (piasters / PIASTERS_PER_EGP).toFixed(2);
}
