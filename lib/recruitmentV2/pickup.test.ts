/**
 * Recruitment V2 — ready-for-pickup list + distribution gate (pure, Phase 3).
 * Activated only, equipment not received, reactivation marked, governorate scoping.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPickupList,
  isAwaitingDistribution,
  isReadyForPickup,
  type PickupCandidateInput,
  type ReactivationPickupInput,
} from './pickup';
import { validateDistribution } from './distribution';

const ACTIVATED = 'مفعل - تم القبول';

function candidate(overrides: Partial<PickupCandidateInput> = {}): PickupCandidateInput {
  return {
    candidateId: 'cand_1',
    fullName: 'احمد محمد',
    phone: '01012345678',
    governorate: 'الإسكندرية',
    zone: 'Alexandria',
    activationStatus: ACTIVATED,
    activationDate: '2026-11-29',
    equipmentStatus: 'بانتظار الاستلام',
    riderCode: '652049',
    // P1-9 default: distributed (supervisor assigned) — the gate tests
    // below override this with '' for the undistributed case.
    finalAssignedSupervisorCode: 'SUP-1',
    ...overrides,
  };
}

function reactivation(
  overrides: Partial<ReactivationPickupInput> = {}
): ReactivationPickupInput {
  return {
    reactivationId: 're_1',
    riderCode: '4875934',
    fullName: 'احمد محمد',
    phone: '01012345678',
    governorate: 'الإسكندرية',
    zone: 'Alexandria',
    reactivatedAtIso: '2026-11-30',
    equipmentReissued: false,
    // Repeated lecture attended + activation confirmed (Mohamed 2026-12-01).
    lectureAttendance: 'حاضر',
    activationConfirmed: true,
    ...overrides,
  };
}

describe('isReadyForPickup', () => {
  it('activated + distributed + equipment not received = ready', () => {
    assert.equal(isReadyForPickup(candidate()), true);
  });
  it('not activated = not ready', () => {
    assert.equal(isReadyForPickup(candidate({ activationStatus: 'غير مفعل' })), false);
  });
  it('equipment already received = not ready', () => {
    assert.equal(isReadyForPickup(candidate({ equipmentStatus: 'تم الاستلام' })), false);
  });
  it('P1-9: activated but NOT distributed (no supervisor) = not ready', () => {
    assert.equal(isReadyForPickup(candidate({ finalAssignedSupervisorCode: '' })), false);
    assert.equal(isReadyForPickup(candidate({ finalAssignedSupervisorCode: '   ' })), false);
  });
  it('P1-9: distributed to any supervisor = ready', () => {
    assert.equal(isReadyForPickup(candidate({ finalAssignedSupervisorCode: 'WA-016' })), true);
  });
});

describe('buildPickupList', () => {
  it('includes new activations and reactivations (marked)', () => {
    const rows = buildPickupList([candidate()], [reactivation()]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].kind, 'new');
    assert.equal(rows[1].kind, 'reactivation');
    assert.equal(rows[1].riderCode, '4875934');
  });
  it('excludes reactivations whose equipment was re-issued', () => {
    const rows = buildPickupList([], [reactivation({ equipmentReissued: true })]);
    assert.equal(rows.length, 0);
  });
  it('excludes reactivations whose repeated lecture was not attended yet (Mohamed 2026-12-01)', () => {
    const notRegistered = buildPickupList([], [reactivation({ lectureAttendance: '' })]);
    assert.equal(notRegistered.length, 0);
    const absent = buildPickupList([], [reactivation({ lectureAttendance: 'غائب' })]);
    assert.equal(absent.length, 0);
  });
  it('excludes reactivations whose activation is not confirmed yet', () => {
    const rows = buildPickupList([], [reactivation({ activationConfirmed: false })]);
    assert.equal(rows.length, 0);
  });
  it('P1-9: excludes activated riders who have not been distributed yet', () => {
    const undistributed = candidate({
      candidateId: 'cand_9',
      riderCode: '652099',
      finalAssignedSupervisorCode: '',
    });
    const rows = buildPickupList([undistributed, candidate()], [reactivation()]);
    assert.equal(rows.length, 2);
    assert.equal(rows.filter((r) => r.kind === 'new').length, 1);
    assert.equal(rows.find((r) => r.kind === 'new')?.riderCode, '652049');
    assert.ok(!rows.some((r) => r.riderCode === '652099'));
  });
  it('P1-9: reactivations are NOT gated on distribution (Mohamed 2026-12-01 00:47 — they distribute AFTER pickup)', () => {
    const rows = buildPickupList([], [reactivation()]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, 'reactivation');
  });
  it('scopes to the manager governorate; general manager (pipe list) sees all', () => {
    const cairo = candidate({
      candidateId: 'cand_2',
      governorate: 'القاهرة',
      riderCode: '652050',
    });
    const alexOnly = buildPickupList([candidate(), cairo], [], 'الإسكندرية');
    assert.equal(alexOnly.length, 1);
    assert.equal(alexOnly[0].governorate, 'الإسكندرية');
    const general = buildPickupList(
      [candidate(), cairo],
      [],
      'الإسكندرية|القاهرة|المنصورة'
    );
    assert.equal(general.length, 2);
    const admin = buildPickupList([candidate(), cairo], []);
    assert.equal(admin.length, 2);
  });
});

describe('isAwaitingDistribution', () => {
  it('activated without a supervisor awaits distribution', () => {
    assert.equal(
      isAwaitingDistribution({ activationStatus: ACTIVATED, finalAssignedSupervisorCode: '' }),
      true
    );
    assert.equal(
      isAwaitingDistribution({ activationStatus: ACTIVATED, finalAssignedSupervisorCode: 'SUP-1' }),
      false
    );
    assert.equal(
      isAwaitingDistribution({ activationStatus: 'غير مفعل', finalAssignedSupervisorCode: '' }),
      false
    );
  });
});

describe('validateDistribution', () => {
  const supervisors = [
    { code: 'SUP-1', name: 'مشرف ١' },
    { code: 'SUP-2', name: 'مشرف ٢' },
  ];
  const cand = {
    candidateId: 'cand_1',
    riderCode: '652049',
    fullName: 'احمد محمد',
    activationStatus: ACTIVATED,
    finalAssignedSupervisorCode: '',
    governorate: 'الإسكندرية',
  };
  it('admin can distribute an activated rider to a real supervisor', () => {
    const res = validateDistribution({
      actorRole: 'admin',
      candidate: cand,
      supervisorCode: 'SUP-1',
      supervisors,
    });
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.alreadyAssigned, false);
  });
  it('a recruitment manager CAN distribute in his own governorate (22:21 fix — no longer admin-only)', () => {
    const res = validateDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      candidate: cand,
      supervisorCode: 'SUP-1',
      supervisors,
    });
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.alreadyAssigned, false);
  });
  it('a recruitment manager is blocked outside his governorate', () => {
    const res = validateDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      candidate: { ...cand, governorate: 'القاهرة' },
      supervisorCode: 'SUP-1',
      supervisors,
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.forbidden, true);
  });
  it('refuses non-activated riders and unknown supervisors', () => {
    const notActivated = validateDistribution({
      actorRole: 'admin',
      candidate: { ...cand, activationStatus: 'غير مفعل' },
      supervisorCode: 'SUP-1',
      supervisors,
    });
    assert.equal(notActivated.ok, false);
    const unknownSup = validateDistribution({
      actorRole: 'admin',
      candidate: cand,
      supervisorCode: 'SUP-999',
      supervisors,
    });
    assert.equal(unknownSup.ok, false);
    if (!unknownSup.ok) assert.match(unknownSup.error, /غير موجود/);
  });
  it('re-assigning the same supervisor is an idempotent success', () => {
    const res = validateDistribution({
      actorRole: 'admin',
      candidate: { ...cand, finalAssignedSupervisorCode: 'SUP-1' },
      supervisorCode: 'SUP-1',
      supervisors,
    });
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.alreadyAssigned, true);
  });
});

describe('buildPickupList supervisorCode (P2-15: delivery-form prefill)', () => {
  it('carries the distributed supervisor code on new rows', () => {
    const rows = buildPickupList([candidate()], []);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, 'new');
    if (rows[0].kind === 'new') assert.equal(rows[0].supervisorCode, 'SUP-1');
  });
  it('carries the distributed supervisor on reactivation rows, empty until distributed', () => {
    const undistributed = buildPickupList([], [reactivation()]);
    assert.equal(undistributed[0].kind, 'reactivation');
    if (undistributed[0].kind === 'reactivation') assert.equal(undistributed[0].supervisorCode, '');
    const distributed = buildPickupList(
      [],
      [reactivation({ distributedSupervisorCode: 'WA-016' })]
    );
    if (distributed[0].kind === 'reactivation') assert.equal(distributed[0].supervisorCode, 'WA-016');
  });
});
