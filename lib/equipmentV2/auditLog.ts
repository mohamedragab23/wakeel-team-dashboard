/**
 * Equipment V2 — append-only audit log (fresh rebuild, Phase 1).
 *
 * Every money operation writes one entry: who did it, what changed, amounts
 * before/after, when, and why. The log is append-only by construction:
 * `appendAuditEntry` returns a NEW array; there is no function that edits or
 * deletes an entry. Entries are frozen so a caller cannot mutate history.
 */

export type AuditAction =
  | 'liability_created'
  | 'delivery_recorded'
  | 'delivery_approved'
  | 'delivery_rejected'
  | 'cash_payment'
  | 'talabat_deduction'
  | 'duplicate_blocked'
  | 'cycle_closed'
  | 'supervisor_deduction_recorded'
  | 'declaration_submitted'
  | 'declaration_reviewed'
  | 'declaration_adjustment_approved'
  | 'declaration_adjustment_applied'
  | 'dry_run_generated';

export type AuditEntry = {
  entryId: string;
  timestampIso: string;
  actorUserId: string;
  actorRole: string;
  action: AuditAction;
  liabilityId: string;
  riderCode: string;
  /** Amount moved by this operation (piasters), when applicable. */
  amountPiasters: number | null;
  balanceBeforePiasters: number;
  balanceAfterPiasters: number;
  reason: string;
  /** Idempotency key of the operation, when applicable. */
  idempotencyKey?: string;
};

export type AuditLog = readonly AuditEntry[];

export type NewAuditEntry = Omit<AuditEntry, 'entryId'> & { entryId?: string };

let entryCounter = 0;

/** Append one entry. Returns a NEW log; the input log is untouched. */
export function appendAuditEntry(log: AuditLog, entry: NewAuditEntry): AuditLog {
  entryCounter += 1;
  const full: AuditEntry = Object.freeze({
    ...entry,
    entryId: entry.entryId ?? `audit-${Date.now().toString(36)}-${entryCounter}`,
  });
  return [...log, full];
}

export function auditForLiability(log: AuditLog, liabilityId: string): AuditEntry[] {
  return log.filter((e) => e.liabilityId === liabilityId);
}

export function auditForRider(log: AuditLog, riderCode: string): AuditEntry[] {
  return log.filter((e) => e.riderCode === riderCode);
}

/** Sum of all cash payments recorded in the log for one liability. */
export function totalCashPaidFromLog(log: AuditLog, liabilityId: string): number {
  return auditForLiability(log, liabilityId)
    .filter((e) => e.action === 'cash_payment')
    .reduce((sum, e) => sum + (e.amountPiasters ?? 0), 0);
}

/** Sum of all Talabat deductions recorded in the log for one liability. */
export function totalTalabatDeductedFromLog(log: AuditLog, liabilityId: string): number {
  return auditForLiability(log, liabilityId)
    .filter((e) => e.action === 'talabat_deduction')
    .reduce((sum, e) => sum + (e.amountPiasters ?? 0), 0);
}
