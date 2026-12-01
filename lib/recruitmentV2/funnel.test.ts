/**
 * Recruitment V2 — funnel events + manager notifications (pure).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendFunnelEvent,
  buildGirlIntakeEvent,
  buildIntakeNotificationRow,
  eventsForCandidate,
  funnelCounts,
  recordManagerContact,
  type FunnelEvent,
  type FunnelLog,
} from './funnel';

function ev(over: Partial<FunnelEvent> & { type: FunnelEvent['type'] }): FunnelEvent {
  return {
    eventId: `ev_${Math.random().toString(36).slice(2)}`,
    candidateId: 'cand_1',
    actorUserId: 'girl_1',
    actorRole: 'advertising_girl',
    createdAtIso: '2026-11-28T10:00:00.000Z',
    ...over,
  };
}

describe('appendFunnelEvent', () => {
  it('is append-only and freezes entries', () => {
    const log: FunnelLog = [];
    const e = ev({ type: 'girl_intake' });
    const next = appendFunnelEvent(log, e);
    assert.equal(log.length, 0);
    assert.equal(next.length, 1);
    assert.ok(Object.isFrozen(next[0]));
  });
  it('re-appending the same event id is a no-op (idempotent)', () => {
    const e = ev({ eventId: 'dup_1', type: 'girl_intake' });
    const once = appendFunnelEvent([], e);
    const twice = appendFunnelEvent(once, e);
    assert.equal(twice, once);
    assert.equal(twice.length, 1);
  });
});

describe('buildGirlIntakeEvent', () => {
  it('builds a girl_intake event with girl, ad and governorate', () => {
    const e = buildGirlIntakeEvent({
      candidateId: 'cand_9',
      girlUserId: 'girl_1',
      adId: 'ad_alex_1',
      governorate: 'الإسكندرية',
      createdAtIso: '2026-11-28T10:00:00.000Z',
    });
    assert.equal(e.type, 'girl_intake');
    assert.equal(e.actorRole, 'advertising_girl');
    assert.equal(e.girlUserId, 'girl_1');
    assert.equal(e.adId, 'ad_alex_1');
    assert.equal(e.governorate, 'الإسكندرية');
  });
  it('throws without candidate or girl', () => {
    assert.throws(() => buildGirlIntakeEvent({ candidateId: '', girlUserId: 'g1' }));
    assert.throws(() => buildGirlIntakeEvent({ candidateId: 'c1', girlUserId: '' }));
  });
});

describe('buildIntakeNotificationRow', () => {
  it('matches the إشعارات_التعيين columns: id | targetRole | targetUserCode | message | read | createdAt', () => {
    const row = buildIntakeNotificationRow({
      notificationId: 'n_1',
      candidateId: 'cand_9',
      candidateName: 'أحمد محمد',
      girlName: 'سارة',
      adTitle: 'إعلان الإسكندرية',
      governorate: 'الإسكندرية',
      managerUserCode: 'mgr_alex',
      createdAtIso: '2026-11-28T10:00:00.000Z',
    });
    assert.equal(row[0], 'n_1');
    assert.equal(row[1], 'recruitment_manager');
    assert.equal(row[2], 'mgr_alex');
    assert.ok(row[3].includes('أحمد محمد'));
    assert.ok(row[3].includes('سارة'));
    assert.equal(row[4], 'false');
    assert.equal(row[5], '2026-11-28T10:00:00.000Z');
  });
  it('broadcasts (empty target user) when no governorate manager is known', () => {
    const row = buildIntakeNotificationRow({
      candidateId: 'cand_9',
      candidateName: 'أحمد محمد',
      girlName: 'سارة',
    });
    assert.equal(row[2], '');
  });
});

describe('recordManagerContact', () => {
  it('records contacted + outcome', () => {
    const res = recordManagerContact([], {
      candidateId: 'cand_1',
      managerUserId: 'mgr_alex',
      contacted: true,
      outcome: 'رد وقال هييجي المكتب بكرة',
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.log.length, 1);
    assert.equal(res.event.payload?.contacted, true);
    assert.equal(res.event.payload?.outcome, 'رد وقال هييجي المكتب بكرة');
  });
  it('records not-contacted with a reason', () => {
    const res = recordManagerContact([], {
      candidateId: 'cand_1',
      managerUserId: 'mgr_alex',
      contacted: false,
      outcome: 'التليفون مغلق — هحاول تاني بكرة',
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.event.payload?.contacted, false);
  });
  it('outcome text is always required', () => {
    const res = recordManagerContact([], {
      candidateId: 'cand_1',
      managerUserId: 'mgr_alex',
      contacted: true,
      outcome: '   ',
    });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.ok(res.error.includes('نتيجة التواصل'));
  });
});

describe('funnelCounts', () => {
  function sampleLog(): FunnelLog {
    let log: FunnelLog = [];
    log = appendFunnelEvent(log, ev({ eventId: 'a', type: 'girl_intake', girlUserId: 'girl_1', adId: 'ad_1', governorate: 'الإسكندرية' }));
    log = appendFunnelEvent(log, ev({ eventId: 'b', type: 'girl_intake', candidateId: 'cand_2', girlUserId: 'girl_2', adId: 'ad_2', governorate: 'القاهرة' }));
    log = appendFunnelEvent(log, ev({ eventId: 'c', type: 'manager_contact', actorUserId: 'mgr_alex', actorRole: 'recruitment_manager', payload: { contacted: true, outcome: 'رد' } }));
    log = appendFunnelEvent(log, ev({ eventId: 'd', type: 'manager_contact', actorUserId: 'mgr_cairo', actorRole: 'recruitment_manager', payload: { contacted: false, outcome: 'مغلق' } }));
    log = appendFunnelEvent(log, ev({ eventId: 'e', type: 'appointment_done' }));
    log = appendFunnelEvent(log, ev({ eventId: 'f', type: 'papers_complete' }));
    log = appendFunnelEvent(log, ev({ eventId: 'g', type: 'lecture_attended' }));
    log = appendFunnelEvent(log, ev({ eventId: 'h', type: 'activated' }));
    log = appendFunnelEvent(log, ev({ eventId: 'i', type: 'supervisor_assigned' }));
    return log;
  }
  it('counts every stage', () => {
    assert.deepEqual(funnelCounts(sampleLog()), {
      intake: 2,
      contacted: 1,
      notContacted: 1,
      appointmentsDone: 1,
      papersComplete: 1,
      lecturesAttended: 1,
      activated: 1,
      working: 1,
    });
  });
  it('filters by girl and governorate', () => {
    const log = sampleLog();
    assert.equal(funnelCounts(log, { girlUserId: 'girl_1' }).intake, 1);
    assert.equal(funnelCounts(log, { governorate: 'القاهرة' }).intake, 1);
    assert.equal(funnelCounts(log, { adId: 'ad_2' }).intake, 1);
  });
  it('filters by date range', () => {
    const log = sampleLog();
    assert.equal(funnelCounts(log, { fromIso: '2026-11-29' }).intake, 0);
    assert.equal(funnelCounts(log, { toIso: '2026-11-28' }).intake, 2);
  });
  it('eventsForCandidate returns only that candidate’s events', () => {
    assert.equal(eventsForCandidate(sampleLog(), 'cand_2').length, 1);
    assert.equal(eventsForCandidate(sampleLog(), 'cand_1').length, 8);
  });
});
