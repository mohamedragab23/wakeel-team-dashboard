/**
 * Recruitment V2 — delivery prefill mapping (P2-15).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDeliveryFormLink,
  findPickupRowByRiderCode,
  mapPickupRowToDeliveryPrefill,
  normalizeRiderCodeForLookup,
  parseDeliveryPrefillParams,
  type PrefillSourceRow,
} from './deliveryPrefill';

const newRow = (over: Partial<PrefillSourceRow> = {}): PrefillSourceRow => ({
  kind: 'new',
  riderCode: '652049',
  fullName: 'احمد محمد',
  zone: 'Alexandria',
  supervisorCode: 'SUP-1',
  activationDate: '2026-11-29',
  ...over,
});

const reactivationRow = (over: Partial<PrefillSourceRow> = {}): PrefillSourceRow => ({
  kind: 'reactivation',
  riderCode: '4875934',
  fullName: 'محمود سعيد',
  zone: 'Mansoura',
  supervisorCode: '',
  reactivatedAtIso: '2026-11-30T09:15:00.000Z',
  ...over,
});

describe('normalizeRiderCodeForLookup', () => {
  it('trims, unifies Arabic digits and drops leading zeros', () => {
    assert.equal(normalizeRiderCodeForLookup('  0652049 '), '652049');
    assert.equal(normalizeRiderCodeForLookup('٦٥٢٠٤٩'), '652049');
    assert.equal(normalizeRiderCodeForLookup(''), '');
  });
});

describe('mapPickupRowToDeliveryPrefill', () => {
  it('maps a new rider row incl. supervisor + activation date', () => {
    assert.deepEqual(mapPickupRowToDeliveryPrefill(newRow()), {
      riderCode: '652049',
      riderName: 'احمد محمد',
      zone: 'Alexandria',
      supervisorCode: 'SUP-1',
      activationDateIso: '2026-11-29',
    });
  });
  it('maps a reactivation row: reactivation date, supervisor may be empty', () => {
    assert.deepEqual(mapPickupRowToDeliveryPrefill(reactivationRow()), {
      riderCode: '4875934',
      riderName: 'محمود سعيد',
      zone: 'Mansoura',
      supervisorCode: '',
      activationDateIso: '2026-11-30',
    });
  });
  it('maps a distributed reactivation row with its supervisor', () => {
    const prefill = mapPickupRowToDeliveryPrefill(
      reactivationRow({ supervisorCode: 'WA-016' })
    );
    assert.equal(prefill.supervisorCode, 'WA-016');
  });
});

describe('findPickupRowByRiderCode', () => {
  it('finds by code ignoring leading zeros and Arabic digits', () => {
    const rows = [newRow(), reactivationRow()];
    assert.equal(findPickupRowByRiderCode(rows, '652049')?.fullName, 'احمد محمد');
    assert.equal(findPickupRowByRiderCode(rows, '0652049')?.fullName, 'احمد محمد');
    assert.equal(findPickupRowByRiderCode(rows, '٤٨٧٥٩٣٤')?.fullName, 'محمود سعيد');
    assert.equal(findPickupRowByRiderCode(rows, '999'), null);
    assert.equal(findPickupRowByRiderCode(rows, ''), null);
  });
});

describe('buildDeliveryFormLink / parseDeliveryPrefillParams', () => {
  it('round-trips a new rider row through the link query', () => {
    const link = buildDeliveryFormLink(newRow());
    assert.ok(link.startsWith('/recruitment/equipment-v2-delivery?'));
    assert.deepEqual(parseDeliveryPrefillParams(link.split('?')[1]), {
      riderCode: '652049',
      riderName: 'احمد محمد',
      zone: 'Alexandria',
      supervisorCode: 'SUP-1',
      activationDateIso: '2026-11-29',
    });
  });
  it('omits empty fields (undistributed reactivation has no supervisor param)', () => {
    const link = buildDeliveryFormLink(reactivationRow());
    assert.ok(!link.includes('supervisorCode'));
    assert.ok(link.includes('riderCode=4875934'));
    assert.equal(parseDeliveryPrefillParams(link.split('?')[1]).supervisorCode, '');
  });
  it('returns the bare path when the row is empty', () => {
    assert.equal(
      buildDeliveryFormLink({
        kind: 'new',
        riderCode: '',
        fullName: '',
        zone: '',
        supervisorCode: '',
      }),
      '/recruitment/equipment-v2-delivery'
    );
  });
  it('parses missing params as empty strings', () => {
    assert.deepEqual(parseDeliveryPrefillParams(''), {
      riderCode: '',
      riderName: '',
      zone: '',
      supervisorCode: '',
      activationDateIso: '',
    });
  });
});
