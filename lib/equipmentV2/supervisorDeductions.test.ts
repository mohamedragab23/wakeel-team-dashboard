import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSupervisorDeclaration,
  buildSupervisorDeductionRecord,
  reviewDeductionsForCycle,
  supervisorDeductionToSheetLine,
  validateSupervisorDeduction,
} from '@/lib/equipmentV2/supervisorDeductions';
import { createLiabilityOnApproval, type Actor } from '@/lib/equipmentV2/liability';

const MOHAMED: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

function liabilityFor(riderCode: string, originalPiasters = 90000) {
  const liability = createLiabilityOnApproval(
    {
      liabilityId: `liab-${riderCode}`,
      riderCode,
      riderName: `Rider ${riderCode}`,
      bagType: 'motorcycle',
      securityPaidUpfront: originalPiasters === 80000,
      deliveryKind: 'new',
      cashPaidAtDeliveryPiasters: 0,
    },
    MOHAMED,
    APPROVER,
  );
  assert.ok(liability);
  return liability;
}

describe('equipment V2 supervisor deductions + declarations', () => {
  it('accepts only the three verbatim labels (سوالب سابقة / سلفة / خصم تشغيل)', () => {
    for (const label of ['سوالب سابقة', 'سلفة', 'خصم تشغيل']) {
      assert.deepEqual(
        validateSupervisorDeduction({ riderCode: '652049', supervisorCode: 'WA-007', cycleId: 'C1', label, amountEgp: 100 }),
        [],
      );
    }
    // "مديونية سابقه" is a DIFFERENT label — never silently normalized.
    const errors = validateSupervisorDeduction({
      riderCode: '652049',
      supervisorCode: 'WA-007',
      cycleId: 'C1',
      label: 'مديونية سابقه',
      amountEgp: 100,
    });
    assert.ok(errors.some((e) => e.includes('سوالب سابقة')));
  });

  it('rejects non-integer, zero, and negative amounts (whole EGP only)', () => {
    for (const amount of [0, -50, 12.5, Number.NaN]) {
      const errors = validateSupervisorDeduction({
        riderCode: '652049',
        supervisorCode: 'WA-007',
        cycleId: 'C1',
        label: 'سلفة',
        amountEgp: amount,
      });
      assert.ok(errors.length > 0, `amount ${amount} should be rejected`);
    }
  });

  it('builds a sheet line with the verbatim label', () => {
    const record = buildSupervisorDeductionRecord(
      { riderCode: '652049', supervisorCode: 'WA-007', cycleId: 'C1', label: 'سلفة', amountEgp: 200 },
      'WA-007',
      'ded-1',
      '2026-11-29T12:00:00.000Z',
    );
    assert.deepEqual(supervisorDeductionToSheetLine(record), {
      riderCode: '652049',
      amountEgp: 200,
      reason: 'سلفة',
    });
  });

  it('a new final declaration supersedes the previous final one (carry-across)', () => {
    const first = buildSupervisorDeclaration(
      {
        riderCode: '652049',
        supervisorCode: 'WA-007',
        cycleId: 'C1',
        declaredDebtEgp: 900,
        declaredCashPaidEgp: 0,
        declaredAlreadyDeductedEgp: 0,
        declaredRemainingEgp: 900,
        isFinal: true,
      },
      [],
      'WA-007',
      'dec-1',
      '2026-11-29T12:00:00.000Z',
    );
    const second = buildSupervisorDeclaration(
      {
        riderCode: '652049',
        supervisorCode: 'WA-007',
        cycleId: 'C2',
        declaredDebtEgp: 900,
        declaredCashPaidEgp: 300,
        declaredAlreadyDeductedEgp: 0,
        declaredRemainingEgp: 600,
        isFinal: true,
      },
      first.registry,
      'WA-007',
      'dec-2',
      '2026-12-06T12:00:00.000Z',
    );
    assert.equal(second.declaration.supersedesId, 'dec-1');
    assert.equal(second.registry.length, 2);
  });

  it('review flags a mismatch as pending review and NEVER changes the ledger', () => {
    const liability = liabilityFor('652049');
    const { registry } = buildSupervisorDeclaration(
      {
        riderCode: '652049',
        supervisorCode: 'WA-007',
        cycleId: 'C1',
        declaredDebtEgp: 900,
        declaredCashPaidEgp: 0,
        declaredAlreadyDeductedEgp: 0,
        declaredRemainingEgp: 600,
        isFinal: true,
      },
      [],
      'WA-007',
      'dec-1',
      '2026-11-29T12:00:00.000Z',
    );
    const items = reviewDeductionsForCycle({
      declarations: registry,
      liabilities: [liability],
      cycleId: 'C1',
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].status, 'mismatch_pending_review');
    assert.equal(items[0].review?.requiresFinancialApproval, true);
    // The ledger object is untouched by the review.
    assert.equal(liability.remainingPiasters, 90000);
  });

  it('review reports a declaration with no V2 liability as no_liability (no auto-create)', () => {
    const { registry } = buildSupervisorDeclaration(
      {
        riderCode: '777777',
        supervisorCode: 'WA-007',
        cycleId: 'C1',
        declaredDebtEgp: 900,
        declaredCashPaidEgp: 0,
        declaredAlreadyDeductedEgp: 0,
        declaredRemainingEgp: 900,
        isFinal: true,
      },
      [],
      'WA-007',
      'dec-9',
      '2026-11-29T12:00:00.000Z',
    );
    const items = reviewDeductionsForCycle({ declarations: registry, liabilities: [], cycleId: 'C1' });
    assert.equal(items.length, 1);
    assert.equal(items[0].status, 'no_liability');
  });
});
