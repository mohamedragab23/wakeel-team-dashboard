/**
 * Recruitment V2 — papersStatus (col 56, BE) writer (Fix 5).
 * Uses InMemoryRecruitmentV2Store: docs appended via the store, then
 * computeAndWritePapersStatus must flip the candidate row's col 56 to
 * 'complete' when the checklist is complete and 'incomplete' otherwise.
 * No real data, no network.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeAndWritePapersStatus,
  computePapersStatusForRow,
} from './papersStatus';
import { CANDIDATE_V2_COLS, InMemoryRecruitmentV2Store } from './store';
import type { CandidateDoc } from './documents';

const PAPERS_COL = CANDIDATE_V2_COLS.papersStatus; // 56 (BE)
const VEHICLE_PLAN_COL = CANDIDATE_V2_COLS.vehiclePlan; // 57

/** A raw 58-column candidate row (only the cols this module reads matter). */
function candidateRow(id: string, vehicleType = 'عجلة', vehiclePlan = 'عجلة'): string[] {
  const row = Array<string>(58).fill('');
  row[0] = id;
  row[22] = vehicleType;
  row[57] = vehiclePlan;
  return row;
}

function mkDoc(over: Partial<CandidateDoc> & { docId: string; docType: CandidateDoc['docType'] }): CandidateDoc {
  return {
    candidateId: 'c_1',
    driveFileId: `file_${over.docId}`,
    driveFileName: `DOC-c_1-${over.docType}.jpg`,
    uploadedBy: 'mgr_alex',
    uploadedAt: '2026-11-30T10:00:00.000Z',
    amountEgp: null,
    dateIso: '',
    familyContactsCount: null,
    ...over,
  };
}

/**
 * A complete checklist for a BICYCLE rider (no license needed): 9 docs.
 * `familyContactsCount` on the insurance doc defaults to 2; pass 1 to
 * simulate the stored count being short.
 */
function fullBicycleDocs(familyContactsCount = 2): CandidateDoc[] {
  return [
    mkDoc({ docId: 'd_id_f', docType: 'id_card_front' }),
    mkDoc({ docId: 'd_id_b', docType: 'id_card_back' }),
    mkDoc({ docId: 'd_self', docType: 'uniform_selfie' }),
    mkDoc({ docId: 'd_white', docType: 'white_background_photo' }),
    mkDoc({ docId: 'd_ins', docType: 'insurance_declaration', familyContactsCount }),
    mkDoc({ docId: 'd_r1', docType: 'receipt', amountEgp: 10000, dateIso: '2026-11-25' }),
    mkDoc({ docId: 'd_r2', docType: 'receipt', amountEgp: 10000, dateIso: '2026-11-26' }),
    mkDoc({ docId: 'd_nda', docType: 'nda_pledge' }),
    mkDoc({ docId: 'd_soc', docType: 'social_media_papers' }),
  ];
}

async function rowOf(store: InMemoryRecruitmentV2Store, id: string): Promise<string[]> {
  const rows = await store.listCandidateRows();
  const row = rows.find((r) => String(r[0] ?? '') === id);
  assert.ok(row, `candidate row ${id} must exist`);
  return row;
}

describe('computeAndWritePapersStatus (Fix 5 — papersStatus col 56)', () => {
  it('writes incomplete to col 56 when the candidate has no docs', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendCandidateRow(candidateRow('c_1'));
    const status = await computeAndWritePapersStatus(store, 'c_1');
    assert.equal(status, 'incomplete');
    assert.equal((await rowOf(store, 'c_1'))[PAPERS_COL], 'incomplete');
  });

  it('flips col 56 to complete when the checklist is complete (bicycle rider, no license)', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendCandidateRow(candidateRow('c_1'));
    for (const d of fullBicycleDocs()) await store.appendDoc(d);
    const status = await computeAndWritePapersStatus(store, 'c_1');
    assert.equal(status, 'complete');
    assert.equal((await rowOf(store, 'c_1'))[PAPERS_COL], 'complete');
  });

  it('one receipt only stays incomplete (exactly two 10,000 EGP amanah receipts required)', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendCandidateRow(candidateRow('c_1'));
    const docs = fullBicycleDocs().filter((d) => d.docId !== 'd_r2');
    for (const d of docs) await store.appendDoc(d);
    assert.equal(await computeAndWritePapersStatus(store, 'c_1'), 'incomplete');
    assert.equal((await rowOf(store, 'c_1'))[PAPERS_COL], 'incomplete');
  });

  it('a motorcycle rider without a license stays incomplete until both license sides are added', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendCandidateRow(candidateRow('c_1', 'موتوسيكل', 'موتوسيكل'));
    for (const d of fullBicycleDocs()) await store.appendDoc(d);
    assert.equal(await computeAndWritePapersStatus(store, 'c_1'), 'incomplete');
    await store.appendDoc(mkDoc({ docId: 'd_lic_f', docType: 'license_front' }));
    assert.equal(await computeAndWritePapersStatus(store, 'c_1'), 'incomplete');
    await store.appendDoc(mkDoc({ docId: 'd_lic_b', docType: 'license_back' }));
    assert.equal(await computeAndWritePapersStatus(store, 'c_1'), 'complete');
    assert.equal((await rowOf(store, 'c_1'))[PAPERS_COL], 'complete');
  });

  it('the live family-contacts count wins over the stored count on the insurance doc', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendCandidateRow(candidateRow('c_1'));
    // Stored count is 1 (short) — but the contacts tab has 2 live.
    for (const d of fullBicycleDocs(1)) await store.appendDoc(d);
    assert.equal(await computeAndWritePapersStatus(store, 'c_1'), 'incomplete');
    assert.equal(await computeAndWritePapersStatus(store, 'c_1', 2), 'complete');
    assert.equal((await rowOf(store, 'c_1'))[PAPERS_COL], 'complete');
    // Live count 1 still means incomplete.
    assert.equal(await computeAndWritePapersStatus(store, 'c_1', 1), 'incomplete');
    // Live count 0 / undefined falls back to the stored count (1 → incomplete).
    assert.equal(await computeAndWritePapersStatus(store, 'c_1', 0), 'incomplete');
    assert.equal(await computeAndWritePapersStatus(store, 'c_1', undefined), 'incomplete');
  });

  it('the vehicle plan (col 57) decides the license rule, like the lectures gate', async () => {
    const store = new InMemoryRecruitmentV2Store();
    // Rent plan: no license needed even with a motorcycle legacy vehicleType.
    const row = candidateRow('c_1', 'موتوسيكل', 'معهوش وعايز يأجر');
    await store.appendCandidateRow(row);
    for (const d of fullBicycleDocs()) await store.appendDoc(d);
    assert.equal(await computeAndWritePapersStatus(store, 'c_1'), 'complete');
    // Same docs, motorcycle plan: license missing → incomplete.
    await store.updateCandidateCells('c_1', { [VEHICLE_PLAN_COL]: 'موتوسيكل' });
    assert.equal(await computeAndWritePapersStatus(store, 'c_1'), 'incomplete');
  });

  it('throws for an unknown candidate (nothing is written)', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendCandidateRow(candidateRow('c_1'));
    await assert.rejects(computeAndWritePapersStatus(store, 'c_missing'), /المرشح غير موجود/);
  });
});

describe('computePapersStatusForRow (pure — used by the lectures register)', () => {
  it('computes the status without writing col 56', async () => {
    const store = new InMemoryRecruitmentV2Store();
    await store.appendCandidateRow(candidateRow('c_1'));
    for (const d of fullBicycleDocs()) await store.appendDoc(d);
    const docs = await store.listDocs('c_1');
    const row = await rowOf(store, 'c_1');
    assert.equal(computePapersStatusForRow(row, docs), 'complete');
    // Pure: col 56 untouched.
    assert.equal((await rowOf(store, 'c_1'))[PAPERS_COL], '');
    assert.equal(computePapersStatusForRow(row, []), 'incomplete');
  });
});
