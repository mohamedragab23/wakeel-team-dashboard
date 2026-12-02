/**
 * Recruitment V2 — reactivation routing (fix 2026-12-02).
 *
 * workedBefore candidates ('نعم') belong to the reactivation lecture
 * flow (no papers gate); everyone else stays on the generic gated
 * route. The link from a candidate row to its reactivation record is
 * by rider code first, by normalized phone as fallback (the code is
 * never written at intake).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  findLinkedReactivation,
  isReactivationCandidate,
} from './reactivationRouting';
import type { ReactivationRecord } from './store';

function record(over: Partial<ReactivationRecord>): ReactivationRecord {
  return {
    reactivationId: 're_1',
    riderCode: '2833082',
    fullName: 'Karim',
    phone: '01287148815',
    governorate: 'الإسكندرية',
    zone: 'جليم',
    status: 'مُعاد تفعيله',
    reactivatedAtIso: '2026-12-02T00:00:00.000Z',
    confirmedByUserId: 'WA-023',
    equipmentReissued: false,
    equipmentNote: '',
    createdAtIso: '2026-12-02T00:00:00.000Z',
    lectureDateIso: '',
    lectureAttendance: '',
    lectureAbsenceReason: '',
    activationDateIso: '',
    activationConfirmed: false,
    distributedSupervisorCode: '',
    distributedByUserId: '',
    distributedAtIso: '',
    ...over,
  };
}

describe('isReactivationCandidate', () => {
  it("treats only workedBefore 'نعم' as a reactivation", () => {
    assert.equal(isReactivationCandidate('نعم'), true);
    assert.equal(isReactivationCandidate('لا'), false);
    assert.equal(isReactivationCandidate(''), false);
    assert.equal(isReactivationCandidate(undefined), false);
    assert.equal(isReactivationCandidate(' نعم '), true);
  });
});

describe('findLinkedReactivation', () => {
  const rec = record({});

  it('links by rider code', () => {
    const found = findLinkedReactivation(
      { riderCode: '2833082', phone: '01000000000' },
      [rec]
    );
    assert.equal(found?.reactivationId, 're_1');
  });

  it('links by normalized phone when the candidate row has no code yet', () => {
    // Record phone 01287148815 vs candidate phone with +20 prefix.
    const found = findLinkedReactivation(
      { riderCode: '', phone: '+201287148815' },
      [rec]
    );
    assert.equal(found?.reactivationId, 're_1');
  });

  it('prefers the code match over a phone match', () => {
    const byPhone = record({
      reactivationId: 're_2',
      riderCode: '9999999',
      phone: '01287148815',
    });
    const found = findLinkedReactivation(
      { riderCode: '2833082', phone: '01287148815' },
      [byPhone, rec]
    );
    assert.equal(found?.reactivationId, 're_1');
  });

  it('returns null when neither code nor phone matches', () => {
    assert.equal(
      findLinkedReactivation({ riderCode: '1111111', phone: '01000000000' }, [rec]),
      null
    );
    assert.equal(findLinkedReactivation({ riderCode: '', phone: '' }, [rec]), null);
    assert.equal(findLinkedReactivation({ riderCode: '2833082' }, []), null);
  });
});
