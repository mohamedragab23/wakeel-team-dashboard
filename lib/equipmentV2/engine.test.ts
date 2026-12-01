import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createLiabilityOnApproval,
  recordCashPayment,
  recordTalabatDeduction,
  type Actor,
} from '@/lib/equipmentV2/liability';
import { buildInstallmentSchedule, computeExpectedDeductions, type PayoutCycleRef } from '@/lib/equipmentV2/installments';
import { IdempotencyStore, cashPaymentKey, talabatDeductionKey } from '@/lib/equipmentV2/idempotency';
import { appendAuditEntry, type AuditLog } from '@/lib/equipmentV2/auditLog';
import { reviewDeclaration } from '@/lib/equipmentV2/declarations';

const ADMIN: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

const CYCLES: PayoutCycleRef[] = [
  { cycleId: 'C1', cycleNumber: 1, startDate: '2026-12-01', endDate: '2026-12-07' },
  { cycleId: 'C2', cycleNumber: 2, startDate: '2026-12-08', endDate: '2026-12-14' },
  { cycleId: 'C3', cycleNumber: 3, startDate: '2026-12-15', endDate: '2026-12-21' },
];

/**
 * End-to-end happy path, synthetic: admin approves a 900 EGP delivery,
 * rider is activated Nov 30 (before C1), pays 100 EGP cash, Talabat deducts
 * the first 300 EGP installment, and a matching supervisor declaration is
 * reviewed. A retried cash payment with the same key is a duplicate no-op.
 */
describe('equipment V2 end-to-end', () => {
  it('delivery -> schedule -> cash + Talabat -> declaration, with duplicate blocked', () => {
    let log: AuditLog = [];
    const store = new IdempotencyStore();

    const liability = createLiabilityOnApproval(
      {
        liabilityId: 'L-100',
        riderCode: '652049',
        riderName: 'Rider One',
        bagType: 'motorcycle',
        securityPaidUpfront: false,
      },
      ADMIN,
      APPROVER,
      undefined,
      '2026-11-29T10:00:00.000Z',
    );
    assert.ok(liability);
    assert.equal(liability.originalDebtPiasters, 90000);
    log = appendAuditEntry(log, {
      timestampIso: '2026-11-29T10:00:00.000Z',
      actorUserId: ADMIN.userId,
      actorRole: ADMIN.role,
      action: 'liability_created',
      liabilityId: liability.liabilityId,
      riderCode: liability.riderCode,
      amountPiasters: 90000,
      balanceBeforePiasters: 0,
      balanceAfterPiasters: 90000,
      reason: 'approved delivery',
    });

    const schedule = buildInstallmentSchedule(liability, '2026-11-30', CYCLES);
    assert.ok(schedule);
    assert.deepEqual(
      schedule.installments.map((i) => i.duePiasters),
      [30000, 30000, 30000],
    );

    // Cash payment of 100 EGP, applied once via its idempotency key.
    const cashKey = cashPaymentKey(liability.liabilityId, 'receipt-100');
    const firstCash = store.applyOnce(cashKey, () => recordCashPayment(liability, 10000));
    assert.equal(firstCash.duplicate, false);
    const paid = firstCash.result.liability;
    assert.equal(paid.remainingPiasters, 80000);
    log = appendAuditEntry(log, {
      timestampIso: '2026-11-29T11:00:00.000Z',
      actorUserId: ADMIN.userId,
      actorRole: ADMIN.role,
      action: 'cash_payment',
      liabilityId: liability.liabilityId,
      riderCode: liability.riderCode,
      amountPiasters: 10000,
      balanceBeforePiasters: 90000,
      balanceAfterPiasters: 80000,
      reason: 'cash at office',
      idempotencyKey: cashKey,
    });

    // Retrying the same cash payment: duplicate, no double charge.
    const retryCash = store.applyOnce(cashKey, () => recordCashPayment(liability, 10000));
    assert.equal(retryCash.duplicate, true);
    assert.equal(retryCash.result.liability.remainingPiasters, 80000);
    log = appendAuditEntry(log, {
      timestampIso: '2026-11-29T11:01:00.000Z',
      actorUserId: ADMIN.userId,
      actorRole: ADMIN.role,
      action: 'duplicate_blocked',
      liabilityId: liability.liabilityId,
      riderCode: liability.riderCode,
      amountPiasters: 10000,
      balanceBeforePiasters: 80000,
      balanceAfterPiasters: 80000,
      reason: 'duplicate cash payment key',
      idempotencyKey: cashKey,
    });

    // Talabat deducts the first installment (300 EGP) in cycle C1.
    const dedKey = talabatDeductionKey(liability.liabilityId, 'C1', 'talabat-file-dec-1');
    const ded = store.applyOnce(dedKey, () => recordTalabatDeduction(paid, 30000));
    assert.equal(ded.duplicate, false);
    const afterDed = ded.result.liability;
    assert.equal(afterDed.talabatDeductedPiasters, 30000);
    assert.equal(afterDed.remainingPiasters, 50000);
    assert.equal(afterDed.status, 'open');

    // Expected deductions for C1 across this one rider: 300 EGP.
    const report = computeExpectedDeductions(
      [afterDed],
      new Map([[liability.liabilityId, schedule]]),
      'C1',
    );
    assert.equal(report.totalDuePiasters, 30000);
    assert.equal(report.lines.length, 1);

    // Supervisor declaration matches the ledger exactly.
    const review = reviewDeclaration(
      {
        declarationId: 'D-100',
        riderCode: '652049',
        supervisorId: 'sup-1',
        cycleId: 'C1',
        declaredDebtPiasters: 90000,
        declaredCashPaidPiasters: 10000,
        declaredAlreadyDeductedPiasters: 30000,
        declaredRemainingPiasters: 50000,
        submittedAtIso: '2026-12-08T09:00:00.000Z',
        submittedByUserId: 'sup-1',
        isFinal: true,
      },
      afterDed,
    );
    assert.equal(review.status, 'matched');
    assert.equal(review.requiresFinancialApproval, false);

    // Audit log tells the whole story, in order.
    assert.deepEqual(
      log.map((e) => e.action),
      ['liability_created', 'cash_payment', 'duplicate_blocked'],
    );
    assert.equal(log.length, 3);
  });
});
