import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDeliveryRecord,
  deliveryRecordFromRow,
  deliveryRecordToRow,
  deliveryToLiabilityInput,
  normalizeDeliveryRiderCode,
  validateDeliveryInput,
  type DeliveryInput,
} from '@/lib/equipmentV2/deliveryRecording';
import { createLiabilityOnApproval, type Actor } from '@/lib/equipmentV2/liability';

const RECORDER = { userId: 'rm-1', name: 'Recruitment Manager', role: 'recruitment_manager' as const };
const MOHAMED: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

const baseInput = (): DeliveryInput => ({
  riderCode: '652049',
  riderName: 'Test Rider',
  zone: 'Alex',
  supervisorCode: 'WA-007',
  bagType: 'motorcycle',
  deliveryKind: 'new',
  securityPaidUpfront: false,
  cashPaidEgp: 0,
  activationDateIso: '2026-11-29',
  photoDriveFileId: 'drive-file-1',
  photoDriveFileName: 'EQ-652049-del-1.jpg',
});

describe('equipment V2 delivery recording', () => {
  it('builds a pending-approval record — recording opens NO liability', () => {
    const record = buildDeliveryRecord(baseInput(), RECORDER, 'del-1', '2026-11-29T10:00:00.000Z');
    assert.equal(record.status, 'pending_approval');
    assert.equal(record.liabilityId, null);
    assert.equal(record.riderCode, '652049');
    assert.equal(record.cashPaidPiasters, 0);
  });

  it('normalizes rider codes (leading zeros stripped)', () => {
    assert.equal(normalizeDeliveryRiderCode(' 0652049 '), '652049');
    assert.equal(normalizeDeliveryRiderCode('652049'), '652049');
  });

  it('requires a photo proof for paid deliveries', () => {
    const input = baseInput();
    input.photoDriveFileId = null;
    input.photoDriveFileName = null;
    const errors = validateDeliveryInput(input);
    assert.ok(errors.some((e) => e.includes('صورة')));
  });

  it('a free Talabat replacement needs no photo and no liability', () => {
    const input = baseInput();
    input.isFreeTalabatReplacement = true;
    input.photoDriveFileId = null;
    input.photoDriveFileName = null;
    assert.deepEqual(validateDeliveryInput(input), []);
    const record = buildDeliveryRecord(input, RECORDER, 'del-free', '2026-11-29T10:00:00.000Z');
    assert.equal(record.isFreeTalabatReplacement, true);
    // Approval of a free Talabat replacement creates NO liability (engine returns null).
    const liability = createLiabilityOnApproval(
      deliveryToLiabilityInput(record, 'liab-free'),
      MOHAMED,
      APPROVER,
    );
    assert.equal(liability, null);
  });

  it('rejects cash paid above the liability total (900 EGP)', () => {
    const input = baseInput();
    input.cashPaidEgp = 901;
    const errors = validateDeliveryInput(input);
    assert.ok(errors.some((e) => e.includes('أكبر من إجمالي العهدة')));
  });

  it('rejects invalid bag type, bad activation date, and missing zone/supervisor', () => {
    const input = baseInput();
    (input as unknown as { bagType: string }).bagType = 'scooter';
    input.activationDateIso = '29-11-2026';
    input.zone = '  ';
    input.supervisorCode = '';
    const errors = validateDeliveryInput(input);
    assert.ok(errors.length >= 4);
  });

  it('800 EGP total when security was paid upfront (cash 100 at recruitment)', () => {
    const input = baseInput();
    input.securityPaidUpfront = true;
    const record = buildDeliveryRecord(input, RECORDER, 'del-800', '2026-11-29T10:00:00.000Z');
    const liability = createLiabilityOnApproval(
      deliveryToLiabilityInput(record, 'liab-800'),
      MOHAMED,
      APPROVER,
    );
    assert.ok(liability);
    assert.equal(liability.originalDebtPiasters, 80000);
    assert.equal(liability.remainingPiasters, 80000);
  });

  it('approval by anyone but Mohamed is refused (named-approver gate)', () => {
    const record = buildDeliveryRecord(baseInput(), RECORDER, 'del-2', '2026-11-29T10:00:00.000Z');
    const otherAdmin: Actor = { userId: 'admin-2', name: 'Other Admin', role: 'admin' };
    assert.throws(
      () => createLiabilityOnApproval(deliveryToLiabilityInput(record, 'liab-2'), otherAdmin, APPROVER),
      /only Mohamed/,
    );
  });

  it('record survives a sheet row round-trip', () => {
    const record = buildDeliveryRecord(baseInput(), RECORDER, 'del-3', '2026-11-29T10:00:00.000Z');
    const back = deliveryRecordFromRow(deliveryRecordToRow(record));
    assert.deepEqual(back, record);
  });
});
