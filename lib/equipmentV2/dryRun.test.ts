import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDryRunSheet } from '@/lib/equipmentV2/dryRun';
import { createLiabilityOnApproval, type Actor } from '@/lib/equipmentV2/liability';
import type { StoredLiability } from '@/lib/equipmentV2/sheetsStoreV2';
import type { PayoutCycleRef } from '@/lib/equipmentV2/installments';
import { buildSupervisorDeclaration } from '@/lib/equipmentV2/supervisorDeductions';

const MOHAMED: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

const CYCLES: PayoutCycleRef[] = [
  { cycleId: 'C1', cycleNumber: 1, startDate: '2026-12-01', endDate: '2026-12-07' },
  { cycleId: 'C2', cycleNumber: 2, startDate: '2026-12-08', endDate: '2026-12-14' },
  { cycleId: 'C3', cycleNumber: 3, startDate: '2026-12-15', endDate: '2026-12-21' },
];

function storedLiability(riderCode: string, securityPaidUpfront: boolean, activationDateIso: string): StoredLiability {
  const liability = createLiabilityOnApproval(
    {
      liabilityId: `liab-${riderCode}`,
      riderCode,
      riderName: `Rider ${riderCode}`,
      bagType: 'motorcycle',
      securityPaidUpfront,
      deliveryKind: 'new',
      cashPaidAtDeliveryPiasters: 0,
    },
    MOHAMED,
    APPROVER,
  );
  assert.ok(liability);
  return { ...liability, deliveryId: `del-${riderCode}`, activationDateIso };
}

describe('equipment V2 dry-run sheet', () => {
  it('builds the final sheet in DRY-RUN mode: equipment + supervisor lines, one row per rider', () => {
    const result = buildDryRunSheet(
      {
        cycleId: 'C1',
        cycles: CYCLES,
        liabilities: [
          storedLiability('652049', false, '2026-11-29'), // 900 -> 300 in C1
          storedLiability('652050', true, '2026-11-29'), // 800 -> 267 in C1
        ],
        supervisorLines: [
          { riderCode: '652049', amountEgp: 200, reason: 'سلفة' },
          { riderCode: '652049', amountEgp: 100, reason: 'سوالب سابقة' },
        ],
        declarations: [],
      },
      '2026-12-01T09:00:00.000Z',
    );
    assert.equal(result.mode, 'dry-run');
    assert.deepEqual(result.sheet.header, ['ID', 'Deduction', 'Reason', 'Contract']);
    assert.deepEqual(result.sheet.rows, [
      ['652049', 600, 'معدات 300 + سلفة 200 + سوالب سابقة 100', 'Wakeel'],
      ['652050', 267, 'معدات 267', 'Wakeel'],
    ]);
    assert.equal(result.sheet.totals.grandTotal, 867);
    assert.equal(result.sheet.totals.riderCount, 2);
    assert.deepEqual(result.sheet.exceptions, []);
    assert.equal(result.equipmentReport.totalDuePiasters, 56700);
  });

  it('never silently drops a rider: no activation date lands in needsReview', () => {
    const liability = storedLiability('652049', false, '2026-11-29');
    const noActivation: StoredLiability = { ...liability, activationDateIso: '' };
    const result = buildDryRunSheet({
      cycleId: 'C1',
      cycles: CYCLES,
      liabilities: [noActivation],
      supervisorLines: [],
      declarations: [],
    });
    assert.equal(result.sheet.rows.length, 0);
    assert.equal(result.equipmentReport.needsReview.length, 1);
    assert.equal(result.equipmentReport.needsReview[0].riderCode, '652049');
  });

  it('a rider activated mid-cycle starts deductions from the NEXT cycle', () => {
    // Activated 2026-12-03, inside C1 (Dec 1-7) -> first deduction in C2.
    const result = buildDryRunSheet({
      cycleId: 'C1',
      cycles: CYCLES,
      liabilities: [storedLiability('652049', false, '2026-12-03')],
      supervisorLines: [],
      declarations: [],
    });
    assert.equal(result.sheet.rows.length, 0);
    const next = buildDryRunSheet({
      cycleId: 'C2',
      cycles: CYCLES,
      liabilities: [storedLiability('652049', false, '2026-12-03')],
      supervisorLines: [],
      declarations: [],
    });
    assert.deepEqual(next.sheet.rows, [['652049', 300, 'معدات 300', 'Wakeel']]);
  });

  it('declaration mismatches appear in the review list; the sheet is unaffected', () => {
    const { registry } = buildSupervisorDeclaration(
      {
        riderCode: '652049',
        supervisorCode: 'WA-007',
        cycleId: 'C1',
        declaredDebtEgp: 900,
        declaredCashPaidEgp: 0,
        declaredAlreadyDeductedEgp: 0,
        declaredRemainingEgp: 500,
        isFinal: true,
      },
      [],
      'WA-007',
      'dec-1',
      '2026-11-29T12:00:00.000Z',
    );
    const result = buildDryRunSheet({
      cycleId: 'C1',
      cycles: CYCLES,
      liabilities: [storedLiability('652049', false, '2026-11-29')],
      supervisorLines: [],
      declarations: registry,
    });
    assert.equal(result.declarationReviews.length, 1);
    assert.equal(result.declarationReviews[0].status, 'mismatch_pending_review');
    // The sheet still uses the engine's 300, not the declared 500/400.
    assert.deepEqual(result.sheet.rows, [['652049', 300, 'معدات 300', 'Wakeel']]);
  });
});
