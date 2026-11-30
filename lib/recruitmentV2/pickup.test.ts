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
  it('activated + equipment not received = ready', () => {
    assert.equal(isReadyForPickup(candidate()), true);
  });
  it('not activated = not ready', () => {
    assert.equal(isReadyForPickup(candidate({ activationStatus: 'غير مفعل' })), false);
  });
  it('equipment already received = not ready', () => {
    assert.equal(isReadyForPickup(candidate({ equipmentStatus: 'تم الاستلام' })), false);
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
