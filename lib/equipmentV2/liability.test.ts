import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createLiabilityOnApproval,
  recordCashPayment,
  recordTalabatDeduction,
  computeRemaining,
  isSettled,
  type Actor,
} from '@/lib/equipmentV2/liability';

const ADMIN: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const OTHER_ADMIN: Actor = { userId: 'admin-2', name: 'Another Admin', role: 'admin' };
const SUPERVISOR: Actor = { userId: 'sup-1', name: 'Supervisor', role: 'supervisor' };
const RECRUITER: Actor = { userId: 'rec-1', name: 'Recruiter', role: 'recruitment_manager' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

function makeLiability() {
  const l = createLiabilityOnApproval(
    {
      liabilityId: 'L-1',
      riderCode: '652049',
      riderName: 'Test Rider',
      bagType: 'motorcycle',
      securityPaidUpfront: false,
    },
    ADMIN,
    APPROVER,
    undefined,
    '2026-11-29T10:00:00.000Z',
  );
  assert.ok(l);
  return l;
}

describe('equipment V2 liability', () => {
  it('creates a 900 EGP liability on admin-approved delivery', () => {
    const l = makeLiability();
    assert.equal(l.originalDebtPiasters, 90000);
    assert.equal(l.remainingPiasters, 90000);
    assert.equal(l.status, 'open');
    assert.equal(l.approvedByUserId, 'mohamed-coo');
  });

  it('creates an 800 EGP liability when security was paid cash upfront', () => {
    const l = createLiabilityOnApproval(
      {
        liabilityId: 'L-2',
        riderCode: '652050',
        riderName: 'Test Rider 2',
        bagType: 'bicycle',
        securityPaidUpfront: true,
      },
      ADMIN,
      APPROVER,
    );
    assert.ok(l);
    assert.equal(l.originalDebtPiasters, 80000);
  });

  it('only the named approver (Mohamed) can approve a delivery — not any admin', () => {
    const input = {
      liabilityId: 'L-x',
      riderCode: '652051',
      riderName: 'X',
      bagType: 'motorcycle' as const,
      securityPaidUpfront: false,
    };
    // Another admin with role 'admin' is rejected: the gate is named, not role-only.
    assert.throws(() => createLiabilityOnApproval(input, OTHER_ADMIN, APPROVER), /only Mohamed/);
    assert.throws(() => createLiabilityOnApproval(input, SUPERVISOR, APPROVER), /only Mohamed/);
    assert.throws(() => createLiabilityOnApproval(input, RECRUITER, APPROVER), /only Mohamed/);
    // No named approver configured at all: fail closed, nobody passes.
    assert.throws(() => createLiabilityOnApproval(input, ADMIN, { mohamedUserId: '' }), /no named approver/);
    assert.throws(
      () => createLiabilityOnApproval(input, ADMIN, undefined as never),
      /no named approver/,
    );
  });

  it('stores the pricing snapshot that priced the liability', () => {
    const l = makeLiability();
    assert.equal(l.priceSnapshot.source, 'defaults');
    assert.equal(l.priceSnapshot.bagPiasters, 53000);
    assert.equal(l.priceSnapshot.tshirtsCount, 2);
  });

  it('an Admin-sheet snapshot prices the liability instead of the defaults', () => {
    const l = createLiabilityOnApproval(
      {
        liabilityId: 'L-snap',
        riderCode: '652055',
        riderName: 'Snapshot Rider',
        bagType: 'motorcycle',
        securityPaidUpfront: false,
      },
      ADMIN,
      APPROVER,
      {
        bagPiasters: 50000,
        tshirtPiasters: 10000,
        tshirtsCount: 2,
        securityInquiryPiasters: 5000,
        source: 'admin-sheet',
        capturedAtIso: '2026-11-29T09:00:00.000Z',
      },
    );
    assert.ok(l);
    assert.equal(l.originalDebtPiasters, 75000);
    assert.equal(l.priceSnapshot.source, 'admin-sheet');
  });

  it('free bag replacement at Talabat creates NO liability (null)', () => {
    const l = createLiabilityOnApproval(
      {
        liabilityId: 'L-free',
        riderCode: '652052',
        riderName: 'Free Replacement',
        bagType: 'motorcycle',
        securityPaidUpfront: false,
        isFreeTalabatReplacement: true,
      },
      ADMIN,
      APPROVER,
    );
    assert.equal(l, null);
  });

  it('cash payment reduces the remaining balance', () => {
    const l = makeLiability();
    const m = recordCashPayment(l, 10000, '2026-11-29T11:00:00.000Z');
    assert.equal(m.appliedPiasters, 10000);
    assert.equal(m.balanceBeforePiasters, 90000);
    assert.equal(m.balanceAfterPiasters, 80000);
    assert.equal(m.liability.cashPaidPiasters, 10000);
    assert.equal(m.liability.remainingPiasters, 80000);
    // original record untouched (immutable)
    assert.equal(l.cashPaidPiasters, 0);
    assert.equal(l.remainingPiasters, 90000);
  });

  it('Talabat deduction reduces the remaining balance', () => {
    const l = makeLiability();
    const m = recordTalabatDeduction(l, 30000);
    assert.equal(m.liability.talabatDeductedPiasters, 30000);
    assert.equal(m.liability.remainingPiasters, 60000);
  });

  it('cash + Talabat together settle the liability', () => {
    let l = makeLiability();
    l = recordCashPayment(l, 30000).liability;
    l = recordTalabatDeduction(l, 30000).liability;
    l = recordTalabatDeduction(l, 30000).liability;
    assert.equal(computeRemaining(l), 0);
    assert.equal(isSettled(l), true);
    assert.equal(l.status, 'settled');
  });

  it('rejects overpayment and non-positive amounts', () => {
    const l = makeLiability();
    assert.throws(() => recordCashPayment(l, 90001), /exceeds remaining/);
    assert.throws(() => recordCashPayment(l, 0));
    assert.throws(() => recordTalabatDeduction(l, -100));
  });

  it('cash paid at delivery reduces the opening remaining', () => {
    const l = createLiabilityOnApproval(
      {
        liabilityId: 'L-3',
        riderCode: '652053',
        riderName: 'Paid At Delivery',
        bagType: 'motorcycle',
        securityPaidUpfront: true,
        cashPaidAtDeliveryPiasters: 20000,
      },
      ADMIN,
      APPROVER,
    );
    assert.ok(l);
    assert.equal(l.originalDebtPiasters, 80000);
    assert.equal(l.remainingPiasters, 60000);
    assert.throws(() =>
      createLiabilityOnApproval(
        {
          liabilityId: 'L-4',
          riderCode: '652054',
          riderName: 'Overpaid',
          bagType: 'motorcycle',
          securityPaidUpfront: true,
          cashPaidAtDeliveryPiasters: 80001,
        },
        ADMIN,
        APPROVER,
      ),
    );
  });
});
