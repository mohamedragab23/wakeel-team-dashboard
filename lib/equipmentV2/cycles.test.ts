import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { proposeMonthWeeks, closePayoutCycle } from '@/lib/equipmentV2/cycles';
import type { Actor } from '@/lib/equipmentV2/liability';

const ADMIN: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const OTHER_ADMIN: Actor = { userId: 'admin-2', name: 'Another Admin', role: 'admin' };
const SUPERVISOR: Actor = { userId: 'sup-1', name: 'Supervisor', role: 'supervisor' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

describe('equipment V2 month weeks (Mohamed’s confirmed rule)', () => {
  it('January 2027 starts on a Friday: the 3-day stub MERGES into the first full week (10-day week 1)', () => {
    // Audit F8: the old monthProposal.ts made a 3-day stub week 1 here.
    const weeks = proposeMonthWeeks(2027, 1);
    assert.deepEqual(
      weeks.map((w) => [w.startDate, w.endDate]),
      [
        ['2027-01-01', '2027-01-10'],
        ['2027-01-11', '2027-01-17'],
        ['2027-01-18', '2027-01-24'],
        ['2027-01-25', '2027-01-31'],
      ],
    );
  });

  it('November 2026 starts on a Sunday: the 1-day stub merges into week 1 (Nov 1–8)', () => {
    const weeks = proposeMonthWeeks(2026, 11);
    assert.deepEqual(
      weeks.map((w) => [w.startDate, w.endDate]),
      [
        ['2026-11-01', '2026-11-08'],
        ['2026-11-09', '2026-11-15'],
        ['2026-11-16', '2026-11-22'],
        ['2026-11-23', '2026-11-29'],
        ['2026-11-30', '2026-11-30'],
      ],
    );
  });

  it('December 2026 starts on a Tuesday: week 1 stands alone (Dec 1–6), week 2 starts Monday', () => {
    const weeks = proposeMonthWeeks(2026, 12);
    assert.deepEqual(
      weeks.map((w) => [w.startDate, w.endDate]),
      [
        ['2026-12-01', '2026-12-06'],
        ['2026-12-07', '2026-12-13'],
        ['2026-12-14', '2026-12-20'],
        ['2026-12-21', '2026-12-27'],
        ['2026-12-28', '2026-12-31'],
      ],
    );
  });

  it('February 2027 starts on a Monday: plain Mon–Sun weeks', () => {
    const weeks = proposeMonthWeeks(2027, 2);
    assert.deepEqual(
      weeks.map((w) => [w.startDate, w.endDate]),
      [
        ['2027-02-01', '2027-02-07'],
        ['2027-02-08', '2027-02-14'],
        ['2027-02-15', '2027-02-21'],
        ['2027-02-22', '2027-02-28'],
      ],
    );
  });

  it('August 2026 starts on a Saturday: the 2-day stub merges into week 1 (Aug 1–9)', () => {
    const weeks = proposeMonthWeeks(2026, 8);
    assert.equal(weeks[0].startDate, '2026-08-01');
    assert.equal(weeks[0].endDate, '2026-08-09');
  });

  it('week numbers are sequential and weeks cover the whole month without gaps', () => {
    for (const [y, m] of [
      [2026, 11],
      [2026, 12],
      [2027, 1],
      [2027, 2],
    ] as const) {
      const weeks = proposeMonthWeeks(y, m);
      assert.deepEqual(
        weeks.map((w) => w.weekNumber),
        weeks.map((_, i) => i + 1),
      );
      const first = new Date(`${weeks[0].startDate}T00:00:00.000Z`);
      assert.equal(first.getUTCDate(), 1);
      const lastEnd = weeks[weeks.length - 1].endDate;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      assert.equal(Number(lastEnd.slice(8, 10)), lastDay);
      for (let i = 1; i < weeks.length; i++) {
        const prevEnd = new Date(`${weeks[i - 1].endDate}T00:00:00.000Z`);
        const start = new Date(`${weeks[i].startDate}T00:00:00.000Z`);
        assert.equal((start.getTime() - prevEnd.getTime()) / 86400000, 1);
      }
    }
  });

  it('rejects invalid year/month', () => {
    assert.throws(() => proposeMonthWeeks(1999, 1));
    assert.throws(() => proposeMonthWeeks(2027, 13));
  });
});

describe('equipment V2 cycle close (Mohamed-only)', () => {
  it('Mohamed closes a cycle; the closer is recorded', () => {
    const closed = closePayoutCycle(
      { cycleId: 'C1', status: 'active' },
      ADMIN,
      APPROVER,
      '2026-12-08T09:00:00.000Z',
    );
    assert.equal(closed.status, 'finalized');
    assert.equal(closed.closedByUserId, 'mohamed-coo');
    assert.equal(closed.closedAtIso, '2026-12-08T09:00:00.000Z');
  });

  it('another admin, a supervisor, or no configured approver cannot close a cycle', () => {
    const cycle = { cycleId: 'C1', status: 'active' as const };
    assert.throws(() => closePayoutCycle(cycle, OTHER_ADMIN, APPROVER), /only Mohamed/);
    assert.throws(() => closePayoutCycle(cycle, SUPERVISOR, APPROVER), /only Mohamed/);
    assert.throws(() => closePayoutCycle(cycle, ADMIN, { mohamedUserId: '' }), /no named approver/);
  });

  it('an already-finalized cycle cannot be closed again', () => {
    assert.throws(
      () => closePayoutCycle({ cycleId: 'C1', status: 'finalized' }, ADMIN, APPROVER),
      /already finalized/,
    );
  });
});
