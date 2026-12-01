/**
 * Equipment V2 — delivery recording (Phase 3, flow 1).
 *
 * The recruitment manager records a delivery. Recording NEVER opens a
 * liability — the liability opens only when Mohamed approves the delivery
 * (see createLiabilityOnApproval + the named-approver gate in liability.ts).
 *
 * A delivery record is the paper trail of "who received what, when, with
 * what photo proof". Money is integer piasters; the form works in whole EGP
 * and this module converts (EGP x 100).
 *
 * Delivery kinds (from Mohamed 2026-11-29):
 * - 'new': a new rider's full kit (bag + 2 t-shirts + security inquiry).
 * - 'replacement': a PAID full-kit re-issue handled by El Wakeel.
 * - A FREE bag replacement happens at Talabat itself, not El Wakeel:
 *   it is recorded with isFreeTalabatReplacement=true and creates NO
 *   liability when approved (the engine returns null for it).
 */

import {
  EquipmentV2Error,
  priceBreakdown,
  type BagType,
  type DeliveryKind,
} from './pricing';
import type { ActorRole } from './liability';
import type { CreateLiabilityInput } from './liability';

export type DeliveryStatus =
  | 'pending_approval'
  | 'approved'
  | 'approved_no_liability'
  | 'rejected';

export type DeliveryRecord = {
  deliveryId: string;
  riderCode: string;
  riderName: string;
  zone: string;
  supervisorCode: string;
  bagType: BagType;
  deliveryKind: DeliveryKind;
  /** True when the rider already paid the 100 EGP security inquiry in cash at recruitment. */
  securityPaidUpfront: boolean;
  /** True ONLY for a free bag replacement at Talabat itself (no El Wakeel liability). */
  isFreeTalabatReplacement: boolean;
  /** Cash the rider paid at delivery time, in piasters. */
  cashPaidPiasters: number;
  /** Rider activation date (YYYY-MM-DD) — deductions start from the next cycle after it. */
  activationDateIso: string;
  /** Drive file id of the photo proof (folder: فولدر صور التسليمات والمعدات). */
  photoDriveFileId: string | null;
  photoDriveFileName: string | null;
  recordedByUserId: string;
  recordedByName: string;
  recordedByRole: ActorRole;
  status: DeliveryStatus;
  /** Liability opened on approval (null until approved / never for free Talabat replacements). */
  liabilityId: string | null;
  createdAtIso: string;
  updatedAtIso: string;
  decidedByUserId?: string | null;
  decidedAtIso?: string | null;
  decisionReason?: string | null;
};

export type DeliveryInput = {
  riderCode: string;
  riderName?: string;
  zone: string;
  supervisorCode: string;
  bagType: BagType;
  deliveryKind?: DeliveryKind;
  securityPaidUpfront: boolean;
  isFreeTalabatReplacement?: boolean;
  /** Whole EGP, >= 0. */
  cashPaidEgp: number;
  activationDateIso: string;
  photoDriveFileId?: string | null;
  photoDriveFileName?: string | null;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Rider codes are stored without leading zeros (matches the repo's rider-code normalization). */
export function normalizeDeliveryRiderCode(code: unknown): string {
  const raw = String(code ?? '').replace(/\uFEFF/g, '').trim();
  if (!raw) return '';
  return /^\d+$/.test(raw) ? raw.replace(/^0+/, '') || '0' : raw;
}

function isValidIsoDate(v: string): boolean {
  return ISO_DATE_RE.test(v) && !Number.isNaN(new Date(`${v}T00:00:00.000Z`).getTime());
}

/**
 * Validate a delivery input. Returns a list of Arabic error messages
 * (empty = valid). Photo proof is required for paid deliveries; a free
 * Talabat replacement needs no El Wakeel photo proof.
 */
export function validateDeliveryInput(input: DeliveryInput): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return ['بيانات التسليم غير صالحة'];
  if (!normalizeDeliveryRiderCode(input.riderCode)) errors.push('كود الطيار مطلوب');
  if (!String(input.zone ?? '').trim()) errors.push('الزون مطلوب');
  if (!String(input.supervisorCode ?? '').trim()) errors.push('كود المشرف مطلوب');
  if (input.bagType !== 'motorcycle' && input.bagType !== 'bicycle') {
    errors.push('نوع الشنطة لازم يكون موتوسيكل أو عجلة');
  }
  if (input.deliveryKind !== undefined && input.deliveryKind !== 'new' && input.deliveryKind !== 'replacement') {
    errors.push('نوع التسليم لازم يكون جديد أو تبديل');
  }
  if (typeof input.securityPaidUpfront !== 'boolean') {
    errors.push('حدد هل دفع الطيار الـ 100 جنيه استعلام أمني كاش عند التعيين');
  }
  if (
    typeof input.cashPaidEgp !== 'number' ||
    Number.isNaN(input.cashPaidEgp) ||
    !Number.isInteger(input.cashPaidEgp) ||
    input.cashPaidEgp < 0
  ) {
    errors.push('المبلغ المدفوع كاش لازم يكون عدد صحيح من الجنيهات (0 أو أكثر)');
  }
  if (!isValidIsoDate(String(input.activationDateIso ?? ''))) {
    errors.push('تاريخ التفعيل لازم يكون بصيغة YYYY-MM-DD');
  }
  const isFree = input.isFreeTalabatReplacement === true;
  if (!isFree && !String(input.photoDriveFileId ?? '').trim()) {
    errors.push('صورة إثبات التسليم مطلوبة');
  }
  // Cash paid can never exceed the liability total — check it at recording
  // time, not only at approval, so a bad form is rejected immediately.
  if (
    input.bagType === 'motorcycle' || input.bagType === 'bicycle'
  ) {
    try {
      const breakdown = priceBreakdown({
        bagType: input.bagType,
        securityPaidUpfront: input.securityPaidUpfront === true,
        isFreeTalabatReplacement: isFree,
        deliveryKind: input.deliveryKind ?? 'new',
      });
      if (!isFree && Number.isInteger(input.cashPaidEgp) && input.cashPaidEgp * 100 > breakdown.totalPiasters) {
        errors.push(
          `المبلغ المدفوع كاش (${input.cashPaidEgp} جنيه) أكبر من إجمالي العهدة (${breakdown.totalPiasters / 100} جنيه)`,
        );
      }
    } catch (e) {
      if (e instanceof EquipmentV2Error) errors.push(e.message);
    }
  }
  return errors;
}

/**
 * Build a delivery record from a validated input. Throws EquipmentV2Error
 * (with the Arabic messages joined) when the input is invalid. The record
 * starts as 'pending_approval' — it creates NO liability.
 */
export function buildDeliveryRecord(
  input: DeliveryInput,
  recorder: { userId: string; name: string; role: ActorRole },
  deliveryId: string,
  nowIso: string = new Date().toISOString(),
): DeliveryRecord {
  const errors = validateDeliveryInput(input);
  if (errors.length) {
    throw new EquipmentV2Error(errors.join('؛ '));
  }
  if (!deliveryId || typeof deliveryId !== 'string') {
    throw new EquipmentV2Error('deliveryId is required');
  }
  return {
    deliveryId,
    riderCode: normalizeDeliveryRiderCode(input.riderCode),
    riderName: String(input.riderName ?? '').trim(),
    zone: String(input.zone).trim(),
    supervisorCode: String(input.supervisorCode).trim(),
    bagType: input.bagType,
    deliveryKind: input.deliveryKind ?? 'new',
    securityPaidUpfront: input.securityPaidUpfront,
    isFreeTalabatReplacement: input.isFreeTalabatReplacement === true,
    cashPaidPiasters: input.cashPaidEgp * 100,
    activationDateIso: input.activationDateIso,
    photoDriveFileId: String(input.photoDriveFileId ?? '').trim() || null,
    photoDriveFileName: String(input.photoDriveFileName ?? '').trim() || null,
    recordedByUserId: recorder.userId,
    recordedByName: recorder.name,
    recordedByRole: recorder.role,
    status: 'pending_approval',
    liabilityId: null,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

/** Bridge: an approved delivery record -> the engine's liability input. */
export function deliveryToLiabilityInput(
  record: DeliveryRecord,
  liabilityId: string,
): CreateLiabilityInput {
  return {
    liabilityId,
    riderCode: record.riderCode,
    riderName: record.riderName,
    deliveryKind: record.deliveryKind,
    bagType: record.bagType,
    securityPaidUpfront: record.securityPaidUpfront,
    isFreeTalabatReplacement: record.isFreeTalabatReplacement,
    cashPaidAtDeliveryPiasters: record.cashPaidPiasters,
  };
}

/** Sheet columns for the V2 deliveries tab (explicit order, versioned). */
export const V2_DELIVERY_HEADERS = [
  'deliveryId',
  'riderCode',
  'riderName',
  'zone',
  'supervisorCode',
  'bagType',
  'deliveryKind',
  'securityPaidUpfront',
  'isFreeTalabatReplacement',
  'cashPaidPiasters',
  'activationDateIso',
  'photoDriveFileId',
  'photoDriveFileName',
  'recordedByUserId',
  'recordedByName',
  'recordedByRole',
  'status',
  'liabilityId',
  'createdAtIso',
  'updatedAtIso',
  'decidedByUserId',
  'decidedAtIso',
  'decisionReason',
] as const;

export function deliveryRecordToRow(record: DeliveryRecord): unknown[] {
  return [
    record.deliveryId,
    record.riderCode,
    record.riderName,
    record.zone,
    record.supervisorCode,
    record.bagType,
    record.deliveryKind,
    record.securityPaidUpfront ? '1' : '0',
    record.isFreeTalabatReplacement ? '1' : '0',
    record.cashPaidPiasters,
    record.activationDateIso,
    record.photoDriveFileId ?? '',
    record.photoDriveFileName ?? '',
    record.recordedByUserId,
    record.recordedByName,
    record.recordedByRole,
    record.status,
    record.liabilityId ?? '',
    record.createdAtIso,
    record.updatedAtIso,
    record.decidedByUserId ?? '',
    record.decidedAtIso ?? '',
    record.decisionReason ?? '',
  ];
}

export function deliveryRecordFromRow(row: unknown[]): DeliveryRecord | null {
  const cell = (i: number): string => String(row[i] ?? '').trim();
  if (!cell(0) || !cell(1)) return null;
  const status = cell(16) as DeliveryStatus;
  const validStatus: DeliveryStatus[] =
    ['pending_approval', 'approved', 'approved_no_liability', 'rejected'];
  const record: DeliveryRecord = {
    deliveryId: cell(0),
    riderCode: cell(1),
    riderName: cell(2),
    zone: cell(3),
    supervisorCode: cell(4),
    bagType: cell(5) === 'bicycle' ? 'bicycle' : 'motorcycle',
    deliveryKind: cell(6) === 'replacement' ? 'replacement' : 'new',
    securityPaidUpfront: cell(7) === '1',
    isFreeTalabatReplacement: cell(8) === '1',
    cashPaidPiasters: Number(cell(9)) || 0,
    activationDateIso: cell(10),
    photoDriveFileId: cell(11) || null,
    photoDriveFileName: cell(12) || null,
    recordedByUserId: cell(13),
    recordedByName: cell(14),
    recordedByRole: (cell(15) as ActorRole) || 'recruitment_manager',
    status: validStatus.includes(status) ? status : 'pending_approval',
    liabilityId: cell(17) || null,
    createdAtIso: cell(18),
    updatedAtIso: cell(19),
  };
  if (cell(20)) record.decidedByUserId = cell(20);
  if (cell(21)) record.decidedAtIso = cell(21);
  if (cell(22)) record.decisionReason = cell(22);
  return record;
}
