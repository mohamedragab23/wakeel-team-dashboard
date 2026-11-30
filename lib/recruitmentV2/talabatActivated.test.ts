/**
 * Recruitment V2 — activated-riders import-tab reader (fake client).
 * The reader reads the IMPORTRANGE import tab in the production sheet,
 * never the Talabat sheet directly.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findActivatedRiderCode, type TalabatSheetsClient } from './talabatActivated';
import {
  ACTIVATED_RIDERS_IMPORT_TAB_TITLE,
  PRODUCTION_SPREADSHEET_ID,
} from './config';

/** Real headers of the source tab "Riders Accounts", columns A–R (verified 2026-11-30 21:13). */
const REAL_HEADERS = [
  'Timestamp',
  'Rider Name:_',
  'Phone Number:_',
  'Vehicle type:-',
  'Data Type:-',
  'Contract Name',
  'Starting Point:',
  'رقم البطاقه:-',
  'Zones',
  'Status',
  'Resubmission Reason',
  'Comment',
  'Rider ID',
  'Working?',
  'هيشتغل ولا لا',
  'هيشتغل امته',
  'RC',
  'Talabat RC',
];

type FakeOpts = {
  title?: string;
  sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  failGet?: Error;
  failValues?: Error;
};

function fakeClient(rows: unknown[][], options: FakeOpts = {}) {
  const title = options.title ?? ACTIVATED_RIDERS_IMPORT_TAB_TITLE;
  const calls: {
    get?: { spreadsheetId: string };
    values?: { spreadsheetId: string; range: string };
  } = {};
  const client: TalabatSheetsClient = {
    spreadsheets: {
      get: async (params: { spreadsheetId: string }) => {
        calls.get = params;
        if (options.failGet) throw options.failGet;
        return {
          data: {
            sheets: options.sheets ?? [
              { properties: { sheetId: 1529812609, title } },
            ],
          },
        };
      },
      values: {
        get: async (params: { spreadsheetId: string; range: string }) => {
          calls.values = params;
          if (options.failValues) throw options.failValues;
          return { data: { values: rows } };
        },
      },
    },
  };
  return { client, calls };
}

describe('findActivatedRiderCode', () => {
  it('reads the code from the import tab with the real headers (by phone, Rider ID = col M)', async () => {
    const f = fakeClient([
      REAL_HEADERS,
      [
        '9/1/2026 10:00:00',
        'أحمد محمد',
        '01012345678',
        'موتوسيكل',
        'New',
        'Wakeel',
        'Alex',
        '12345678901234',
        'Alex',
        'Active',
        '',
        '',
        '4875934',
        'Yes',
        'هيشتغل',
        'بكره',
        'RC1',
        'TRC1',
      ],
      [
        '9/2/2026 11:00:00',
        'محمود علي',
        '01599999999',
        'موتوسيكل',
        'New',
        'Wakeel',
        'Cairo',
        '23456789012345',
        'Cairo',
        'Active',
        '',
        '',
        '4876850',
        'Yes',
        'هيشتغل',
        'بكره',
        'RC2',
        'TRC2',
      ],
    ]);
    const res = await findActivatedRiderCode(
      { name: 'أحمد محمد', phone: '01012345678' },
      f.client
    );
    assert.equal(res.riderCode, '4875934');
    assert.equal(res.sheetRow, 2);
    assert.equal(res.sheetTitle, ACTIVATED_RIDERS_IMPORT_TAB_TITLE);
    // The read goes to the production sheet's import tab — never the Talabat sheet.
    assert.equal(f.calls.get?.spreadsheetId, PRODUCTION_SPREADSHEET_ID);
    assert.equal(f.calls.values?.spreadsheetId, PRODUCTION_SPREADSHEET_ID);
    assert.equal(
      f.calls.values?.range,
      `${ACTIVATED_RIDERS_IMPORT_TAB_TITLE}!A:ZZ`
    );
  });
  it('finds the code by name with Arabic headers (كود الطيار)', async () => {
    const f = fakeClient([
      ['كود الطيار', 'اسم الطيار', 'رقم الهاتف'],
      ['652050', 'محمود علي', '01599999999'],
    ]);
    const res = await findActivatedRiderCode({ name: 'محمود علي' }, f.client);
    assert.equal(res.riderCode, '652050');
  });
  it('accepts RiderCode as the header variant', async () => {
    const f = fakeClient([
      ['RiderCode', 'Name', 'Phone'],
      ['652049', 'Ahmed', '+201012345678'],
    ]);
    const res = await findActivatedRiderCode({ phone: '+201012345678' }, f.client);
    assert.equal(res.riderCode, '652049');
  });
  it('throws when the rider is not in the sheet — never invents a code', async () => {
    const f = fakeClient([
      ['Rider ID', 'Name'],
      ['652049', 'أحمد'],
    ]);
    await assert.rejects(
      findActivatedRiderCode({ name: 'غائب' }, f.client),
      /مش موجود/
    );
  });
  it('throws when the Rider ID column is missing', async () => {
    const f = fakeClient([
      ['Name', 'Phone'],
      ['أحمد', '01012345678'],
    ]);
    await assert.rejects(
      findActivatedRiderCode({ name: 'أحمد' }, f.client),
      /عمود كود الطيار/
    );
  });
  it('throws a clear production-sheet message on 403', async () => {
    const f = fakeClient([], {
      failGet: new Error('Request failed with status code 403'),
    });
    await assert.rejects(
      findActivatedRiderCode({ name: 'أحمد' }, f.client),
      /حساب الخدمة/
    );
  });
  it('throws when the import tab is missing', async () => {
    const f = fakeClient([['Rider ID']], {
      sheets: [{ properties: { sheetId: 1, title: 'تاب تاني' } }],
    });
    await assert.rejects(
      findActivatedRiderCode({ name: 'أحمد' }, f.client),
      /تاب الاستيراد.*مش موجود/
    );
  });
  it('throws when the import tab is empty (IMPORTRANGE not yet allowed)', async () => {
    const f = fakeClient([]);
    await assert.rejects(
      findActivatedRiderCode({ name: 'أحمد' }, f.client),
      /فاضي.*IMPORTRANGE/
    );
  });
  it('throws when the import tab has only a header (not synced yet)', async () => {
    const f = fakeClient([REAL_HEADERS]);
    await assert.rejects(
      findActivatedRiderCode({ name: 'أحمد' }, f.client),
      /فاضي.*IMPORTRANGE/
    );
  });
  it('rejects a non-numeric code read from the sheet', async () => {
    const f = fakeClient([
      ['Rider ID', 'Name'],
      ['ABC', 'أحمد'],
    ]);
    await assert.rejects(
      findActivatedRiderCode({ name: 'أحمد' }, f.client),
      /غير صالح/
    );
  });
});
