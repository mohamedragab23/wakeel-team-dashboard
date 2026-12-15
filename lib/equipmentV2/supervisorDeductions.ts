/**
 * Equipment V2 — supervisor other-deductions + declaration entry (Phase 3, flow 3).
 *
 * CONFIRMED by Mohamed 2026-11-30: the supervisor enters his own deductions
 * from his own account, for HIS riders only. No admin-collect mode exists.
 *
 * Other deductions (labels used VERBATIM — never normalized, per the
 * confirmed sheet format):
 *   'سوالب سابقة' — previous debt
 *   'سلفة'        — advance
 *   'خصم تشغيل'   — operating deduction
 *
 * HARD RULE (from Mohamed): a declaration NEVER auto-adjusts a debt.
 * reviewDeductionsForCycle only COMPARES the supervisor's effective final
 * declaration against the V2 ledger and reports mismatches as
 * 'mismatch_pending_review'. Changing the ledger needs a separate,
 * explicit financial approval (Mohamed only) — see declarations.ts.
 */

import { EquipmentV2Error } from './pricing';
import {
  addDeclaration,
  effectiveDeclarationForCycle,
  latestFinalDeclarationForRider,
  reviewDeclaration,
  type DeclarationReview,
  type SupervisorDeclaration,
} from './declarations';
import type { EquipmentLiability } from './liability';
import type { SupervisorSheetLine } from './deductionsSheet';

export const SUPERVISOR_DEDUCTION_LABELS = ['سوالب سابقة', 'سلفة', 'خصم تشغيل', 'معدات'] as const;
export type SupervisorDeductionLabel = (typeof SUPERVISOR_DEDUCTION_LABELS)[number];

export function isSupervisorDeductionLabel(v: unknown): v is SupervisorDeductionLabel {
  return (SUPERVISOR_DEDUCTION_LABELS as readonly string[]).includes(String(v ?? ''));
}

export type SupervisorDeductionRecord = {
  deductionId: string;
  riderCode: string;
  supervisorCode: string;
  cycleId: string;
  label: SupervisorDeductionLabel;
  /** Whole EGP, positive integer. */
  amountEgp: number;
  submittedByUserId: string;
  submittedAtIso: string;
  note?: string | null;
};

export type SupervisorDeductionInput = {
  riderCode: string;
  supervisorCode: string;
  cycleId: string;
  label: string;
  amountEgp: number;
  note?: string;
};

/** Validate one supervisor deduction. Returns Arabic errors (empty = valid). */
export function validateSupervisorDeduction(input: SupervisorDeductionInput): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return ['بيانات الخصم غير صالحة'];
  if (!String(input.riderCode ?? '').trim()) errors.push('كود الطيار مطلوب');
  if (!String(input.supervisorCode ?? '').trim()) errors.push('كود المشرف مطلوب');
  if (!String(input.cycleId ?? '').trim()) errors.push('دورة القبض مطلوبة');
  if (!isSupervisorDeductionLabel(input.label)) {
    errors.push('نوع الخصم لازم يكون واحد من: سوالب سابقة / سلفة / خصم تشغيل / معدات');
  }
  if (
    typeof input.amountEgp !== 'number' ||
    Number.isNaN(input.amountEgp) ||
    !Number.isInteger(input.amountEgp) ||
    input.amountEgp <= 0
  ) {
    errors.push('مبلغ الخصم لازم يكون عدد صحيح موجب من الجنيهات');
  }
  return errors;
}

/** Build a deduction record from a validated input. Throws on invalid input. */
export function buildSupervisorDeductionRecord(
  input: SupervisorDeductionInput,
  submittedByUserId: string,
  deductionId: string,
  nowIso: string = new Date().toISOString(),
): SupervisorDeductionRecord {
  const errors = validateSupervisorDeduction(input);
  if (errors.length) throw new EquipmentV2Error(errors.join('؛ '));
  if (!deductionId || typeof deductionId !== 'string') {
    throw new EquipmentV2Error('deductionId is required');
  }
  return {
    deductionId,
    riderCode: String(input.riderCode).trim(),
    supervisorCode: String(input.supervisorCode).trim(),
    cycleId: String(input.cycleId).trim(),
    label: input.label as SupervisorDeductionLabel,
    amountEgp: input.amountEgp,
    submittedByUserId,
    submittedAtIso: nowIso,
    note: String(input.note ?? '').trim() || null,
  };
}

/** Bridge: a stored supervisor deduction -> a line for buildDeductionsSheet. */
export function supervisorDeductionToSheetLine(
  record: SupervisorDeductionRecord,
): SupervisorSheetLine {
  return { riderCode: record.riderCode, amountEgp: record.amountEgp, reason: record.label };
}

export const V2_SUPERVISOR_DEDUCTION_HEADERS = [
  'deductionId',
  'riderCode',
  'supervisorCode',
  'cycleId',
  'label',
  'amountEgp',
  'submittedByUserId',
  'submittedAtIso',
  'note',
] as const;

export function supervisorDeductionToRow(record: SupervisorDeductionRecord): unknown[] {
  return [
    record.deductionId,
    record.riderCode,
    record.supervisorCode,
    record.cycleId,
    record.label,
    record.amountEgp,
    record.submittedByUserId,
    record.submittedAtIso,
    record.note ?? '',
  ];
}

export function supervisorDeductionFromRow(row: unknown[]): SupervisorDeductionRecord | null {
  const cell = (i: number): string => String(row[i] ?? '').trim();
  if (!cell(0) || !cell(1)) return null;
  const label = cell(4);
  if (!isSupervisorDeductionLabel(label)) return null;
  return {
    deductionId: cell(0),
    riderCode: cell(1),
    supervisorCode: cell(2),
    cycleId: cell(3),
    label,
    amountEgp: Number(cell(5)) || 0,
    submittedByUserId: cell(6),
    submittedAtIso: cell(7),
    note: cell(8) || null,
  };
}

/* ------------------------------------------------------------------ */
/* Supervisor declaration entry                                        */
/* ------------------------------------------------------------------ */

export type SupervisorDeclarationInput = {
  riderCode: string;
  supervisorCode: string;
  cycleId: string;
  /** Whole EGP, >= 0. */
  declaredDebtEgp: number;
  declaredCashPaidEgp: number;
  declaredAlreadyDeductedEgp: number;
  declaredRemainingEgp: number;
  isFinal: boolean;
};

function wholeNonNegativeEgp(v: unknown, label: string, errors: string[]): void {
  if (typeof v !== 'number' || Number.isNaN(v) || !Number.isInteger(v) || v < 0) {
    errors.push(`${label} لازم يكون عدد صحيح من الجنيهات (0 أو أكثر)`);
  }
}

/** Validate a supervisor declaration input. Returns Arabic errors (empty = valid). */
export function validateSupervisorDeclaration(input: SupervisorDeclarationInput): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return ['بيانات الإقرار غير صالحة'];
  if (!String(input.riderCode ?? '').trim()) errors.push('كود الطيار مطلوب');
  if (!String(input.supervisorCode ?? '').trim()) errors.push('كود المشرف مطلوب');
  if (!String(input.cycleId ?? '').trim()) errors.push('دورة القبض مطلوبة');
  wholeNonNegativeEgp(input.declaredDebtEgp, 'المديونية المعلنة', errors);
  wholeNonNegativeEgp(input.declaredCashPaidEgp, 'المدفوع نقداً المعلن', errors);
  wholeNonNegativeEgp(input.declaredAlreadyDeductedEgp, 'المخصوم من طلبات المعلن', errors);
  wholeNonNegativeEgp(input.declaredRemainingEgp, 'المتبقي المعلن', errors);
  if (typeof input.isFinal !== 'boolean') errors.push('حدد هل الإقرار نهائي أم مسودة');
  return errors;
}

/**
 * Build a SupervisorDeclaration from the supervisor's form.
 * A new FINAL declaration supersedes the rider's previous final one
 * (carries across cycles until superseded — engine rule). Throws on
 * invalid input. Does NOT touch the ledger.
 */
export function buildSupervisorDeclaration(
  input: SupervisorDeclarationInput,
  registry: readonly SupervisorDeclaration[],
  submittedByUserId: string,
  declarationId: string,
  nowIso: string = new Date().toISOString(),
): { declaration: SupervisorDeclaration; registry: readonly SupervisorDeclaration[] } {
  const errors = validateSupervisorDeclaration(input);
  if (errors.length) throw new EquipmentV2Error(errors.join('؛ '));
  if (!declarationId || typeof declarationId !== 'string') {
    throw new EquipmentV2Error('declarationId is required');
  }
  const prevFinal = latestFinalDeclarationForRider(registry, String(input.riderCode).trim());
  const declaration: SupervisorDeclaration = {
    declarationId,
    riderCode: String(input.riderCode).trim(),
    supervisorId: String(input.supervisorCode).trim(),
    cycleId: String(input.cycleId).trim(),
    declaredDebtPiasters: input.declaredDebtEgp * 100,
    declaredCashPaidPiasters: input.declaredCashPaidEgp * 100,
    declaredAlreadyDeductedPiasters: input.declaredAlreadyDeductedEgp * 100,
    declaredRemainingPiasters: input.declaredRemainingEgp * 100,
    submittedAtIso: nowIso,
    submittedByUserId,
    isFinal: input.isFinal,
    supersedesId: input.isFinal ? (prevFinal?.declarationId ?? null) : null,
  };
  return { declaration, registry: addDeclaration(registry, declaration) };
}

/* ------------------------------------------------------------------ */
/* Review: compare effective declarations vs the ledger (never adjust)  */
/* ------------------------------------------------------------------ */

export type DeductionReviewItem = {
  riderCode: string;
  liabilityId: string | null;
  declarationId: string | null;
  status: 'matched' | 'mismatch_pending_review' | 'no_liability';
  review: DeclarationReview | null;
  reason: string;
};

/**
 * For one cycle: for every rider with an effective final declaration,
 * compare it to the V2 ledger. Mismatches are reported as
 * 'mismatch_pending_review' — they are NEVER applied to the ledger here.
 * Riders with a declaration but no V2 liability are reported as
 * 'no_liability' (an exception for the review list, not an auto-create).
 */
export function reviewDeductionsForCycle(input: {
  declarations: readonly SupervisorDeclaration[];
  liabilities: readonly EquipmentLiability[];
  cycleId: string;
  cycleOrder?: readonly string[];
}): DeductionReviewItem[] {
  const { declarations, liabilities, cycleId, cycleOrder = [] } = input;
  const byRider = new Map<string, EquipmentLiability>();
  for (const l of liabilities) byRider.set(l.riderCode, l);
  const riderCodes = [...new Set(declarations.filter((d) => d.isFinal).map((d) => d.riderCode))];
  const items: DeductionReviewItem[] = [];
  for (const riderCode of riderCodes.sort()) {
    const declaration = effectiveDeclarationForCycle(declarations, riderCode, cycleId, cycleOrder);
    if (!declaration) continue;
    const liability = byRider.get(riderCode);
    if (!liability) {
      items.push({
        riderCode,
        liabilityId: null,
        declarationId: declaration.declarationId,
        status: 'no_liability',
        review: null,
        reason: 'supervisor submitted a final declaration but the rider has no V2 liability — review whether a liability should be created (human decision, never automatic)',
      });
      continue;
    }
    const review = reviewDeclaration(declaration, liability);
    items.push({
      riderCode,
      liabilityId: liability.liabilityId,
      declarationId: declaration.declarationId,
      status: review.status,
      review,
      reason:
        review.status === 'matched'
          ? 'declaration matches the ledger'
          : 'declaration disagrees with the ledger — parked for financial review, ledger NOT changed',
    });
  }
  return items;
}
