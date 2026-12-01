/**
 * Recruitment V2 — المناديب row builder + upsert (22:21 fix).
 *
 * Mohamed 2026-11-30 22:21: on distribution the rider's المناديب row is
 * created automatically. Row format verified against the legacy addRider
 * writer AND the live المناديب headers (read 2026-11-30 22:40).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RIDER_ROW_COLUMNS,
  assertRidersHeader,
  buildRiderRow,
  findRiderRowIndex,
} from './riders';
import { InMemoryRecruitmentV2Store } from './store';
import { RecruitmentV2Error } from './errors';

const BASE = {
  riderCode: '877614',
  fullName: 'طيار تجريبي',
  phone: '01011111111',
  zone: 'Alexandria',
  governorate: 'الإسكندرية',
  supervisorCode: 'WA-001',
  supervisorName: 'المشرف الأول',
  activationDateIso: '2026-11-29',
};

describe('buildRiderRow', () => {
  it('builds the exact 10-column row', () => {
    const r = buildRiderRow(BASE);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.row, [
      '877614',
      'طيار تجريبي',
      'Alexandria', // المنطقة = zone (live values are English zone names)
      'WA-001',
      'المشرف الأول',
      '01011111111',
      '2026-11-29', // تاريخ الانضمام = تاريخ التفعيل
      'نشط',
      'Part Time', // نوع العقد — كل الطيارين Part Time (محمد 2026-11-30)
      '2027-11-29', // تاريخ انتهاء العقد = التفعيل + سنة بالظبط
    ]);
  });

  it('contract ends exactly 1 year after activation (Mohamed 2026-12-01 example)', () => {
    const r = buildRiderRow({ ...BASE, activationDateIso: '2026-12-01' });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.row[8], 'Part Time');
      assert.equal(r.row[9], '2027-12-01');
    }
  });

  it('Feb 29 activation clamps the end date to Feb 28 next year', () => {
    const r = buildRiderRow({ ...BASE, activationDateIso: '2028-02-29' });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.row[9], '2029-02-28');
  });

  it('region falls back to the governorate when there is no zone', () => {
    const r = buildRiderRow({ ...BASE, zone: '' });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.row[2], 'الإسكندرية');
  });

  it('join date falls back to today when the activation date is not ISO', () => {
    const today = new Date().toISOString().split('T')[0];
    const r = buildRiderRow({ ...BASE, activationDateIso: '' });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.row[6], today);
  });

  it('rejects a non-numeric rider code', () => {
    const r = buildRiderRow({ ...BASE, riderCode: 'ABC' });
    assert.equal(r.ok, false);
  });

  it('normalizes a code with a leading zero', () => {
    const r = buildRiderRow({ ...BASE, riderCode: '0877614' });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.row[0], '877614');
  });

  it('rejects a missing name / supervisor / region', () => {
    assert.equal(buildRiderRow({ ...BASE, fullName: '  ' }).ok, false);
    assert.equal(buildRiderRow({ ...BASE, supervisorCode: '' }).ok, false);
    assert.equal(
      buildRiderRow({ ...BASE, zone: '', governorate: '' }).ok,
      false
    );
  });
});

describe('findRiderRowIndex', () => {
  const rows = [
    ['877614', 'أ', 'Alexandria'],
    ['3430149', 'ب', 'Alexandria'],
  ];
  it('finds by exact code', () => {
    assert.equal(findRiderRowIndex(rows, '877614'), 0);
    assert.equal(findRiderRowIndex(rows, '3430149'), 1);
  });
  it('matches a code with a leading zero', () => {
    assert.equal(findRiderRowIndex(rows, '0877614'), 0);
  });
  it('returns -1 when absent', () => {
    assert.equal(findRiderRowIndex(rows, '9999999'), -1);
    assert.equal(findRiderRowIndex(rows, ''), -1);
  });
});

describe('assertRidersHeader', () => {
  it('accepts the live header row', () => {
    assert.doesNotThrow(() => assertRidersHeader([...RIDER_ROW_COLUMNS]));
  });
  it('throws when the header is wrong or missing', () => {
    assert.throws(
      () => assertRidersHeader(['كود', 'الاسم']),
      (e: unknown) => e instanceof RecruitmentV2Error
    );
    assert.throws(
      () => assertRidersHeader([]),
      (e: unknown) => e instanceof RecruitmentV2Error
    );
  });
});

describe('upsertRiderRow (in-memory store)', () => {
  it('creates the row, then a second upsert updates without duplicating', async () => {
    const store = new InMemoryRecruitmentV2Store();
    const built = buildRiderRow(BASE);
    assert.equal(built.ok, true);
    if (!built.ok) return;
    const first = await store.upsertRiderRow(built.row);
    assert.deepEqual(first, { created: true, sheetRow: 2 });
    assert.equal(store.riderRows.length, 1);

    // Re-distribute to a different supervisor: same row, supervisor updated.
    const rebuilt = buildRiderRow({
      ...BASE,
      supervisorCode: 'WA-002',
      supervisorName: 'المشرف الثاني',
    });
    assert.equal(rebuilt.ok, true);
    if (!rebuilt.ok) return;
    const second = await store.upsertRiderRow(rebuilt.row);
    assert.deepEqual(second, { created: false, sheetRow: 2 });
    assert.equal(store.riderRows.length, 1);
    assert.equal(store.riderRows[0][3], 'WA-002');
    assert.equal(store.riderRows[0][4], 'المشرف الثاني');
    assert.equal(store.riderRows[0][7], 'نشط');
    // Creation-time columns are NOT clobbered by the update.
    assert.equal(store.riderRows[0][1], 'طيار تجريبي');
    assert.equal(store.riderRows[0][6], '2026-11-29');
  });

  it('a different code creates a second row', async () => {
    const store = new InMemoryRecruitmentV2Store();
    const a = buildRiderRow(BASE);
    const b = buildRiderRow({ ...BASE, riderCode: '3430149', fullName: 'طيار ثانٍ' });
    assert.equal(a.ok && b.ok, true);
    if (!a.ok || !b.ok) return;
    await store.upsertRiderRow(a.row);
    const second = await store.upsertRiderRow(b.row);
    assert.deepEqual(second, { created: true, sheetRow: 3 });
    assert.equal(store.riderRows.length, 2);
  });

  it('an existing inactive row is reactivated by the update', async () => {
    const store = new InMemoryRecruitmentV2Store();
    store.riderRows.push([
      '877614', 'طيار قديم', 'Alexandria', 'WA-001', 'المشرف الأول',
      '01011111111', '2026-01-20', 'غير نشط', 'Full Time', '2027-01-20',
    ]);
    const rebuilt = buildRiderRow(BASE);
    assert.equal(rebuilt.ok, true);
    if (!rebuilt.ok) return;
    const res = await store.upsertRiderRow(rebuilt.row);
    assert.deepEqual(res, { created: false, sheetRow: 2 });
    assert.equal(store.riderRows.length, 1);
    assert.equal(store.riderRows[0][7], 'نشط');
    // Contract columns survive the update.
    assert.equal(store.riderRows[0][8], 'Full Time');
    assert.equal(store.riderRows[0][9], '2027-01-20');
  });
});
