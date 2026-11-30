import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDeductionsSheet,
  expectedDeductionLineToSheetLine,
  DEDUCTIONS_SHEET_HEADER,
  type EquipmentSheetLine,
  type SupervisorSheetLine,
} from '@/lib/equipmentV2/deductionsSheet';
import { createLiabilityOnApproval, type Actor } from '@/lib/equipmentV2/liability';
import {
  buildInstallmentSchedule,
  computeExpectedDeductions,
  type PayoutCycleRef,
} from '@/lib/equipmentV2/installments';

const ADMIN: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

const CYCLES: PayoutCycleRef[] = [
  { cycleId: 'C1', cycleNumber: 1, startDate: '2026-12-01', endDate: '2026-12-07' },
  { cycleId: 'C2', cycleNumber: 2, startDate: '2026-12-08', endDate: '2026-12-14' },
  { cycleId: 'C3', cycleNumber: 3, startDate: '2026-12-15', endDate: '2026-12-21' },
];

const eq = (riderCode: string, amountEgp: number, installmentIndex = 0, cycleId = 'C1'): EquipmentSheetLine => ({
  riderCode,
  cycleId,
  installmentIndex,
  amountEgp,
});

const sup = (riderCode: string, amountEgp: number, reason: string): SupervisorSheetLine => ({
  riderCode,
  amountEgp,
  reason,
});

describe('equipment V2 deductions sheet', () => {
  it('header is exactly ID | Deduction | Reason | Contract', () => {
    const sheet = buildDeductionsSheet({ cycleId: 'C1', equipmentLines: [], supervisorLines: [] });
    assert.deepEqual([...sheet.header], ['ID', 'Deduction', 'Reason', 'Contract']);
    assert.deepEqual(sheet.rows, []);
    assert.deepEqual(sheet.totals, { riderCount: 0, grandTotal: 0, byReason: {} });
  });

  it('equipment-only rider: one row, معدات label with amount', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('652049', 300)],
      supervisorLines: [],
    });
    assert.deepEqual(sheet.rows, [['652049', 300, 'معدات 300', 'Wakeel']]);
    assert.deepEqual(sheet.exceptions, []);
    assert.deepEqual(sheet.totals, { riderCount: 1, grandTotal: 300, byReason: { معدات: 300 } });
  });

  it('mixed rider: equipment + سلفه + مديونية سابقه collapse into one row, total 600', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('652049', 300)],
      supervisorLines: [sup('652049', 200, 'سلفه'), sup('652049', 100, 'مديونية سابقه')],
    });
    assert.deepEqual(sheet.rows, [
      ['652049', 600, 'معدات 300 + سلفه 200 + مديونية سابقه 100', 'Wakeel'],
    ]);
    assert.deepEqual(sheet.exceptions, []);
    assert.deepEqual(sheet.totals, {
      riderCount: 1,
      grandTotal: 600,
      byReason: { معدات: 300, سلفه: 200, 'مديونية سابقه': 100 },
    });
  });

  it('supervisor-only rider: سوالب سابقة 5000', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [],
      supervisorLines: [sup('5034100', 5000, 'سوالب سابقة')],
    });
    assert.deepEqual(sheet.rows, [['5034100', 5000, 'سوالب سابقة 5000', 'Wakeel']]);
    assert.deepEqual(sheet.exceptions, []);
  });

  it('labels are verbatim: سوالب سابقة and مديونية سابقه are NOT merged', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [],
      supervisorLines: [
        sup('111', 100, 'سوالب سابقة'),
        sup('222', 100, 'مديونية سابقه'),
      ],
    });
    assert.deepEqual(sheet.rows, [
      ['111', 100, 'سوالب سابقة 100', 'Wakeel'],
      ['222', 100, 'مديونية سابقه 100', 'Wakeel'],
    ]);
    assert.deepEqual(sheet.totals.byReason, { 'سوالب سابقة': 100, 'مديونية سابقه': 100 });
  });

  it('duplicate equipment line for same rider/cycle/installment: counted once, duplicate in exceptions', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('652049', 300), eq('652049', 300)],
      supervisorLines: [],
    });
    assert.deepEqual(sheet.rows, [['652049', 300, 'معدات 300', 'Wakeel']]);
    assert.equal(sheet.exceptions.length, 1);
    assert.match(sheet.exceptions[0].reason, /duplicate equipment line/);
    assert.equal(sheet.exceptions[0].riderCode, '652049');
    assert.equal(sheet.totals.grandTotal, 300);
  });

  it('different installments for the same rider are NOT duplicates', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('652049', 300, 0), eq('652049', 300, 1)],
      supervisorLines: [],
    });
    assert.deepEqual(sheet.rows, [['652049', 600, 'معدات 300 + معدات 300', 'Wakeel']]);
    assert.deepEqual(sheet.exceptions, []);
  });

  it('zero-total rider: no row, in exceptions', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('652049', 0)],
      supervisorLines: [],
    });
    assert.deepEqual(sheet.rows, []);
    assert.equal(sheet.exceptions.length, 1);
    assert.equal(sheet.exceptions[0].riderCode, '652049');
    assert.equal(sheet.totals.grandTotal, 0);
  });

  it('negative amount: exception, no row', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [],
      supervisorLines: [sup('652049', -200, 'سلفه')],
    });
    assert.deepEqual(sheet.rows, []);
    assert.equal(sheet.exceptions.length, 1);
    assert.match(sheet.exceptions[0].reason, /not positive/);
  });

  it('equipment line for a different cycle: exception, no row', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('652049', 300, 0, 'C2')],
      supervisorLines: [],
    });
    assert.deepEqual(sheet.rows, []);
    assert.equal(sheet.exceptions.length, 1);
    assert.match(sheet.exceptions[0].reason, /does not match sheet cycleId/);
  });

  it('missing riderCode: exception, no row', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [{ riderCode: '', cycleId: 'C1', installmentIndex: 0, amountEgp: 300 }],
      supervisorLines: [],
    });
    assert.deepEqual(sheet.rows, []);
    assert.equal(sheet.exceptions.length, 1);
    assert.equal(sheet.exceptions[0].riderCode, '');
  });

  it('rows keep input order, not sorted by rider code', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('999', 300), eq('111', 300)],
      supervisorLines: [sup('555', 100, 'سلفه')],
    });
    assert.deepEqual(
      sheet.rows.map((r) => r[0]),
      ['999', '111', '555'],
    );
  });

  it('3-rider synthetic sheet: grand total equals the hand-computed sum', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('652049', 300), eq('2050365', 300)],
      supervisorLines: [
        sup('2050365', 200, 'سلفه'),
        sup('5034100', 5000, 'سوالب سابقة'),
      ],
    });
    // 300 + (300 + 200) + 5000 = 5800
    assert.deepEqual(sheet.rows, [
      ['652049', 300, 'معدات 300', 'Wakeel'],
      ['2050365', 500, 'معدات 300 + سلفه 200', 'Wakeel'],
      ['5034100', 5000, 'سوالب سابقة 5000', 'Wakeel'],
    ]);
    assert.deepEqual(sheet.totals, {
      riderCount: 3,
      grandTotal: 5800,
      byReason: { معدات: 600, سلفه: 200, 'سوالب سابقة': 5000 },
    });
    assert.deepEqual(sheet.exceptions, []);
  });

  it('800-liability installments (267/267/266, Mohamed 2026-11-29) all produce sheet rows', () => {
    const liability = createLiabilityOnApproval(
      { liabilityId: 'L-800', riderCode: '4811093', riderName: '4811093', bagType: 'motorcycle', securityPaidUpfront: true },
      ADMIN,
      APPROVER,
    );
    assert.ok(liability);
    const schedule = buildInstallmentSchedule(liability, '2026-11-30', CYCLES);
    assert.ok(schedule);
    assert.deepEqual(
      schedule.installments.map((i) => i.duePiasters),
      [26700, 26700, 26600],
    );
    const amounts: number[] = [];
    for (const [cycleId, installmentIndex, expectedEgp] of [
      ['C1', 0, 267],
      ['C2', 1, 267],
      ['C3', 2, 266],
    ] as const) {
      const report = computeExpectedDeductions(
        [liability],
        new Map([[liability.liabilityId, schedule]]),
        cycleId,
      );
      assert.equal(report.lines.length, 1);
      const sheet = buildDeductionsSheet({
        cycleId,
        equipmentLines: report.lines.map((l) => expectedDeductionLineToSheetLine(l, installmentIndex)),
        supervisorLines: [],
      });
      assert.deepEqual(sheet.exceptions, []);
      assert.deepEqual(sheet.rows, [['4811093', expectedEgp, `معدات ${expectedEgp}`, 'Wakeel']]);
      amounts.push(sheet.rows[0][1]);
    }
    assert.deepEqual(amounts, [267, 267, 266]);
  });

  it('end-to-end: engine expected deductions -> adapter -> sheet row', () => {
    const liability = createLiabilityOnApproval(
      { liabilityId: 'L-900', riderCode: '652049', riderName: '652049', bagType: 'motorcycle', securityPaidUpfront: false },
      ADMIN,
      APPROVER,
    );
    assert.ok(liability);
    const schedule = buildInstallmentSchedule(liability, '2026-11-30', CYCLES);
    assert.ok(schedule);
    const report = computeExpectedDeductions(
      [liability],
      new Map([[liability.liabilityId, schedule]]),
      'C1',
    );
    assert.equal(report.lines.length, 1);
    assert.equal(report.lines[0].duePiasters, 30000);
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: report.lines.map((l) => expectedDeductionLineToSheetLine(l, 0)),
      supervisorLines: [],
    });
    assert.deepEqual(sheet.rows, [['652049', 300, 'معدات 300', 'Wakeel']]);
    assert.deepEqual(sheet.exceptions, []);
    assert.equal(sheet.totals.grandTotal, 300);
  });

  it('a rider with a bad supervisor line produces no row, but other riders are unaffected', () => {
    const sheet = buildDeductionsSheet({
      cycleId: 'C1',
      equipmentLines: [eq('652049', 300)],
      supervisorLines: [sup('652049', -50, 'سلفه'), sup('2050365', 200, 'سلفه')],
    });
    assert.deepEqual(sheet.rows, [['2050365', 200, 'سلفه 200', 'Wakeel']]);
    assert.equal(sheet.exceptions.length, 1);
    assert.equal(sheet.exceptions[0].riderCode, '652049');
  });
});

describe('deductions sheet header constant', () => {
  it('is exactly the four columns from Mohamed’s example file', () => {
    assert.deepEqual([...DEDUCTIONS_SHEET_HEADER], ['ID', 'Deduction', 'Reason', 'Contract']);
  });
});
