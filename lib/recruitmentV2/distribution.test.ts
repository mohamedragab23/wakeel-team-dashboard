/**
 * Recruitment V2 — distribution validation (Phase 3 + 22:21 fix).
 *
 * Mohamed 2026-11-30 22:21: the recruitment manager asks Mohamed which
 * supervisor the rider goes to; Mohamed decides; the manager picks the
 * supervisor from the dashboard. So distribution is manager-usable
 * (governorate-scoped), not admin-only.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDistributionDecision,
  validateDistribution,
  type DistributionCandidateInput,
} from './distribution';

const SUPERVISORS = [
  { code: 'WA-001', name: 'المشرف الأول' },
  { code: 'WA-002', name: 'المشرف الثاني' },
];

function candidate(over: Partial<DistributionCandidateInput> = {}): DistributionCandidateInput {
  return {
    candidateId: 'cand_1',
    riderCode: '877614',
    fullName: 'طيار تجريبي',
    activationStatus: 'مفعل - تم القبول',
    finalAssignedSupervisorCode: '',
    governorate: 'الإسكندرية',
    ...over,
  };
}

describe('validateDistribution — roles (22:21 fix)', () => {
  it('admin can distribute any governorate', () => {
    const r = validateDistribution({
      actorRole: 'admin',
      candidate: candidate({ governorate: 'المنصورة' }),
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.alreadyAssigned, false);
  });

  it('manager can distribute a rider in his own governorate', () => {
    const r = validateDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      candidate: candidate(),
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, true);
  });

  it('general manager (pipe list) can distribute in every governorate he covers', () => {
    for (const gov of ['الإسكندرية', 'القاهرة', 'المنصورة']) {
      const r = validateDistribution({
        actorRole: 'recruitment_manager',
        actorGovernorate: 'الإسكندرية|القاهرة|المنصورة',
        candidate: candidate({ governorate: gov }),
        supervisorCode: 'WA-002',
        supervisors: SUPERVISORS,
      });
      assert.equal(r.ok, true, gov);
    }
  });

  it('manager is blocked outside his governorate (forbidden)', () => {
    const r = validateDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      candidate: candidate({ governorate: 'القاهرة' }),
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.forbidden, true);
      assert.match(r.error, /محافظتك/);
    }
  });

  it('manager with no governorate configured is blocked (forbidden)', () => {
    const r = validateDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: '',
      candidate: candidate(),
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.forbidden, true);
  });

  it('advertising girl can never distribute (forbidden)', () => {
    const r = validateDistribution({
      actorRole: 'advertising_girl',
      candidate: candidate(),
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.forbidden, true);
  });

  it('governorate spelling is normalized (hamza-insensitive)', () => {
    const r = validateDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الاسكندرية',
      candidate: candidate({ governorate: 'الإسكندرية' }),
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, true);
  });
});

describe('validateDistribution — candidate / supervisor rules', () => {
  it('missing candidate fails', () => {
    const r = validateDistribution({
      actorRole: 'admin',
      candidate: null,
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
  });

  it('non-activated candidate fails', () => {
    const r = validateDistribution({
      actorRole: 'admin',
      candidate: candidate({ activationStatus: 'بانتظار التفعيل' }),
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /مفعّلين فقط/);
  });

  it('unknown supervisor fails', () => {
    const r = validateDistribution({
      actorRole: 'admin',
      candidate: candidate(),
      supervisorCode: 'WA-999',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /غير موجود في ورقة المشرفين/);
  });

  it('empty supervisor code fails', () => {
    const r = validateDistribution({
      actorRole: 'admin',
      candidate: candidate(),
      supervisorCode: '  ',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, false);
  });

  it('same supervisor is an idempotent success', () => {
    const r = validateDistribution({
      actorRole: 'recruitment_manager',
      actorGovernorate: 'الإسكندرية',
      candidate: candidate({ finalAssignedSupervisorCode: 'WA-001' }),
      supervisorCode: 'WA-001',
      supervisors: SUPERVISORS,
    });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.alreadyAssigned, true);
  });
});

describe('buildDistributionDecision (P1-7)', () => {
  const base = {
    riderName: 'أحمد محمد',
    riderCode: '652049',
    supervisorCode: 'WA-001',
    supervisorName: 'المشرف الأول',
    decidedByUserId: 'admin',
    decidedAtIso: '2026-12-01T10:00:00.000Z',
    executedByUserId: 'WA-023',
    executedByName: 'سيف',
    decidedDirectlyByMohamed: false,
  };
  it('records which supervisor Mohamed chose, when, and who executed it', () => {
    const d = buildDistributionDecision(base);
    assert.equal(d.supervisorCode, 'WA-001');
    assert.equal(d.decidedByUserId, 'admin');
    assert.equal(d.decidedAtIso, '2026-12-01T10:00:00.000Z');
    assert.equal(d.executedByUserId, 'WA-023');
    assert.ok(d.note.includes('قرار محمد'));
    assert.ok(d.note.includes('WA-001'));
    assert.ok(d.note.includes('2026-12-01T10:00:00.000Z'));
    assert.ok(d.note.includes('سيف'));
  });
  it('says so when Mohamed decided it himself in the dashboard', () => {
    const d = buildDistributionDecision({
      ...base,
      executedByUserId: 'admin',
      executedByName: 'محمد',
      decidedDirectlyByMohamed: true,
    });
    assert.equal(d.decidedDirectlyByMohamed, true);
    assert.ok(d.note.includes('بنفسه'));
  });
  it('throws without supervisor, decider, or executor', () => {
    assert.throws(() => buildDistributionDecision({ ...base, supervisorCode: '' }));
    assert.throws(() => buildDistributionDecision({ ...base, decidedByUserId: '' }));
    assert.throws(() => buildDistributionDecision({ ...base, executedByUserId: '' }));
  });
});
