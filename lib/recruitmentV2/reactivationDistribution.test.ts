/**
 * Recruitment V2 — distribution of reactivated riders (Mohamed's decision
 * 2026-12-01 00:47: the recruitment manager picks the supervisor for a
 * reactivated rider too, same as for a new rider).
 *
 * Gate: lecture attended + activation confirmed + equipment re-issued.
 * Manager scoped to his governorate(s); admin may distribute anyone;
 * girls are rejected. Supervisor must exist in the supervisors list.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isReactivationReadyForDistribution,
  validateReactivationDistribution,
  type ReactivationDistributionInput,
} from './reactivationDistribution';

const SUPERVISORS = [
  { code: 'WA-001', name: 'المشرف الأول' },
  { code: 'WA-002', name: 'المشرف الثاني' },
];

const READY: ReactivationDistributionInput = {
  reactivationId: 're_877614_ab12cd34',
  riderCode: '877614',
  governorate: 'الإسكندرية',
  lectureAttendance: 'حاضر',
  activationConfirmed: true,
  equipmentReissued: true,
  distributedSupervisorCode: '',
};

describe('isReactivationReadyForDistribution', () => {
  it('ready only after lecture + activation + equipment re-issue', () => {
    assert.equal(isReactivationReadyForDistribution(READY), true);
    assert.equal(
      isReactivationReadyForDistribution({ ...READY, lectureAttendance: '' }),
      false
    );
    assert.equal(
      isReactivationReadyForDistribution({ ...READY, lectureAttendance: 'غائب' }),
      false
    );
    assert.equal(
      isReactivationReadyForDistribution({ ...READY, activationConfirmed: false }),
      false
    );
    assert.equal(
      isReactivationReadyForDistribution({ ...READY, equipmentReissued: false }),
      false
    );
  });
});

describe('validateReactivationDistribution', () => {
  it('manager distributes a reactivated rider in his governorate', () => {
    const r = validateReactivationDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      reactivation: READY,
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.deepEqual(r, { ok: true, alreadyAssigned: false });
  });

  it('general manager (pipe list) distributes in any governorate', () => {
    const r = validateReactivationDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية|القاهرة|المنصورة',
      reactivation: { ...READY, governorate: 'المنصورة' },
      supervisorCode: 'WA-002',
      supervisors: SUPERVISORS,
    });
    assert.deepEqual(r, { ok: true, alreadyAssigned: false });
  });

  it('admin distributes anyone', () => {
    const r = validateReactivationDistribution({
      actorRole: 'admin',
      reactivation: { ...READY, governorate: 'القاهرة' },
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.deepEqual(r, { ok: true, alreadyAssigned: false });
  });

  it('manager blocked outside his governorate', () => {
    const r = validateReactivationDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      reactivation: { ...READY, governorate: 'القاهرة' },
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.forbidden, true);
  });

  it('manager with no governorate configured is blocked', () => {
    const r = validateReactivationDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: '',
      reactivation: READY,
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.forbidden, true);
  });

  it('girls are rejected', () => {
    const r = validateReactivationDistribution({
      actorRole: 'advertising_girl',
      reactivation: READY,
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.forbidden, true);
  });

  it('missing record fails', () => {
    const r = validateReactivationDistribution({
      actorRole: 'admin',
      reactivation: null,
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
  });

  it('blocked before the repeated lecture is attended', () => {
    const r = validateReactivationDistribution({
      actorRole: 'admin',
      reactivation: { ...READY, lectureAttendance: '' },
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /المحاضرة/);
  });

  it('blocked before activation is confirmed', () => {
    const r = validateReactivationDistribution({
      actorRole: 'admin',
      reactivation: { ...READY, activationConfirmed: false },
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /التفعيل/);
  });

  it('blocked before the equipment is re-issued (pickup not done)', () => {
    const r = validateReactivationDistribution({
      actorRole: 'admin',
      reactivation: { ...READY, equipmentReissued: false },
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /الاستلام/);
  });

  it('missing supervisor is rejected', () => {
    const r = validateReactivationDistribution({
      actorRole: 'admin',
      reactivation: READY,
      supervisorCode: '',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
  });

  it('unknown supervisor (not in the المشرفين sheet) is rejected', () => {
    const r = validateReactivationDistribution({
      actorRole: 'admin',
      reactivation: READY,
      supervisorCode: 'WA-999',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /غير موجود في ورقة المشرفين/);
  });

  it('re-assigning the same supervisor is an idempotent success', () => {
    const r = validateReactivationDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      reactivation: { ...READY, distributedSupervisorCode: 'WA-001' },
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.deepEqual(r, { ok: true, alreadyAssigned: true });
  });

  it('re-assigning a different supervisor is allowed', () => {
    const r = validateReactivationDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      reactivation: { ...READY, distributedSupervisorCode: 'WA-001' },
      supervisorCode: 'WA-002',
      supervisors: SUPERVISORS,
    });
    assert.deepEqual(r, { ok: true, alreadyAssigned: false });
  });
});
