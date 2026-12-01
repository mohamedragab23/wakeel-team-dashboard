import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendAuditEntry,
  auditForLiability,
  auditForRider,
  totalCashPaidFromLog,
  totalTalabatDeductedFromLog,
  type AuditLog,
} from '@/lib/equipmentV2/auditLog';

const EMPTY: AuditLog = [];

describe('equipment V2 audit log', () => {
  it('appends entries and returns a new log, leaving the old one untouched', () => {
    const log1 = appendAuditEntry(EMPTY, {
      timestampIso: '2026-11-29T10:00:00.000Z',
      actorUserId: 'mohamed-coo',
      actorRole: 'admin',
      action: 'liability_created',
      liabilityId: 'L-1',
      riderCode: '652049',
      amountPiasters: 90000,
      balanceBeforePiasters: 0,
      balanceAfterPiasters: 90000,
      reason: 'approved delivery',
    });
    assert.equal(EMPTY.length, 0);
    assert.equal(log1.length, 1);
    const log2 = appendAuditEntry(log1, {
      timestampIso: '2026-11-29T11:00:00.000Z',
      actorUserId: 'mohamed-coo',
      actorRole: 'admin',
      action: 'cash_payment',
      liabilityId: 'L-1',
      riderCode: '652049',
      amountPiasters: 10000,
      balanceBeforePiasters: 90000,
      balanceAfterPiasters: 80000,
      reason: 'cash at office',
    });
    assert.equal(log1.length, 1);
    assert.equal(log2.length, 2);
  });

  it('entries are frozen (history cannot be edited in place)', () => {
    const log = appendAuditEntry(EMPTY, {
      timestampIso: '2026-11-29T10:00:00.000Z',
      actorUserId: 'mohamed-coo',
      actorRole: 'admin',
      action: 'liability_created',
      liabilityId: 'L-1',
      riderCode: '652049',
      amountPiasters: 90000,
      balanceBeforePiasters: 0,
      balanceAfterPiasters: 90000,
      reason: 'approved delivery',
    });
    assert.ok(Object.isFrozen(log[0]));
  });

  it('filters by liability and by rider', () => {
    let log = EMPTY;
    for (const [liabilityId, riderCode, action] of [
      ['L-1', '652049', 'cash_payment'],
      ['L-1', '652049', 'talabat_deduction'],
      ['L-2', '652050', 'cash_payment'],
    ] as const) {
      log = appendAuditEntry(log, {
        timestampIso: '2026-11-29T10:00:00.000Z',
        actorUserId: 'mohamed-coo',
        actorRole: 'admin',
        action,
        liabilityId,
        riderCode,
        amountPiasters: 10000,
        balanceBeforePiasters: 90000,
        balanceAfterPiasters: 80000,
        reason: 'test',
      });
    }
    assert.equal(auditForLiability(log, 'L-1').length, 2);
    assert.equal(auditForRider(log, '652050').length, 1);
    assert.equal(totalCashPaidFromLog(log, 'L-1'), 10000);
    assert.equal(totalTalabatDeductedFromLog(log, 'L-1'), 10000);
  });
});
