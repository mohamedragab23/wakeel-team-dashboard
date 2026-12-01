/**
 * Recruitment V2 — funnel dashboard engine (Phase 4).
 *
 * The dashboard counts DISTINCT candidates (one row per applicant) so a
 * candidate contacted twice still counts once; raw event counts come from
 * Phase 1 funnelCounts and are checked separately.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildFunnelDashboard,
  FUNNEL_DEFINITIONS,
  type DashboardAd,
} from './funnelDashboard';
import type { CandidateDoc } from './documents';
import type { FunnelEvent } from './funnel';

/** Build a 57-column candidate row from the fields the dashboard reads. */
function row(spec: {
  id: string;
  name?: string;
  phone?: string;
  appliedDate?: string;
  governorate?: string;
  vehicleType?: string;
  sourceGirl?: string;
  sourceAdId?: string;
  lectureAttendance?: string;
  activationStatus?: string;
  equipmentStatus?: string;
  supervisorCode?: string;
}): string[] {
  const r = new Array<string>(57).fill('');
  r[0] = spec.id;
  r[1] = spec.name ?? 'مرشح';
  r[2] = spec.phone ?? '01000000000';
  r[4] = spec.appliedDate ?? '2026-11-25';
  r[8] = spec.lectureAttendance ?? 'لم يحضر';
  r[10] = spec.activationStatus ?? 'غير مفعل';
  r[12] = spec.equipmentStatus ?? 'لم يستلم';
  r[22] = spec.vehicleType ?? 'موتوسيكل';
  r[24] = spec.governorate ?? 'الإسكندرية';
  r[36] = spec.supervisorCode ?? '';
  r[52] = spec.sourceGirl ?? '';
  r[53] = spec.sourceAdId ?? '';
  return r;
}

/** A complete papers set for one candidate (all types + 2 receipts). */
function fullDocs(candidateId: string): CandidateDoc[] {
  const mk = (docType: CandidateDoc['docType'], extra: Partial<CandidateDoc> = {}): CandidateDoc => ({
    docId: `doc_${candidateId}_${docType}`,
    candidateId,
    docType,
    driveFileId: `file_${docType}`,
    driveFileName: `${docType}.jpg`,
    uploadedBy: 'WA-023',
    uploadedAt: '2026-11-26T10:00:00.000Z',
    amountEgp: null,
    dateIso: '',
    familyContactsCount: null,
    ...extra,
  });
  return [
    mk('id_card_front'),
    mk('id_card_back'),
    mk('license_front'),
    mk('license_back'),
    mk('uniform_selfie'),
    mk('white_background_photo'),
    mk('insurance_declaration', { familyContactsCount: 2 }),
    mk('receipt', { amountEgp: 10000, dateIso: '2026-11-26' }),
    mk('receipt', { docId: `doc_${candidateId}_receipt2`, amountEgp: 10000, dateIso: '2026-11-26' }),
    mk('nda_pledge'),
    mk('social_media_papers'),
  ];
}

/** Complete papers for a bicycle rider: same as fullDocs, no license. */
function fullDocsBicycle(candidateId: string): CandidateDoc[] {
  return fullDocs(candidateId).filter(
    (d) => d.docType !== 'license_front' && d.docType !== 'license_back'
  );
}

function ev(over: Partial<FunnelEvent> & { type: FunnelEvent['type'] }): FunnelEvent {
  return {
    eventId: `ev_${Math.random().toString(36).slice(2)}`,
    candidateId: 'c_1',
    actorUserId: 'girl_1',
    actorRole: 'advertising_girl',
    createdAtIso: '2026-11-25T10:00:00.000Z',
    ...over,
  };
}

const ADS: DashboardAd[] = [
  { adId: 'ad_alex', title: 'إعلان إسكندرية', girlUserId: 'WA-024', girlName: 'ابتهال' },
  { adId: 'ad_cairo', title: 'إعلان القاهرة', girlUserId: 'WA-025', girlName: 'ريهام' },
];

function baseInput() {
  const rows = [
    // Girl WA-024, ad Alex: contacted, papers complete, attended, activated, working.
    row({ id: 'c_1', name: 'أحمد', governorate: 'الإسكندرية', sourceGirl: 'WA-024', sourceAdId: 'ad_alex', lectureAttendance: 'حضر', activationStatus: 'مفعل - تم القبول', equipmentStatus: 'تم الاستلام', supervisorCode: 'SUP-1', appliedDate: '2026-11-25' }),
    // Girl WA-024: intake only, never contacted (flag).
    row({ id: 'c_2', name: 'محمد', governorate: 'الإسكندرية', sourceGirl: 'WA-024', sourceAdId: 'ad_alex', appliedDate: '2026-11-26' }),
    // Girl WA-025, Cairo: manager recorded "did not reach him".
    row({ id: 'c_3', name: 'علي', governorate: 'القاهرة', sourceGirl: 'WA-025', sourceAdId: 'ad_cairo', appliedDate: '2026-11-26' }),
    // Direct entry by a manager (no girl): activated but no supervisor yet.
    row({ id: 'c_4', name: 'خالد', governorate: 'المنصورة', activationStatus: 'مفعل - تم القبول', appliedDate: '2026-11-27' }),
    // Undated candidate (no appliedDate) — counts only without a date filter.
    row({ id: 'c_5', name: 'سعيد', governorate: 'الإسكندرية', sourceGirl: 'WA-024', sourceAdId: 'ad_alex', appliedDate: '' }),
  ];
  const events: FunnelEvent[] = [
    ev({ eventId: 'e1', type: 'girl_intake', candidateId: 'c_1', girlUserId: 'WA-024', adId: 'ad_alex', governorate: 'الإسكندرية', createdAtIso: '2026-11-25T09:00:00.000Z' }),
    ev({ eventId: 'e2', type: 'girl_intake', candidateId: 'c_2', girlUserId: 'WA-024', adId: 'ad_alex', governorate: 'الإسكندرية', createdAtIso: '2026-11-26T09:00:00.000Z' }),
    ev({ eventId: 'e3', type: 'girl_intake', candidateId: 'c_3', girlUserId: 'WA-025', adId: 'ad_cairo', governorate: 'القاهرة', createdAtIso: '2026-11-26T09:00:00.000Z' }),
    // c_1 contacted twice (two events) — must count ONCE as a person.
    ev({ eventId: 'e4', type: 'manager_contact', candidateId: 'c_1', actorUserId: 'WA-020', actorRole: 'recruitment_manager', payload: { contacted: true, outcome: 'تم' }, governorate: 'الإسكندرية', createdAtIso: '2026-11-25T11:00:00.000Z' }),
    ev({ eventId: 'e5', type: 'manager_contact', candidateId: 'c_1', actorUserId: 'WA-020', actorRole: 'recruitment_manager', payload: { contacted: true, outcome: 'تأكيد' }, governorate: 'الإسكندرية', createdAtIso: '2026-11-25T12:00:00.000Z' }),
    ev({ eventId: 'e6', type: 'manager_contact', candidateId: 'c_3', actorUserId: 'WA-020', actorRole: 'recruitment_manager', payload: { contacted: false, outcome: 'لم يرد' }, governorate: 'القاهرة', createdAtIso: '2026-11-26T11:00:00.000Z' }),
  ];
  const docsByCandidate = new Map<string, CandidateDoc[]>([
    ['c_1', fullDocs('c_1')],
  ]);
  return { rows, events, docsByCandidate };
}

describe('buildFunnelDashboard — totals (distinct candidates)', () => {
  it('counts people, not events: a candidate contacted twice counts once', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const d = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate, scope: { role: 'admin' },
    });
    assert.equal(d.totals.entered, 4); // c_1, c_2, c_3, c_5 (c_4 is direct)
    assert.equal(d.totals.directEntry, 1); // c_4
    assert.equal(d.totals.contacted, 1); // c_1 only, despite 2 events
    assert.equal(d.totals.notContacted, 1); // c_3
    assert.equal(d.totals.awaitingContact, 2); // c_2 + c_5 (intake, no contact event)
    assert.equal(d.totals.papersComplete, 1); // c_1 only (docs-driven)
    assert.equal(d.totals.lecturesAttended, 1);
    assert.equal(d.totals.activated, 2); // c_1 + c_4
    assert.equal(d.totals.working, 1); // c_1 only (c_4 has no supervisor/equipment)
    assert.equal(d.totals.appointmentsDone, null); // not measurable
    // Raw event totals reuse funnelCounts: 3 intakes, 2 contacted events.
    assert.equal(d.eventTotals.intake, 3);
    assert.equal(d.eventTotals.contacted, 2);
    assert.equal(d.eventTotals.notContacted, 1);
    assert.deepEqual(
      d.notRecorded.map((n) => n.key),
      ['messages_received', 'girl_replies', 'appointments_done']
    );
    assert.ok(FUNNEL_DEFINITIONS.entered.length > 0);
    assert.equal(d.excludedUndated, 0);
  });

  it('awaiting-contact flag lists the uncontacted intakes, oldest first', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const d = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate, scope: { role: 'admin' },
    });
    // Oldest appliedDate first; the undated candidate (c_5) sorts last.
    assert.deepEqual(
      d.awaitingContact.map((r) => r.candidateId),
      ['c_2', 'c_5']
    );
    assert.equal(d.awaitingContact[0].girlName, 'ابتهال');
    assert.equal(d.awaitingContact[0].adTitle, 'إعلان إسكندرية');
  });

  it('breaks down by girl / ad / governorate', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const d = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate, scope: { role: 'admin' },
    });
    const byGirl = new Map(d.byGirl.map((r) => [r.key, r]));
    assert.equal(byGirl.get('WA-024')?.entered, 3);
    assert.equal(byGirl.get('WA-024')?.awaitingContact, 2);
    assert.equal(byGirl.get('WA-024')?.label, 'ابتهال');
    assert.equal(byGirl.get('WA-025')?.entered, 1);
    assert.equal(byGirl.get('WA-025')?.notContacted, 1);
    // Direct-entry candidates belong to no girl.
    assert.ok(!byGirl.has(''));
    const byAd = new Map(d.byAd.map((r) => [r.key, r]));
    assert.equal(byAd.get('ad_alex')?.entered, 3);
    assert.equal(byAd.get('ad_cairo')?.label, 'إعلان القاهرة');
    const byGov = new Map(d.byGovernorate.map((r) => [r.key, r]));
    assert.equal(byGov.get('الاسكندريه')?.entered, 3);
    assert.equal(byGov.get('القاهره')?.entered, 1);
    assert.equal(byGov.get('المنصوره')?.directEntry, 1);
  });
});

describe('buildFunnelDashboard — scoping (fail closed)', () => {
  it('a manager sees only his governorates (pipe-list aware)', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const d = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate,
      scope: { role: 'recruitment_manager', governorate: 'الإسكندرية' },
    });
    assert.equal(d.totals.entered, 3);
    assert.equal(d.totals.directEntry, 0); // c_4 is Mansoura
    assert.equal(d.totals.awaitingContact, 2);
    assert.equal(d.scope.governorate, 'الإسكندرية');
    // WA-020 (all three) sees everything.
    const all = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate,
      scope: { role: 'recruitment_manager', governorate: 'الإسكندرية|القاهرة|المنصورة' },
    });
    assert.equal(all.totals.entered, 4);
  });

  it('a girl sees only her own numbers and cannot ask for another girl', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const d = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate,
      scope: { role: 'advertising_girl', userId: 'WA-024' },
    });
    assert.equal(d.totals.entered, 3);
    assert.equal(d.totals.awaitingContact, 2);
    assert.equal(d.byGirl.length, 1);
    assert.throws(
      () =>
        buildFunnelDashboard({
          candidateRows: rows, events, ads: ADS, docsByCandidate,
          scope: { role: 'advertising_girl', userId: 'WA-024' },
          filter: { girlUserId: 'WA-025' },
        }),
      /أرقامك انتي بس/
    );
  });

  it('a manager filtering outside his governorates throws', () => {
    const { rows, events, docsByCandidate } = baseInput();
    assert.throws(
      () =>
        buildFunnelDashboard({
          candidateRows: rows, events, ads: ADS, docsByCandidate,
          scope: { role: 'recruitment_manager', governorate: 'الإسكندرية' },
          filter: { governorate: 'القاهرة' },
        }),
      /خارج محافظاتك/
    );
    assert.throws(
      () =>
        buildFunnelDashboard({
          candidateRows: rows, events, ads: ADS, docsByCandidate,
          scope: { role: 'recruitment_manager', governorate: '' },
        }),
      /غير مسجلة لحسابك/
    );
  });
  it('a manager_contact event with no girlUserId still counts for the girl (attribution falls back to the candidate row)', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const d = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate,
      scope: { role: 'advertising_girl', userId: 'WA-024' },
    });
    // c_1's contact events carry no girlUserId — they still count via c_1's row.
    assert.equal(d.totals.contacted, 1);
    assert.equal(d.totals.awaitingContact, 2);
    assert.equal(d.eventTotals.contacted, 2);
  });

  it('events for applicants outside the filtered cohort are excluded and counted', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const orphan = ev({
      eventId: 'e_orphan',
      type: 'manager_contact',
      candidateId: 'c_gone',
      actorUserId: 'WA-020',
      actorRole: 'recruitment_manager',
      payload: { contacted: true, outcome: 'تم' },
      createdAtIso: '2026-11-26T11:00:00.000Z',
    });
    const d = buildFunnelDashboard({
      candidateRows: rows, events: [...events, orphan], ads: ADS, docsByCandidate,
      scope: { role: 'admin' },
    });
    assert.equal(d.excludedOrphanEvents, 1);
    assert.equal(d.eventTotals.contacted, 2); // orphan does not inflate the count
  });
});

describe('buildFunnelDashboard — date range', () => {
  it('filters candidates by appliedDate and counts undated exclusions', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const d = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate,
      scope: { role: 'admin' },
      filter: { fromIso: '2026-11-26', toIso: '2026-11-26' },
    });
    // c_2, c_3 are 11-26; c_5 has no date → excluded + counted.
    assert.equal(d.totals.entered, 2);
    assert.equal(d.excludedUndated, 1);
    // Event totals follow the same window.
    assert.equal(d.eventTotals.intake, 2);
  });

  it('no date filter: undated candidates are included, excludedUndated is 0', () => {
    const { rows, events, docsByCandidate } = baseInput();
    const d = buildFunnelDashboard({
      candidateRows: rows, events, ads: ADS, docsByCandidate, scope: { role: 'admin' },
    });
    assert.equal(d.totals.entered, 4);
    assert.equal(d.excludedUndated, 0);
  });
});

describe('buildFunnelDashboard — papers complete respects vehicle (P1-6)', () => {
  it('a bicycle rider with no license docs counts as papers-complete', () => {
    const rows = [
      row({ id: 'c_bike', name: 'عجلة', governorate: 'الإسكندرية', vehicleType: 'عجلة', sourceGirl: 'WA-024', sourceAdId: 'ad_alex' }),
      row({ id: 'c_moto', name: 'موتوسيكل', governorate: 'الإسكندرية', vehicleType: 'موتوسيكل', sourceGirl: 'WA-024', sourceAdId: 'ad_alex' }),
    ];
    const docsByCandidate = new Map<string, CandidateDoc[]>([
      ['c_bike', fullDocsBicycle('c_bike')],
      // Same docs for the motorcycle rider: no license → NOT complete.
      ['c_moto', fullDocsBicycle('c_moto')],
    ]);
    const d = buildFunnelDashboard({
      candidateRows: rows, events: [], ads: ADS, docsByCandidate, scope: { role: 'admin' },
    });
    assert.equal(d.totals.papersComplete, 1); // the bicycle rider only
  });
});
