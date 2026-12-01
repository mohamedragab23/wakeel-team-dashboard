import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  InMemoryEquipmentV2Store,
  auditEntryFromRow,
  auditEntryToRow,
  declarationFromRow,
  declarationToRow,
  parseAdminPricingRows,
  parsePayoutCycleRows,
  isRiderDistributed,
  findRosterRider,
  parseRosterRows,
  ridersForSupervisor,
  storedLiabilityFromRow,
  storedLiabilityToRow,
} from '@/lib/equipmentV2/sheetsStoreV2';
import { buildDeliveryRecord, type DeliveryRecord } from '@/lib/equipmentV2/deliveryRecording';
import { createLiabilityOnApproval, type Actor } from '@/lib/equipmentV2/liability';
import { deliveryToLiabilityInput } from '@/lib/equipmentV2/deliveryRecording';
import { buildSupervisorDeductionRecord } from '@/lib/equipmentV2/supervisorDeductions';
import { appendAuditEntry } from '@/lib/equipmentV2/auditLog';

const MOHAMED: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

describe('equipment V2 sheets store (in-memory)', () => {
  it('stores deliveries and liabilities and refuses duplicates', async () => {
    const store = new InMemoryEquipmentV2Store();
    const record: DeliveryRecord = buildDeliveryRecord(
      {
        riderCode: '652049',
        riderName: 'Test Rider',
        zone: 'Alex',
        supervisorCode: 'WA-007',
        bagType: 'motorcycle',
        deliveryKind: 'new',
        securityPaidUpfront: false,
        cashPaidEgp: 0,
        activationDateIso: '2026-11-29',
        photoDriveFileId: 'f1',
        photoDriveFileName: 'EQ-652049-del-1.jpg',
      },
      { userId: 'rm-1', name: 'RM', role: 'recruitment_manager' },
      'del-1',
      '2026-11-29T10:00:00.000Z',
    );
    await store.appendDelivery(record);
    await assert.rejects(() => store.appendDelivery(record), /already exists/);
    const liability = createLiabilityOnApproval(
      deliveryToLiabilityInput(record, 'liab-1'),
      MOHAMED,
      APPROVER,
    );
    assert.ok(liability);
    await store.appendLiability({ ...liability, deliveryId: 'del-1', activationDateIso: '2026-11-29' });
    await assert.rejects(
      () => store.appendLiability({ ...liability, deliveryId: 'del-1', activationDateIso: '2026-11-29' }),
      /already exists/,
    );
    assert.equal((await store.listDeliveries()).length, 1);
    assert.equal((await store.listLiabilities()).length, 1);
    // Status update round-trips.
    await store.updateDelivery({ ...record, status: 'approved', liabilityId: 'liab-1' });
    assert.equal((await store.listDeliveries())[0].status, 'approved');
  });

  it('supervisor deductions are scoped by cycle on read', async () => {
    const store = new InMemoryEquipmentV2Store();
    const d1 = buildSupervisorDeductionRecord(
      { riderCode: '652049', supervisorCode: 'WA-007', cycleId: 'C1', label: 'سلفة', amountEgp: 200 },
      'WA-007',
      'ded-1',
    );
    const d2 = buildSupervisorDeductionRecord(
      { riderCode: '652049', supervisorCode: 'WA-007', cycleId: 'C2', label: 'سوالب سابقة', amountEgp: 100 },
      'WA-007',
      'ded-2',
    );
    await store.appendSupervisorDeduction(d1);
    await store.appendSupervisorDeduction(d2);
    assert.equal((await store.listSupervisorDeductions('C1')).length, 1);
    assert.equal((await store.listSupervisorDeductions()).length, 2);
  });

  it('liability / declaration / audit rows round-trip through sheet format', () => {
    const record: DeliveryRecord = buildDeliveryRecord(
      {
        riderCode: '652049',
        riderName: 'Test Rider',
        zone: 'Alex',
        supervisorCode: 'WA-007',
        bagType: 'bicycle',
        deliveryKind: 'new',
        securityPaidUpfront: true,
        cashPaidEgp: 100,
        activationDateIso: '2026-11-29',
        photoDriveFileId: 'f1',
        photoDriveFileName: 'EQ-652049-del-1.jpg',
      },
      { userId: 'rm-1', name: 'RM', role: 'recruitment_manager' },
      'del-9',
      '2026-11-29T10:00:00.000Z',
    );
    const liability = createLiabilityOnApproval(
      deliveryToLiabilityInput(record, 'liab-9'),
      MOHAMED,
      APPROVER,
    );
    assert.ok(liability);
    const stored = { ...liability, deliveryId: 'del-9', activationDateIso: '2026-11-29' };
    assert.deepEqual(storedLiabilityFromRow(storedLiabilityToRow(stored)), stored);

    const declaration = {
      declarationId: 'dec-1',
      riderCode: '652049',
      supervisorId: 'WA-007',
      cycleId: 'C1',
      declaredDebtPiasters: 80000,
      declaredCashPaidPiasters: 10000,
      declaredAlreadyDeductedPiasters: 0,
      declaredRemainingPiasters: 70000,
      submittedAtIso: '2026-11-29T11:00:00.000Z',
      submittedByUserId: 'WA-007',
      isFinal: true,
      supersedesId: null,
    };
    assert.deepEqual(declarationFromRow(declarationToRow(declaration)), declaration);

    const log = appendAuditEntry([], {
      timestampIso: '2026-11-29T11:00:00.000Z',
      actorUserId: 'mohamed-coo',
      actorRole: 'admin',
      action: 'liability_created',
      liabilityId: 'liab-9',
      riderCode: '652049',
      amountPiasters: 80000,
      balanceBeforePiasters: 0,
      balanceAfterPiasters: 80000,
      reason: 'approved delivery del-9',
    });
    assert.deepEqual(auditEntryFromRow(auditEntryToRow(log[0])), log[0]);
  });

  it('parses the Admin pricing tab row (one bag price for both types)', () => {
    const rows = [
      ['motorcycleBox', 'bicycleBox', 'tshirt', 'jacket', 'helmet', 'securityCheck'],
      [530, 530, 135, 0, 0, 100],
    ];
    const parsed = parseAdminPricingRows(rows);
    assert.ok(parsed && parsed.ok);
    if (parsed && parsed.ok) {
      assert.equal(parsed.snapshot.bagPiasters, 53000);
      assert.equal(parsed.snapshot.tshirtPiasters, 13500);
      assert.equal(parsed.snapshot.securityInquiryPiasters, 10000);
      assert.equal(parsed.snapshot.source, 'admin-sheet');
    }
    // Different motorcycle/bicycle bag prices: fail closed, do not guess.
    const conflict = parseAdminPricingRows([
      ['motorcycleBox', 'bicycleBox', 'tshirt', 'jacket', 'helmet', 'securityCheck'],
      [530, 550, 135, 0, 0, 100],
    ]);
    assert.ok(conflict && !conflict.ok);
    // Missing tab: null (caller falls back to engine defaults).
    assert.equal(parseAdminPricingRows([]), null);
  });

  it('parses the roster and scopes riders to their supervisor', () => {
    const rows = [
      ['code', 'name', 'region', 'supervisor'],
      ['652049', 'Rider One', 'Alex', 'WA-007'],
      ['652050', 'Rider Two', 'Alex', 'WA-008'],
      ['652051', 'Rider Three', 'Cairo', 'WA-007'],
    ];
    const roster = parseRosterRows(rows);
    assert.equal(roster.length, 3);
    const mine = ridersForSupervisor(roster, 'wa-007');
    assert.deepEqual(mine.map((r) => r.code), ['652049', '652051']);
  });

  it('parses payout-cycle rows chronologically', () => {
    const rows = [
      ['cycleId', 'year', 'month', 'cycleNumber', 'startDate', 'endDate'],
      ['C2', '2026', '12', '2', '2026-12-08', '2026-12-14'],
      ['C1', '2026', '12', '1', '2026-12-01', '2026-12-07'],
    ];
    const cycles = parsePayoutCycleRows(rows);
    assert.deepEqual(cycles.map((c) => c.cycleId), ['C1', 'C2']);
  });
});

describe('equipment V2 roster — distribution gate (P1-9) + jacket price (P1-8)', () => {
  const roster = parseRosterRows([
    ['code', 'name', 'region', 'supervisor'],
    ['652049', 'Rider One', 'Alex', 'WA-007'],
    ['652050', 'Rider Two', 'Alex', ''],
    ['652051', 'Rider Three', 'Cairo', 'WA-007'],
  ]);

  it('a rider with a supervisor in المناديب is distributed', () => {
    assert.equal(isRiderDistributed(roster, '652049'), true);
    assert.equal(isRiderDistributed(roster, '652051'), true);
  });

  it('a rider with no المناديب row, or a row with no supervisor, is NOT distributed', () => {
    assert.equal(isRiderDistributed(roster, '999999'), false);
    assert.equal(isRiderDistributed(roster, '652050'), false);
    assert.equal(isRiderDistributed(roster, ''), false);
  });

  it('matches rider codes ignoring leading zeros', () => {
    assert.equal(isRiderDistributed(roster, '0652049'), true);
    assert.equal(findRosterRider(roster, '0652049')?.code, '652049');
    assert.equal(findRosterRider(roster, '999999'), null);
  });

  it('parses the Admin jacket price from the jacket column; absent when the cell is empty', () => {
    const withJacket = parseAdminPricingRows([
      ['motorcycleBox', 'bicycleBox', 'tshirt', 'jacket', 'helmet', 'securityCheck'],
      [530, 530, 135, 400, 0, 100],
    ]);
    assert.ok(withJacket && withJacket.ok);
    if (withJacket && withJacket.ok) assert.equal(withJacket.snapshot.jacketPiasters, 40000);
    const noJacket = parseAdminPricingRows([
      ['motorcycleBox', 'bicycleBox', 'tshirt', 'jacket', 'helmet', 'securityCheck'],
      [530, 530, 135, '', 0, 100],
    ]);
    assert.ok(noJacket && noJacket.ok);
    if (noJacket && noJacket.ok) assert.equal(noJacket.snapshot.jacketPiasters, undefined);
  });
});
