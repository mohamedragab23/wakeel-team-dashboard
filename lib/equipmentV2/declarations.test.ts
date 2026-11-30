import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLiabilityOnApproval, type Actor } from '@/lib/equipmentV2/liability';
import {
  reviewDeclaration,
  approveDeclarationAdjustment,
  applyApprovedDeclarationAdjustment,
  addDeclaration,
  latestFinalDeclarationForRider,
  effectiveDeclarationForCycle,
  type SupervisorDeclaration,
  type DeclarationRegistry,
} from '@/lib/equipmentV2/declarations';

const ADMIN: Actor = { userId: 'mohamed-coo', name: 'Mohamed Ragab', role: 'admin' };
const OTHER_ADMIN: Actor = { userId: 'admin-2', name: 'Another Admin', role: 'admin' };
const SUPERVISOR: Actor = { userId: 'sup-1', name: 'Supervisor', role: 'supervisor' };
const APPROVER = { mohamedUserId: 'mohamed-coo' };

function liability() {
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
  );
  assert.ok(l);
  return l;
}

function declaration(overrides: Partial<SupervisorDeclaration> = {}): SupervisorDeclaration {
  return {
    declarationId: 'D-1',
    riderCode: '652049',
    supervisorId: 'sup-1',
    cycleId: 'C1',
    declaredDebtPiasters: 90000,
    declaredCashPaidPiasters: 0,
    declaredAlreadyDeductedPiasters: 0,
    declaredRemainingPiasters: 90000,
    submittedAtIso: '2026-11-29T12:00:00.000Z',
    submittedByUserId: 'sup-1',
    isFinal: true,
    ...overrides,
  };
}

describe('equipment V2 supervisor declarations', () => {
  it('a matching declaration needs no approval', () => {
    const review = reviewDeclaration(declaration(), liability());
    assert.equal(review.status, 'matched');
    assert.equal(review.diff.hasMismatch, false);
    assert.equal(review.requiresFinancialApproval, false);
    assert.equal(review.proposedAdjustment, null);
  });

  it('a mismatched declaration is parked pending financial review — and the ledger is NOT touched', () => {
    const l = liability();
    const review = reviewDeclaration(
      declaration({ declaredCashPaidPiasters: 20000, declaredRemainingPiasters: 70000 }),
      l,
    );
    assert.equal(review.status, 'mismatch_pending_review');
    assert.equal(review.requiresFinancialApproval, true);
    assert.ok(review.proposedAdjustment);
    // The ledger is byte-for-byte unchanged by the review.
    assert.equal(l.cashPaidPiasters, 0);
    assert.equal(l.remainingPiasters, 90000);
    assert.equal(l.status, 'open');
    const cashField = review.diff.fields.find((f) => f.field === 'cashPaid')!;
    assert.equal(cashField.ledgerPiasters, 0);
    assert.equal(cashField.declaredPiasters, 20000);
    assert.equal(cashField.diffPiasters, 20000);
    assert.equal(review.diff.maxAbsDiffPiasters, 20000);
  });

  it('only Mohamed (named approver) can approve a declaration adjustment', () => {
    const review = reviewDeclaration(
      declaration({ declaredCashPaidPiasters: 20000, declaredRemainingPiasters: 70000 }),
      liability(),
    );
    assert.throws(() => approveDeclarationAdjustment(review, SUPERVISOR, 'A-1', APPROVER), /only Mohamed/);
    assert.throws(() => approveDeclarationAdjustment(review, OTHER_ADMIN, 'A-1', APPROVER), /only Mohamed/);
    assert.throws(
      () => approveDeclarationAdjustment(review, ADMIN, 'A-1', { mohamedUserId: '' }),
      /no named approver/,
    );
    const approval = approveDeclarationAdjustment(review, ADMIN, 'A-1', APPROVER, '2026-11-29T13:00:00.000Z');
    assert.equal(approval.pending, true);
    assert.equal(approval.approvedCashPaidPiasters, 20000);
    assert.equal(approval.approvedByUserId, 'mohamed-coo');
  });

  it('applying an approved adjustment changes the ledger exactly once', () => {
    const l = liability();
    const review = reviewDeclaration(
      declaration({ declaredCashPaidPiasters: 20000, declaredRemainingPiasters: 70000 }),
      l,
    );
    const approval = approveDeclarationAdjustment(review, ADMIN, 'A-1', APPROVER);
    const { liability: next, approval: consumed } = applyApprovedDeclarationAdjustment(l, approval);
    assert.equal(next.cashPaidPiasters, 20000);
    assert.equal(next.remainingPiasters, 70000);
    assert.equal(consumed.pending, false);
    // Original liability untouched; double-apply rejected.
    assert.equal(l.cashPaidPiasters, 0);
    assert.throws(() => applyApprovedDeclarationAdjustment(next, consumed), /already applied/);
  });

  it('a matched declaration has nothing to approve', () => {
    const review = reviewDeclaration(declaration(), liability());
    assert.throws(() => approveDeclarationAdjustment(review, ADMIN, 'A-1', APPROVER), /no mismatch to approve/);
  });

  it('a declaration for the wrong rider is rejected', () => {
    assert.throws(
      () => reviewDeclaration(declaration({ riderCode: '999999' }), liability()),
      /does not match liability rider/,
    );
  });
});

describe('equipment V2 declaration carry across cycles', () => {
  const EMPTY: DeclarationRegistry = [];

  function finalDecl(id: string, cycleId: string, submittedAtIso: string, remaining: number) {
    return declaration({
      declarationId: id,
      cycleId,
      submittedAtIso,
      declaredRemainingPiasters: remaining,
      isFinal: true,
    });
  }

  it('the latest final declaration carries across cycles until superseded', () => {
    let registry = addDeclaration(EMPTY, finalDecl('D-1', 'C1', '2026-12-01T09:00:00.000Z', 60000));
    // No declaration was submitted for C2 or C3 — the C1 final still governs.
    assert.equal(effectiveDeclarationForCycle(registry, '652049', 'C2', ['C1', 'C2', 'C3'])?.declarationId, 'D-1');
    assert.equal(effectiveDeclarationForCycle(registry, '652049', 'C3', ['C1', 'C2', 'C3'])?.declarationId, 'D-1');
    assert.equal(latestFinalDeclarationForRider(registry, '652049')?.declarationId, 'D-1');
    // A newer final in C3 supersedes it everywhere from C3 on.
    registry = addDeclaration(
      registry,
      finalDecl('D-2', 'C3', '2026-12-16T09:00:00.000Z', 30000),
    );
    assert.equal(effectiveDeclarationForCycle(registry, '652049', 'C3', ['C1', 'C2', 'C3'])?.declarationId, 'D-2');
    // ...but C2 still sees the older final (a later declaration never applies retroactively).
    assert.equal(effectiveDeclarationForCycle(registry, '652049', 'C2', ['C1', 'C2', 'C3'])?.declarationId, 'D-1');
    assert.equal(latestFinalDeclarationForRider(registry, '652049')?.declarationId, 'D-2');
  });

  it('non-final declarations never become authoritative', () => {
    const registry = addDeclaration(
      EMPTY,
      declaration({ declarationId: 'D-draft', cycleId: 'C1', isFinal: false }),
    );
    assert.equal(latestFinalDeclarationForRider(registry, '652049'), null);
    assert.equal(effectiveDeclarationForCycle(registry, '652049', 'C1', ['C1']), null);
  });

  it('the registry is append-only and rejects duplicate declaration ids', () => {
    const registry = addDeclaration(EMPTY, finalDecl('D-1', 'C1', '2026-12-01T09:00:00.000Z', 60000));
    assert.equal(EMPTY.length, 0);
    assert.equal(registry.length, 1);
    assert.throws(() => addDeclaration(registry, finalDecl('D-1', 'C2', '2026-12-08T09:00:00.000Z', 60000)));
  });

  it('no declaration at all means no effective declaration (reported, not defaulted)', () => {
    assert.equal(effectiveDeclarationForCycle(EMPTY, '652049', 'C1', ['C1']), null);
  });
});
