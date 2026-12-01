/**
 * Recruitment V2 — store (in-memory + row serializers).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  adFromRow,
  adToRow,
  CANDIDATE_V2_COLS,
  candidateRow58,
  funnelEventFromRow,
  funnelEventToRow,
  InMemoryRecruitmentV2Store,
  reactivationFromRow,
  reactivationToRow,
  V2_REACTIVATION_HEADERS,
  type Ad,
  type ReactivationRecord,
} from './store';
import { buildGirlIntakeEvent, recordManagerContact } from './funnel';
import { buildIntakeCandidate } from './intake';

describe('adToRow / adFromRow', () => {
  it('round-trips an ad', () => {
    const ad: Ad = {
      adId: 'ad_1',
      title: 'إعلان اسكندرية',
      facebookPage: 'El Wakeel Jobs',
      whatsappNumber: '01099999999',
      girlName: 'سارة',
      girlUserId: 'girl_1',
      active: true,
      createdAt: '2026-11-30T10:00:00.000Z',
      createdBy: 'admin',
    };
    const back = adFromRow(adToRow(ad));
    assert.equal(back?.title, 'إعلان اسكندرية');
    assert.equal(back?.girlUserId, 'girl_1');
    assert.equal(back?.active, true);
    assert.equal(adFromRow(['', 'x']), null);
  });
});

describe('funnelEventToRow / funnelEventFromRow', () => {
  it('round-trips a contact-recorded event', () => {
    const result = recordManagerContact([], {
      candidateId: 'c_1',
      managerUserId: 'mgr_alex',
      contacted: true,
      outcome: 'حضّر ورق وحددنا معاد',
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const event = result.event;
    assert.equal(event.type, 'manager_contact');
    assert.equal(event.payload?.contacted, true);
    assert.equal(event.payload?.outcome, 'حضّر ورق وحددنا معاد');
    const back = funnelEventFromRow(funnelEventToRow(event));
    assert.equal(back?.type, 'manager_contact');
    assert.equal(back?.payload?.contacted, true);
    assert.equal(back?.payload?.outcome, 'حضّر ورق وحددنا معاد');
    assert.equal(back?.actorUserId, 'mgr_alex');
    assert.equal(funnelEventFromRow(['', 'c_1']), null);
  });
});

describe('InMemoryRecruitmentV2Store', () => {
  it('stores an intake candidate row and patches its V2 columns', async () => {
    const store = new InMemoryRecruitmentV2Store();
    const { row58 } = buildIntakeCandidate(
      { fullName: 'أحمد محمد', phone: '01012345678', governorate: 'الإسكندرية', adId: 'ad_1' },
      'girl_1',
      'c_1'
    );
    await store.appendCandidateRow(row58);
    const candidates = await store.listCandidates();
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].id, 'c_1');
    await store.updateCandidateCells('c_1', {
      [CANDIDATE_V2_COLS.appointmentStatus]: 'scheduled',
      [CANDIDATE_V2_COLS.appointmentDate]: '2026-12-02',
    });
    const row = store.candidateRows[0];
    assert.equal(row[CANDIDATE_V2_COLS.appointmentStatus], 'scheduled');
    assert.equal(row[CANDIDATE_V2_COLS.appointmentDate], '2026-12-02');
    await assert.rejects(store.updateCandidateCells('c_missing', { 52: 'x' }), /غير موجود/);
  });

  it('dedupes funnel events by eventId (idempotency)', async () => {
    const store = new InMemoryRecruitmentV2Store();
    const event = buildGirlIntakeEvent({
      candidateId: 'c_1',
      girlUserId: 'girl_1',
      adId: 'ad_1',
      governorate: 'الإسكندرية',
      actorUserId: 'girl_1',
    });
    await store.appendFunnelEvent(event);
    await store.appendFunnelEvent(event);
    assert.equal((await store.listFunnelEvents('c_1')).length, 1);
  });

  it('lists ads scoped to one girl only', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendAd({
      adId: 'a1', title: 'إعلان 1', facebookPage: 'P1', whatsappNumber: '0101',
      girlName: 'سارة', girlUserId: 'girl_1', active: true, createdAt: '', createdBy: 'admin',
    });
    await store.appendAd({
      adId: 'a2', title: 'إعلان 2', facebookPage: 'P2', whatsappNumber: '0102',
      girlName: 'منى', girlUserId: 'girl_2', active: true, createdAt: '', createdBy: 'admin',
    });
    assert.equal((await store.listAds({ girlUserId: 'girl_1' })).length, 1);
    assert.equal((await store.listAds()).length, 2);
  });

  it('candidateRow58 keeps the legacy 52 columns first and stores vehiclePlan at col 57', () => {
    const { candidate, row58 } = buildIntakeCandidate(
      { fullName: 'أحمد', phone: '01012345678', governorate: 'القاهرة', vehiclePlan: 'موتوسيكل' },
      'girl_1',
      'c_9'
    );
    const rebuilt = candidateRow58(candidate, { sourceGirl: 'girl_1', papersStatus: 'incomplete', vehiclePlan: 'موتوسيكل' });
    assert.equal(rebuilt.length, 58);
    assert.deepEqual(rebuilt.slice(0, 52), row58.slice(0, 52));
    assert.equal(rebuilt[CANDIDATE_V2_COLS.sourceGirl], 'girl_1');
    assert.equal(rebuilt[CANDIDATE_V2_COLS.vehiclePlan], 'موتوسيكل');
    assert.equal(row58[CANDIDATE_V2_COLS.vehiclePlan], 'موتوسيكل');
    assert.equal(row58.length, 58);
  });

  it('listAllDocs returns every doc (Phase 4 funnel papers computation)', async () => {
    const store = new InMemoryRecruitmentV2Store();
    const base = {
      docId: 'd1', driveFileId: 'f1', driveFileName: 'id.jpg',
      uploadedBy: 'WA-023', uploadedAt: '2026-11-26T10:00:00.000Z',
      amountEgp: null, dateIso: '', familyContactsCount: null,
    } as const;
    await store.appendDoc({ ...base, docId: 'd1', candidateId: 'c_1', docType: 'id_card' });
    await store.appendDoc({ ...base, docId: 'd2', candidateId: 'c_2', docType: 'license' });
    assert.equal((await store.listAllDocs()).length, 2);
    assert.equal((await store.listDocs('c_1')).length, 1);
    assert.equal((await store.listDocs('c_9')).length, 0);
  });
});

describe('reactivation distribution columns (R–T)', () => {
  const READY_RECORD: ReactivationRecord = {
    reactivationId: 're_877614_ab12cd34',
    riderCode: '877614',
    fullName: 'طيار تجريبي',
    phone: '01011111111',
    governorate: 'الإسكندرية',
    zone: 'Alexandria',
    status: 'مُعاد تفعيله',
    reactivatedAtIso: '2026-11-30T10:00:00.000Z',
    confirmedByUserId: 'WA-023',
    equipmentReissued: true,
    equipmentNote: '',
    createdAtIso: '2026-11-30T10:00:00.000Z',
    lectureDateIso: '2026-11-29',
    lectureAttendance: 'حاضر',
    lectureAbsenceReason: '',
    activationDateIso: '2026-11-30',
    activationConfirmed: true,
    distributedSupervisorCode: '',
    distributedByUserId: '',
    distributedAtIso: '',
  };

  it('headers are 20 columns, distribution last (R–T)', () => {
    assert.equal(V2_REACTIVATION_HEADERS.length, 20);
    assert.deepEqual(V2_REACTIVATION_HEADERS.slice(17), [
      'distributedSupervisorCode',
      'distributedByUserId',
      'distributedAtIso',
    ]);
  });

  it('toRow/fromRow round-trips the distribution assignment', () => {
    const assigned: ReactivationRecord = {
      ...READY_RECORD,
      distributedSupervisorCode: 'WA-001',
      distributedByUserId: 'WA-023',
      distributedAtIso: '2026-12-01T00:50:00.000Z',
    };
    const row = reactivationToRow(assigned);
    assert.equal(row.length, 20);
    assert.equal(row[17], 'WA-001');
    assert.equal(row[18], 'WA-023');
    assert.equal(row[19], '2026-12-01T00:50:00.000Z');
    assert.deepEqual(reactivationFromRow(row), assigned);
  });

  it('old rows (17 cols) parse with empty distribution fields', () => {
    const oldRow = reactivationToRow(READY_RECORD).slice(0, 17);
    const parsed = reactivationFromRow(oldRow);
    assert.equal(parsed?.distributedSupervisorCode, '');
    assert.equal(parsed?.distributedByUserId, '');
    assert.equal(parsed?.distributedAtIso, '');
  });

  it('updateReactivationCells records the assignment on the record', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendReactivation(READY_RECORD);
    await store.updateReactivationCells(READY_RECORD.reactivationId, {
      17: 'WA-001',
      18: 'WA-023',
      19: '2026-12-01T00:50:00.000Z',
    });
    const [rec] = await store.listReactivations();
    assert.equal(rec.distributedSupervisorCode, 'WA-001');
    assert.equal(rec.distributedByUserId, 'WA-023');
    assert.equal(rec.distributedAtIso, '2026-12-01T00:50:00.000Z');
  });

  it('distributing an existing المناديب row updates supervisor + status only — contract survives, no duplicate', async () => {
    const store = new InMemoryRecruitmentV2Store();
    // The rider's OLD row (from his first hiring): another supervisor,
    // inactive, Part Time contract ending 2027-01-20.
    store.riderRows.push([
      '877614', 'طيار تجريبي', 'Alexandria', 'WA-009', 'المشرف القديم',
      '01011111111', '2026-01-20', 'غير نشط', 'Part Time', '2027-01-20',
    ]);
    const { buildRiderRow } = await import('./riders');
    const built = buildRiderRow({
      riderCode: '877614',
      fullName: 'طيار تجريبي',
      phone: '01011111111',
      zone: 'Alexandria',
      governorate: 'الإسكندرية',
      supervisorCode: 'WA-001',
      supervisorName: 'المشرف الأول',
      activationDateIso: '2026-11-30',
    });
    assert.equal(built.ok, true);
    if (!built.ok) return;
    const res = await store.upsertRiderRow(built.row);
    assert.deepEqual(res, { created: false, sheetRow: 2 });
    assert.equal(store.riderRows.length, 1);
    assert.equal(store.riderRows[0][3], 'WA-001');
    assert.equal(store.riderRows[0][4], 'المشرف الأول');
    assert.equal(store.riderRows[0][7], 'نشط');
    // Creation-time columns are NOT clobbered by the re-distribution.
    assert.equal(store.riderRows[0][1], 'طيار تجريبي');
    assert.equal(store.riderRows[0][6], '2026-01-20');
    assert.equal(store.riderRows[0][8], 'Part Time');
    assert.equal(store.riderRows[0][9], '2027-01-20');
  });
});
