import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLiabilityView, legacyRowToEntry } from '@/lib/equipmentV2/liabilityView';
import type { StoredLiability } from '@/lib/equipmentV2/sheetsStoreV2';
import { createLiabilityOnApproval, type Actor } from '@/lib/equipmentV2/liability';

const MOHAMED: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

function legacyRow(overrides: Record<number, unknown>): unknown[] {
  // عهدة_المعدات columns (0-based): 0 id, 1 riderCode, 2 riderName, 6 issueDate,
  // 7 activationDate, 8 bagType, 14 originalMilli, 15 outstandingMilli,
  // 16 deductedMilli, 18 status, 26 settlementMilli.
  const row: unknown[] = new Array(32).fill('');
  row[0] = 'eq-old-1';
  row[1] = '652049';
  row[2] = 'Old Rider';
  row[6] = '2026-08-01';
  row[7] = '2026-08-02';
  row[8] = 'motorcycle';
  row[14] = 900000;
  row[15] = 600000;
  row[16] = 300000;
  row[18] = 'مفتوحة';
  row[26] = 0;
  for (const [k, v] of Object.entries(overrides)) row[Number(k)] = v;
  return row;
}

describe('equipment V2 liability view', () => {
  it('converts legacy milliemes to EGP and never invents cash paid', () => {
    const entry = legacyRowToEntry(legacyRow({}));
    assert.ok(entry);
    assert.equal(entry?.source, 'legacy');
    assert.equal(entry?.originalEgp, 900);
    assert.equal(entry?.talabatDeductedEgp, 300);
    assert.equal(entry?.remainingEgp, 600);
    assert.equal(entry?.cashPaidEgp, null);
  });

  it('includes terminated riders (no status filtering)', () => {
    const entry = legacyRowToEntry(legacyRow({ 18: 'مُقال' }));
    assert.ok(entry);
    assert.equal(entry?.status, 'مُقال');
  });

  it('merges V2 + legacy rows and totals them, with the audit log for the rider', () => {
    const liability = createLiabilityOnApproval(
      {
        liabilityId: 'liab-v2-1',
        riderCode: '652049',
        riderName: 'New Rider',
        bagType: 'motorcycle',
        securityPaidUpfront: false,
        deliveryKind: 'new',
        cashPaidAtDeliveryPiasters: 0,
      },
      MOHAMED,
      APPROVER,
    );
    assert.ok(liability);
    const stored: StoredLiability = {
      ...liability,
      deliveryId: 'del-1',
      activationDateIso: '2026-11-29',
    };
    const view = buildLiabilityView({
      riderCode: '652049',
      v2Liabilities: [stored],
      legacyRows: [['header'], legacyRow({}), legacyRow({ 1: '999999' })],
      auditLog: [
        {
          entryId: 'a1',
          timestampIso: '2026-11-29T10:00:00.000Z',
          actorUserId: 'mohamed-coo',
          actorRole: 'admin',
          action: 'liability_created',
          liabilityId: 'liab-v2-1',
          riderCode: '652049',
          amountPiasters: 90000,
          balanceBeforePiasters: 0,
          balanceAfterPiasters: 90000,
          reason: 'approved',
        },
        {
          entryId: 'a2',
          timestampIso: '2026-11-29T10:00:00.000Z',
          actorUserId: 'mohamed-coo',
          actorRole: 'admin',
          action: 'liability_created',
          liabilityId: 'liab-other',
          riderCode: '111111',
          amountPiasters: 90000,
          balanceBeforePiasters: 0,
          balanceAfterPiasters: 90000,
          reason: 'other rider',
        },
      ],
      v2Configured: true,
    });
    assert.equal(view.entries.length, 2);
    assert.equal(view.legacyRowsFound, 1);
    assert.equal(view.totals.originalEgp, 1800);
    assert.equal(view.totals.remainingEgp, 1500);
    assert.equal(view.auditEntries.length, 1);
    assert.equal(view.auditEntries[0].entryId, 'a1');
    assert.equal(view.v2Configured, true);
  });

  it('returns an empty view (not an error) for an unknown rider code', () => {
    const view = buildLiabilityView({
      riderCode: '000000',
      v2Liabilities: [],
      legacyRows: [['header']],
      auditLog: [],
      v2Configured: false,
    });
    assert.equal(view.entries.length, 0);
    assert.equal(view.totals.remainingEgp, 0);
    assert.equal(view.v2Configured, false);
  });
});
