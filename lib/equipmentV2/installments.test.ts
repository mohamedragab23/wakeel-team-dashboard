import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLiabilityOnApproval, type Actor } from '@/lib/equipmentV2/liability';
import {
  resolveFirstDeductionCycle,
  buildInstallmentSchedule,
  applyToInstallment,
  carryForwardUnpaid,
  scheduleRemainingPiasters,
  computeExpectedDeductions,
  type PayoutCycleRef,
} from '@/lib/equipmentV2/installments';

const ADMIN: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

// Three consecutive payout cycles (Mon–Sun weeks, Dec 2026).
const CYCLES: PayoutCycleRef[] = [
  { cycleId: 'C1', cycleNumber: 1, startDate: '2026-12-01', endDate: '2026-12-07' },
  { cycleId: 'C2', cycleNumber: 2, startDate: '2026-12-08', endDate: '2026-12-14' },
  { cycleId: 'C3', cycleNumber: 3, startDate: '2026-12-15', endDate: '2026-12-21' },
  { cycleId: 'C4', cycleNumber: 4, startDate: '2026-12-22', endDate: '2026-12-28' },
];

function liabilityFor(riderCode: string, securityPaidUpfront: boolean, id: string) {
  const l = createLiabilityOnApproval(
    { liabilityId: id, riderCode, riderName: riderCode, bagType: 'motorcycle', securityPaidUpfront },
    ADMIN,
    APPROVER,
  );
  assert.ok(l);
  return l;
}

describe('equipment V2 installments', () => {
  it('activation before a cycle starts deducts from that cycle', () => {
    assert.equal(resolveFirstDeductionCycle('2026-11-30', CYCLES)?.cycleId, 'C1');
    assert.equal(resolveFirstDeductionCycle('2026-12-01', CYCLES)?.cycleId, 'C1');
  });

  it('activation mid-cycle defers deductions to the NEXT cycle', () => {
    // Activated Wed Dec 3, inside C1 (Dec 1–7) -> first deduction cycle is C2.
    assert.equal(resolveFirstDeductionCycle('2026-12-03', CYCLES)?.cycleId, 'C2');
    // Activated on the last day of C1 -> still next cycle.
    assert.equal(resolveFirstDeductionCycle('2026-12-07', CYCLES)?.cycleId, 'C2');
  });

  it('activation after all cycles returns null', () => {
    assert.equal(resolveFirstDeductionCycle('2027-01-05', CYCLES), null);
  });

  it('schedule splits 900 over the next 3 cycles starting after activation', () => {
    const l = liabilityFor('652049', false, 'L-1');
    const s = buildInstallmentSchedule(l, '2026-12-03', CYCLES);
    assert.ok(s);
    assert.deepEqual(
      s.installments.map((i) => [i.cycleId, i.duePiasters]),
      [
        ['C2', 30000],
        ['C3', 30000],
        ['C4', 30000],
      ],
    );
    assert.equal(scheduleRemainingPiasters(s), 90000);
  });

  it('schedule splits 800 as 267/267/266', () => {
    const l = liabilityFor('652050', true, 'L-2');
    const s = buildInstallmentSchedule(l, '2026-11-30', CYCLES);
    assert.ok(s);
    assert.deepEqual(
      s.installments.map((i) => i.duePiasters),
      [26700, 26700, 26600],
    );
  });

  it('unpaid amounts carry forward to the next cycle, never dropped', () => {
    const l = liabilityFor('652049', false, 'L-1');
    const s0 = buildInstallmentSchedule(l, '2026-11-30', CYCLES);
    assert.ok(s0);
    // Cycle 1 closes with only 10000 of 30000 paid: 20000 carries to C2.
    const s1 = applyToInstallment(s0, 'C1', 10000);
    const { schedule: s2, carriedPiasters } = carryForwardUnpaid(s1, 'C1');
    assert.equal(carriedPiasters, 20000);
    assert.equal(s2.installments[1].duePiasters, 30000 + 20000);
    assert.equal(s2.installments[1].carriedInPiasters, 20000);
    // Total still owed is 90000 - 10000 paid = 80000 (carried amounts not double-counted).
    assert.equal(scheduleRemainingPiasters(s2), 80000);
    // Closing C2 with nothing more paid carries its whole unpaid (incl. carried-in) to C3.
    const { schedule: s3, carriedPiasters: c2 } = carryForwardUnpaid(s2, 'C2');
    assert.equal(c2, 50000);
    assert.equal(s3.installments[2].duePiasters, 30000 + 50000);
    assert.equal(scheduleRemainingPiasters(s3), 80000);
    // Closing the LAST cycle carries nothing: the unpaid stays owed on it.
    const { carriedPiasters: c3 } = carryForwardUnpaid(s3, 'C3');
    assert.equal(c3, 0);
    assert.equal(scheduleRemainingPiasters(s3), 80000);
  });

  it('applying more than the unpaid installment amount is rejected', () => {
    const l = liabilityFor('652049', false, 'L-1');
    const s = buildInstallmentSchedule(l, '2026-11-30', CYCLES);
    assert.ok(s);
    assert.throws(() => applyToInstallment(s, 'C1', 30001));
    assert.throws(() => applyToInstallment(s, 'C9', 100));
  });

  it('3-rider synthetic case totals exactly (regression shape for the 76,720-vs-1,800 bug)', () => {
    // Rider A: 900 (300 in C1). Rider B: 800 (267 in C1). Rider C: 900 (300 in C1).
    // Old system output 1,800 EGP for a file that should have been ~76,720 EGP
    // because it silently excluded riders. Here the total MUST equal the sum
    // of every rider's line — no silent exclusions.
    const a = liabilityFor('100001', false, 'LA');
    const b = liabilityFor('100002', true, 'LB');
    const c = liabilityFor('100003', false, 'LC');
    const schedules = new Map([
      ['LA', buildInstallmentSchedule(a, '2026-11-30', CYCLES)!],
      ['LB', buildInstallmentSchedule(b, '2026-11-30', CYCLES)!],
      ['LC', buildInstallmentSchedule(c, '2026-11-30', CYCLES)!],
    ]);
    const report = computeExpectedDeductions([a, b, c], schedules, 'C1');
    assert.equal(report.lines.length, 3);
    assert.deepEqual(
      report.lines.map((l) => l.duePiasters).sort((x, y) => x - y),
      [26700, 30000, 30000],
    );
    assert.equal(report.totalDuePiasters, 86700);
    assert.equal(
      report.totalDuePiasters,
      report.lines.reduce((sum, l) => sum + l.duePiasters, 0),
    );
    assert.deepEqual(report.needsReview, []);
  });

  it('a rider without a schedule is reported in needsReview, never silently dropped', () => {
    const a = liabilityFor('100001', false, 'LA');
    const b = liabilityFor('100002', true, 'LB');
    const schedules = new Map([['LA', buildInstallmentSchedule(a, '2026-11-30', CYCLES)!]]);
    const report = computeExpectedDeductions([a, b], schedules, 'C1');
    assert.equal(report.lines.length, 1);
    assert.equal(report.totalDuePiasters, 30000);
    assert.equal(report.needsReview.length, 1);
    assert.equal(report.needsReview[0].riderCode, '100002');
  });

  it('settled liabilities contribute nothing to the expected file', () => {
    const a = liabilityFor('100001', false, 'LA');
    const settled = { ...a, cashPaidPiasters: 90000, remainingPiasters: 0, status: 'settled' as const };
    const schedules = new Map([['LA', buildInstallmentSchedule(a, '2026-11-30', CYCLES)!]]);
    const report = computeExpectedDeductions([settled], schedules, 'C1');
    assert.equal(report.totalDuePiasters, 0);
    assert.equal(report.lines.length, 0);
  });
});
