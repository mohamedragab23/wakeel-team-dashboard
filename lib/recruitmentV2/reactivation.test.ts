/**
 * Recruitment V2 — reactivation reader (pure, Phase 3).
 * Real 15 headers, Approved & Created only, fail-closed.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  findReactivatedRider,
  REACTIVATED_STATUS,
} from './reactivation';
import { REACTIVATION_IMPORT_TAB_TITLE } from './config';
import type { ImportTabClient } from './importTab';

/** The real Reactivation headers (A–O), verified 2026-11-30. */
export const REAL_REACTIVATION_HEADERS = [
  'Timestamp',
  'Rider Name',
  'Rider ID',
  'National ID Number',
  'Phone Number',
  'Zone Name',
  'Contract Name',
  'Vehicle Type',
  'Starting Point',
  'Status',
  'Comment',
  'Working?',
  'هيشتغل ولا لا',
  'هيشتغل امته',
  'RC',
];

type FakeOpts = {
  sheets?: Array<{ properties: { sheetId: number; title: string } }>;
};

function fakeClient(rows: unknown[][], options: FakeOpts = {}): ImportTabClient {
  return {
    spreadsheets: {
      get: async () => ({
        data: {
          sheets: options.sheets ?? [
            {
              properties: {
                sheetId: 1,
                title: REACTIVATION_IMPORT_TAB_TITLE,
              },
            },
          ],
        },
      }),
      values: {
        get: async () => ({ data: { values: rows } }),
      },
    },
  } as unknown as ImportTabClient;
}

function row(
  overrides: Record<number, string> = {}
): unknown[] {
  const r: unknown[] = [
    '9/2/2026 12:00:00',
    'احمد محمد',
    '4875934',
    '29901011234567',
    '01012345678',
    'Alexandria',
    'Wakeel',
    'Motorcycle',
    'Alexandria',
    REACTIVATED_STATUS,
    '',
    'Yes',
    'ايوه',
    'بكره',
    'RC-1',
  ];
  for (const [k, v] of Object.entries(overrides)) r[Number(k)] = v;
  return r;
}

describe('findReactivatedRider', () => {
  it('finds a reactivated rider by name with the real 15 headers', async () => {
    const f = fakeClient([REAL_REACTIVATION_HEADERS, row()]);
    const res = await findReactivatedRider({ name: 'احمد محمد' }, f);
    assert.equal(res.riderCode, '4875934');
    assert.equal(res.status, REACTIVATED_STATUS);
    assert.equal(res.zone, 'Alexandria');
    assert.equal(res.sheetRow, 2);
    assert.equal(res.sheetTitle, REACTIVATION_IMPORT_TAB_TITLE);
  });
  it('finds by phone (with +20 / leading 0) and by rider code', async () => {
    const f = fakeClient([REAL_REACTIVATION_HEADERS, row()]);
    const byPhone = await findReactivatedRider({ phone: '+201012345678' }, f);
    assert.equal(byPhone.riderCode, '4875934');
    const byCode = await findReactivatedRider({ riderCode: '4875934' }, f);
    assert.equal(byCode.matchedName, 'احمد محمد');
  });
  it('rejects a matched row whose status is Terminated or Rejected', async () => {
    const f = fakeClient([
      REAL_REACTIVATION_HEADERS,
      row({ 9: 'Terminated' }),
      row({ 2: '1234567', 9: 'Rejected', 1: 'محمد علي' }),
    ]);
    await assert.rejects(findReactivatedRider({ name: 'احمد محمد' }, f), /Terminated/);
    await assert.rejects(findReactivatedRider({ name: 'محمد علي' }, f), /Rejected/);
  });
  it('rejects a rider that is not in the tab', async () => {
    const f = fakeClient([REAL_REACTIVATION_HEADERS, row()]);
    await assert.rejects(findReactivatedRider({ name: 'واحد تاني' }, f), /مش موجود/);
  });
  it('fails closed on a missing tab', async () => {
    const f = fakeClient([REAL_REACTIVATION_HEADERS, row()], {
      sheets: [{ properties: { sheetId: 1, title: 'تاب تاني' } }],
    });
    await assert.rejects(findReactivatedRider({ name: 'احمد محمد' }, f), /مش موجود/);
  });
  it('fails closed on an empty tab (IMPORTRANGE not synced)', async () => {
    const f = fakeClient([REAL_REACTIVATION_HEADERS]);
    await assert.rejects(findReactivatedRider({ name: 'احمد محمد' }, f), /فاضي/);
  });
  it('fails closed when the Rider ID or Status column is missing', async () => {
    const noId = fakeClient([
      REAL_REACTIVATION_HEADERS.map((h) => (h === 'Rider ID' ? 'كود' : h)),
      row(),
    ]);
    await assert.rejects(findReactivatedRider({ name: 'احمد محمد' }, noId), /عمود كود الطيار/);
    const trulyMissing = fakeClient([
      REAL_REACTIVATION_HEADERS.map((h) => (h === 'Status' ? 'ملاحظات' : h)),
      row(),
    ]);
    await assert.rejects(
      findReactivatedRider({ name: 'احمد محمد' }, trulyMissing),
      /عمود الحالة/
    );
  });
  it('fails closed on a non-numeric code', async () => {
    const f = fakeClient([REAL_REACTIVATION_HEADERS, row({ 2: 'ABC123' })]);
    await assert.rejects(findReactivatedRider({ name: 'احمد محمد' }, f), /غير صالح/);
  });
  it('requires at least one lookup key', async () => {
    const f = fakeClient([REAL_REACTIVATION_HEADERS, row()]);
    await assert.rejects(findReactivatedRider({}, f), /اسم الطيار/);
  });
});
