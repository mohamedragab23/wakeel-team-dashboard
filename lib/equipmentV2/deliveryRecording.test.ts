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

describe('equipment V2 delivery recording — quantities (P1-8)', () => {
  const JACKET_PRICING = {
    bagPiasters: 53000,
    tshirtPiasters: 13500,
    tshirtsCount: 2,
    securityInquiryPiasters: 10000,
    jacketPiasters: 40000,
    source: 'admin-sheet' as const,
  };

  it('defaults to the fixed package (1 bag + 2 t-shirts) and round-trips the quantities', () => {
    const record = buildDeliveryRecord(baseInput(), RECORDER, 'del-q1', '2026-11-29T10:00:00.000Z');
    assert.equal(record.bagCount, 1);
    assert.equal(record.containerKind, 'bag');
    assert.equal(record.tshirtCount, 2);
    assert.equal(record.jacketCount, 0);
    const back = deliveryRecordFromRow(deliveryRecordToRow(record));
    assert.deepEqual(back, record);
  });

  it('records a box + extra t-shirts and prices the liability from the quantities', () => {
    const input = baseInput();
    input.bagCount = 2;
    input.containerKind = 'box';
    input.tshirtCount = 3;
    const record = buildDeliveryRecord(input, RECORDER, 'del-q2', '2026-11-29T10:00:00.000Z');
    assert.equal(record.bagCount, 2);
    assert.equal(record.containerKind, 'box');
    assert.equal(record.tshirtCount, 3);
    const liability = createLiabilityOnApproval(
      deliveryToLiabilityInput(record, 'liab-q2'),
      MOHAMED,
      APPROVER,
    );
    assert.ok(liability);
    // 2x530 + 3x135 + 100 security = 1565 EGP.
    assert.equal(liability.originalDebtPiasters, 156500);
    const back = deliveryRecordFromRow(deliveryRecordToRow(record));
    assert.deepEqual(back, record);
  });

  it('records jackets and prices them from the Admin jacket price', () => {
    const input = baseInput();
    input.jacketCount = 1;
    const record = buildDeliveryRecord(input, RECORDER, 'del-q3', '2026-11-29T10:00:00.000Z', JACKET_PRICING);
    assert.equal(record.jacketCount, 1);
    const liability = createLiabilityOnApproval(
      deliveryToLiabilityInput(record, 'liab-q3'),
      MOHAMED,
      APPROVER,
      JACKET_PRICING,
    );
    assert.ok(liability);
    // 900 + 400 jacket = 1300 EGP.
    assert.equal(liability.originalDebtPiasters, 130000);
  });

  it('rejects a jacket delivery when no jacket price is known (defaults snapshot)', () => {
    const input = baseInput();
    input.jacketCount = 1;
    assert.throws(() => buildDeliveryRecord(input, RECORDER, 'del-q4'), /سعر الجاكيت/);
  });

  it('rejects negative counts, a bad container kind, and an empty delivery', () => {
    const negative = baseInput();
    negative.bagCount = -1;
    assert.ok(validateDeliveryInput(negative).some((e) => e.includes('عدد الشنط')));
    const badBox = baseInput();
    (badBox as unknown as { containerKind: string }).containerKind = 'crate';
    assert.ok(validateDeliveryInput(badBox).some((e) => e.includes('شنطة أو بوكس')));
    const empty = baseInput();
    empty.bagCount = 0;
    empty.tshirtCount = 0;
    assert.ok(validateDeliveryInput(empty).some((e) => e.includes('صنف واحد على الأقل')));
  });

  it('caps cash paid at the quantity-priced total (2 bags = 1430 EGP, not 900)', () => {
    const input = baseInput();
    input.bagCount = 2;
    input.cashPaidEgp = 1431;
    assert.ok(validateDeliveryInput(input).some((e) => e.includes('أكبر من إجمالي العهدة')));
    input.cashPaidEgp = 1430;
    assert.deepEqual(validateDeliveryInput(input), []);
  });

  it('a free Talabat replacement is bag-only (t-shirts/jackets forced to 0)', () => {
    const input = baseInput();
    input.isFreeTalabatReplacement = true;
    input.photoDriveFileId = null;
    input.photoDriveFileName = null;
    const record = buildDeliveryRecord(input, RECORDER, 'del-q5', '2026-11-29T10:00:00.000Z');
    assert.equal(record.bagCount, 1);
    assert.equal(record.tshirtCount, 0);
    assert.equal(record.jacketCount, 0);
    const back = deliveryRecordFromRow(deliveryRecordToRow(record));
    assert.deepEqual(back, record);
  });

  it('old rows without quantity columns read as the fixed-package defaults', () => {
    const record = buildDeliveryRecord(baseInput(), RECORDER, 'del-q6', '2026-11-29T10:00:00.000Z');
    const oldRow = deliveryRecordToRow(record).slice(0, 23);
    const back = deliveryRecordFromRow(oldRow);
    assert.ok(back);
    assert.equal(back?.bagCount, 1);
    assert.equal(back?.containerKind, 'bag');
    assert.equal(back?.tshirtCount, 2);
    assert.equal(back?.jacketCount, 0);
  });
});
