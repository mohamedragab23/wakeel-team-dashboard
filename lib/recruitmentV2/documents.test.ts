/**
 * Recruitment V2 — documents (Drive upload + checklist building).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildChecklistFromDocs,
  buildDocumentPhotoFileName,
  confirmDocPersisted,
  docFromRow,
  docToRow,
  isDocPersisted,
  normalizePhoneDigits,
  searchCandidatesForDocuments,
  uploadDocumentPhoto,
  type CandidateDoc,
  type DriveUploadClient,
} from './documents';
import { missingPapers, papersComplete } from './papers';

const doc = (over: Partial<CandidateDoc> = {}): CandidateDoc => ({
  docId: 'doc_1',
  candidateId: 'c_1',
  docType: 'id_card_front',
  driveFileId: 'file_id',
  driveFileName: 'DOC-c_1-id_card_front.jpg',
  uploadedBy: 'mgr_alex',
  uploadedAt: '2026-11-30T10:00:00.000Z',
  amountEgp: null,
  dateIso: '',
  familyContactsCount: null,
  ...over,
});

function fakeDriveClient(fileId = 'drive_file_1'): DriveUploadClient {
  return {
    files: {
      create: async () => ({ data: { id: fileId, webViewLink: `https://drive.example/${fileId}` } }),
    },
  };
}

/** Fake client that records the parents (folder) of the last upload. */
function capturingDriveClient(): DriveUploadClient & { lastParents: string[] | undefined } {
  const client: DriveUploadClient & { lastParents: string[] | undefined } = {
    lastParents: undefined,
    files: {
      create: async (params) => {
        client.lastParents = params.requestBody.parents;
        return { data: { id: 'drive_file_1', webViewLink: 'https://drive.example/drive_file_1' } };
      },
    },
  };
  return client;
}

const DOCUMENTS_FOLDER_DEFAULT = '1gI49sZuhpNnqrV_DHveffgpx8pC3Vk9u';

describe('docToRow / docFromRow', () => {
  it('round-trips a receipt doc with amount and date', () => {
    const d = doc({
      docId: 'doc_r1',
      docType: 'receipt',
      driveFileId: 'f_r1',
      amountEgp: 10000,
      dateIso: '2026-11-25',
    });
    const back = docFromRow(docToRow(d));
    assert.equal(back?.docId, 'doc_r1');
    assert.equal(back?.amountEgp, 10000);
    assert.equal(back?.dateIso, '2026-11-25');
  });
  it('returns null for a row without docId / candidateId / docType', () => {
    assert.equal(docFromRow(['', 'c_1', 'id_card_front']), null);
    assert.equal(docFromRow(['doc_1', '', 'id_card_front']), null);
    assert.equal(docFromRow([]), null);
  });
  it('normalizes legacy id_card / license rows to the front side (P1-6 compat)', () => {
    const legacyId = docFromRow(docToRow(doc({ docType: 'id_card' as never })));
    assert.equal(legacyId?.docType, 'id_card_front');
    const legacyLic = docFromRow(docToRow(doc({ docType: 'license' as never })));
    assert.equal(legacyLic?.docType, 'license_front');
  });
});

describe('uploadDocumentPhoto', () => {
  it('uploads with a fake client and returns the file id', async () => {
    const res = await uploadDocumentPhoto(
      {
        buffer: Buffer.from('fake-image-bytes'),
        mimeType: 'image/jpeg',
        originalName: 'id.jpg',
        candidateId: 'c_1',
        docType: 'id_card_front',
        folderId: 'folder_test',
      },
      fakeDriveClient('drive_file_9')
    );
    assert.equal(res.fileId, 'drive_file_9');
    assert.equal(res.folderId, 'folder_test');
    assert.match(res.fileName, /^DOC-c_1-id_card_front-.*\.jpg$/);
  });
  it('rejects empty buffers and non-image mime types', async () => {
    await assert.rejects(
      uploadDocumentPhoto(
        { buffer: Buffer.from(''), mimeType: 'image/jpeg', candidateId: 'c_1', docType: 'id_card_front' },
        fakeDriveClient()
      )
    );
    await assert.rejects(
      uploadDocumentPhoto(
        { buffer: Buffer.from('x'), mimeType: 'application/pdf', candidateId: 'c_1', docType: 'id_card_front' },
        fakeDriveClient()
      )
    );
  });
  it('turns a Drive 403 into a clear Arabic sharing message', async () => {
    const failing: DriveUploadClient = {
      files: {
        create: async () => {
          throw new Error('Request failed with status code 403');
        },
      },
    };
    await assert.rejects(
      uploadDocumentPhoto(
        { buffer: Buffer.from('x'), mimeType: 'image/jpeg', candidateId: 'c_1', docType: 'id_card_front' },
        failing
      ),
      /مستندات المرشحين.*Editor/
    );
  });
});

describe('documents folder — RECRUITMENT_DOCUMENTS_FOLDER_ID env override (A)', () => {
  const ENV_KEY = 'RECRUITMENT_DOCUMENTS_FOLDER_ID';
  const prev = process.env[ENV_KEY];

  it('the env var wins over the confirmed default folder', async () => {
    process.env[ENV_KEY] = 'shared_drive_folder_new';
    try {
      const client = capturingDriveClient();
      const res = await uploadDocumentPhoto(
        { buffer: Buffer.from('x'), mimeType: 'image/jpeg', candidateId: 'c_1', docType: 'id_card_front' },
        client
      );
      assert.deepEqual(client.lastParents, ['shared_drive_folder_new']);
      assert.equal(res.folderId, 'shared_drive_folder_new');
    } finally {
      if (prev === undefined) delete process.env[ENV_KEY];
      else process.env[ENV_KEY] = prev;
    }
  });
  it('falls back to the confirmed default folder when the env var is unset', async () => {
    delete process.env[ENV_KEY];
    try {
      const client = capturingDriveClient();
      const res = await uploadDocumentPhoto(
        { buffer: Buffer.from('x'), mimeType: 'image/jpeg', candidateId: 'c_1', docType: 'id_card_front' },
        client
      );
      assert.deepEqual(client.lastParents, [DOCUMENTS_FOLDER_DEFAULT]);
      assert.equal(res.folderId, DOCUMENTS_FOLDER_DEFAULT);
    } finally {
      if (prev === undefined) delete process.env[ENV_KEY];
      else process.env[ENV_KEY] = prev;
    }
  });
  it('a blank env var falls back to the default (same trim-or-default pattern as equipment)', async () => {
    process.env[ENV_KEY] = '   ';
    try {
      const client = capturingDriveClient();
      const res = await uploadDocumentPhoto(
        { buffer: Buffer.from('x'), mimeType: 'image/jpeg', candidateId: 'c_1', docType: 'id_card_front' },
        client
      );
      assert.equal(res.folderId, DOCUMENTS_FOLDER_DEFAULT);
    } finally {
      if (prev === undefined) delete process.env[ENV_KEY];
      else process.env[ENV_KEY] = prev;
    }
  });
  it('an explicit folderId on the call still wins over both', async () => {
    process.env[ENV_KEY] = 'shared_drive_folder_new';
    try {
      const client = capturingDriveClient();
      const res = await uploadDocumentPhoto(
        {
          buffer: Buffer.from('x'),
          mimeType: 'image/jpeg',
          candidateId: 'c_1',
          docType: 'id_card_front',
          folderId: 'folder_test',
        },
        client
      );
      assert.equal(res.folderId, 'folder_test');
    } finally {
      if (prev === undefined) delete process.env[ENV_KEY];
      else process.env[ENV_KEY] = prev;
    }
  });

describe('buildChecklistFromDocs', () => {
  it('builds a complete checklist incl. two amanah receipts', () => {
    const docs = [
      doc({ docType: 'id_card_front' }),
      doc({ docId: 'd1b', docType: 'id_card_back', driveFileId: 'f_id_b' }),
      doc({ docId: 'd2', docType: 'license_front', driveFileId: 'f_lic' }),
      doc({ docId: 'd2b', docType: 'license_back', driveFileId: 'f_lic_b' }),
      doc({ docId: 'd3', docType: 'uniform_selfie', driveFileId: 'f_self' }),
      doc({ docId: 'd4', docType: 'white_background_photo', driveFileId: 'f_white' }),
      doc({ docId: 'd5', docType: 'insurance_declaration', driveFileId: 'f_ins', familyContactsCount: 2 }),
      doc({ docId: 'd6', docType: 'receipt', driveFileId: 'f_r1', amountEgp: 10000, dateIso: '2026-11-25' }),
      doc({ docId: 'd7', docType: 'receipt', driveFileId: 'f_r2', amountEgp: 10000, dateIso: '2026-11-26' }),
      doc({ docId: 'd8', docType: 'nda_pledge', driveFileId: 'f_nda' }),
      doc({ docId: 'd9', docType: 'social_media_papers', driveFileId: 'f_soc' }),
    ];
    const checklist = buildChecklistFromDocs(docs);
    assert.equal(papersComplete(checklist), true);
    assert.deepEqual(missingPapers(checklist), []);
  });
  it('legacy id_card / license docs count as the front side only (P1-6 compat)', () => {
    const docs = [
      doc({ docType: 'id_card' as never }),
      doc({ docId: 'd2', docType: 'license' as never, driveFileId: 'f_lic' }),
      doc({ docId: 'd1b', docType: 'id_card_back', driveFileId: 'f_id_b' }),
      doc({ docId: 'd2b', docType: 'license_back', driveFileId: 'f_lic_b' }),
      doc({ docId: 'd3', docType: 'uniform_selfie', driveFileId: 'f_self' }),
      doc({ docId: 'd4', docType: 'white_background_photo', driveFileId: 'f_white' }),
      doc({ docId: 'd5', docType: 'insurance_declaration', driveFileId: 'f_ins', familyContactsCount: 2 }),
      doc({ docId: 'd6', docType: 'receipt', driveFileId: 'f_r1', amountEgp: 10000, dateIso: '2026-11-25' }),
      doc({ docId: 'd7', docType: 'receipt', driveFileId: 'f_r2', amountEgp: 10000, dateIso: '2026-11-26' }),
      doc({ docId: 'd8', docType: 'nda_pledge', driveFileId: 'f_nda' }),
      doc({ docId: 'd9', docType: 'social_media_papers', driveFileId: 'f_soc' }),
    ];
    assert.equal(papersComplete(buildChecklistFromDocs(docs)), true);
  });
  it('a legacy id_card alone still misses the back side', () => {
    const docs = [doc({ docType: 'id_card' as never })];
    const missing = missingPapers(buildChecklistFromDocs(docs));
    assert.ok(missing.includes('id_card_back'));
    assert.ok(!missing.includes('id_card_front'));
  });
  it('a bicycle rider reaches papers complete without any license doc', () => {
    const docs = [
      doc({ docType: 'id_card_front' }),
      doc({ docId: 'd1b', docType: 'id_card_back', driveFileId: 'f_id_b' }),
      doc({ docId: 'd3', docType: 'uniform_selfie', driveFileId: 'f_self' }),
      doc({ docId: 'd4', docType: 'white_background_photo', driveFileId: 'f_white' }),
      doc({ docId: 'd5', docType: 'insurance_declaration', driveFileId: 'f_ins', familyContactsCount: 2 }),
      doc({ docId: 'd6', docType: 'receipt', driveFileId: 'f_r1', amountEgp: 10000, dateIso: '2026-11-25' }),
      doc({ docId: 'd7', docType: 'receipt', driveFileId: 'f_r2', amountEgp: 10000, dateIso: '2026-11-26' }),
      doc({ docId: 'd8', docType: 'nda_pledge', driveFileId: 'f_nda' }),
      doc({ docId: 'd9', docType: 'social_media_papers', driveFileId: 'f_soc' }),
    ];
    const checklist = buildChecklistFromDocs(docs);
    assert.equal(papersComplete(checklist, 'عجلة'), true);
    assert.deepEqual(missingPapers(checklist, 'عجلة'), []);
    // Same docs, motorcycle rider: the license is still missing.
    assert.ok(missingPapers(checklist, 'موتوسيكل').includes('license_front'));
    assert.ok(missingPapers(checklist, 'موتوسيكل').includes('license_back'));
  });
  it('one receipt only is incomplete (two amanah receipts required)', () => {
    const docs = [
      doc({ docType: 'id_card_front' }),
      doc({ docId: 'd6', docType: 'receipt', driveFileId: 'f_r1', amountEgp: 10000, dateIso: '2026-11-25' }),
    ];
    const checklist = buildChecklistFromDocs(docs);
    assert.equal(papersComplete(checklist), false);
    assert.ok(missingPapers(checklist).includes('receipt'));
  });
  it('insurance without 2 family contacts is missing (live count wins)', () => {
    const docs = [
      doc({ docId: 'd5', docType: 'insurance_declaration', driveFileId: 'f_ins', familyContactsCount: 1 }),
    ];
    assert.ok(missingPapers(buildChecklistFromDocs(docs, 1)).includes('insurance_declaration'));
    assert.ok(!missingPapers(buildChecklistFromDocs(docs, 2)).includes('insurance_declaration'));
  });
});

describe('searchCandidatesForDocuments (P2-14: name/phone search)', () => {
  // Candidate-row layout: col 0 id, 1 fullName, 2 phone, 24 governorate.
  const row = (id: string, name: string, phone: string, gov: string): string[] => {
    const r = Array<string>(25).fill('');
    r[0] = id;
    r[1] = name;
    r[2] = phone;
    r[24] = gov;
    return r;
  };
  const rows = [
    row('c_1', 'أحمد محمد علي', '01012345678', 'الإسكندرية'),
    row('c_2', 'محمود سعيد', '01198765432', 'القاهرة'),
    row('c_3', 'أحمد حسن', '01500001111', 'المنصورة'),
    row('c_4', 'سارة أحمد', '01099998888', 'القاهرة'),
  ];
  const all = () => true;

  it('matches by name substring, hamza-insensitive', () => {
    const hits = searchCandidatesForDocuments(rows, 'احمد', all);
    assert.deepEqual(hits.map((h) => h.candidateId), ['c_1', 'c_3', 'c_4']);
    assert.equal(hits[0].fullName, 'أحمد محمد علي');
    assert.equal(hits[0].phone, '01012345678');
  });
  it('matches by phone digit substring (spaces/dashes/Arabic digits ignored)', () => {
    assert.deepEqual(searchCandidatesForDocuments(rows, '011 9876', all).map((h) => h.candidateId), ['c_2']);
    assert.deepEqual(searchCandidatesForDocuments(rows, '٠١٠٩٩٩٩', all).map((h) => h.candidateId), ['c_4']);
    assert.equal(normalizePhoneDigits('٠١٠١-٢٣٤'), '0101234');
  });
  it('needs at least 4 phone digits — short queries do not match every phone', () => {
    assert.deepEqual(searchCandidatesForDocuments(rows, '010', all), []);
  });
  it('returns nothing for an empty query or no match', () => {
    assert.deepEqual(searchCandidatesForDocuments(rows, '   ', all), []);
    assert.deepEqual(searchCandidatesForDocuments(rows, 'xyz', all), []);
  });
  it('respects the scope predicate (manager sees only his governorate)', () => {
    const alexOnly = (g: string) => g === 'الإسكندرية';
    assert.deepEqual(searchCandidatesForDocuments(rows, 'احمد', alexOnly).map((h) => h.candidateId), ['c_1']);
  });
  it('skips rows without a candidateId', () => {
    const withBlank = [...rows, row('', 'أحمد محمد', '01000000000', 'الإسكندرية')];
    assert.equal(searchCandidatesForDocuments(withBlank, 'احمد محمد', all).length, 1);
  });
});
});

describe('isDocPersisted / confirmDocPersisted (Fix 4 — false upload success)', () => {
  /**
   * Fake docs store. When dropAppends is true, appendDoc resolves
   * successfully but stores nothing — the silent failure the 2026-12-01
   * walkthrough proved (first social-media upload said «تم رفع المستند.»
   * but saved nothing; only the retry persisted).
   */
  class FakeDocsStore {
    docs: CandidateDoc[] = [];
    constructor(private readonly dropAppends = false) {}
    async listDocs(candidateId: string): Promise<CandidateDoc[]> {
      return this.docs.filter((d) => d.candidateId === candidateId);
    }
    async appendDoc(d: CandidateDoc): Promise<void> {
      if (!this.dropAppends) this.docs.push(d);
    }
  }

  it('isDocPersisted finds the docId only when it is in the re-read list', () => {
    const docs = [
      doc({ docId: 'doc_1' }),
      doc({ docId: 'doc_2', docType: 'receipt' }),
    ];
    assert.equal(isDocPersisted(docs, 'doc_1'), true);
    assert.equal(isDocPersisted(docs, 'doc_2'), true);
    assert.equal(isDocPersisted(docs, 'doc_missing'), false);
    assert.equal(isDocPersisted([], 'doc_1'), false);
    assert.equal(isDocPersisted(docs, ''), false);
    assert.equal(isDocPersisted(docs, '  doc_1  '), true);
  });

  it('confirmDocPersisted returns persisted:true + the fresh docs when the append landed', async () => {
    const store = new FakeDocsStore(false);
    const newDoc = doc({ docId: 'doc_new', docType: 'social_media_papers' });
    await store.appendDoc(newDoc);
    const confirmation = await confirmDocPersisted(store, 'c_1', newDoc.docId);
    assert.equal(confirmation.persisted, true);
    assert.equal(confirmation.docs.length, 1);
    assert.equal(confirmation.docs[0].docId, 'doc_new');
  });

  it('REGRESSION (walkthrough 2026-12-01): a store whose appendDoc drops the row makes the confirmation return false', async () => {
    const store = new FakeDocsStore(true);
    const newDoc = doc({ docId: 'doc_new', docType: 'social_media_papers' });
    // appendDoc resolves — no throw — exactly like the silent failure.
    await store.appendDoc(newDoc);
    const confirmation = await confirmDocPersisted(store, 'c_1', newDoc.docId);
    assert.equal(confirmation.persisted, false);
    assert.deepEqual(confirmation.docs, []);
  });

  it('the route flow (append → confirm) refuses success when the row did not land, and allows it when it did', async () => {
    // The documents POST returns 500 exactly when !confirmation.persisted.
    const dropping = new FakeDocsStore(true);
    const dropped = doc({ docId: 'doc_dropped', docType: 'social_media_papers' });
    await dropping.appendDoc(dropped);
    const failed = await confirmDocPersisted(dropping, 'c_1', dropped.docId);
    assert.equal(failed.persisted, false);
    assert.equal(failed.persisted ? 200 : 500, 500);

    const working = new FakeDocsStore(false);
    const saved = doc({ docId: 'doc_saved', docType: 'social_media_papers' });
    await working.appendDoc(saved);
    const ok = await confirmDocPersisted(working, 'c_1', saved.docId);
    assert.equal(ok.persisted, true);
    assert.equal(ok.persisted ? 200 : 500, 200);
    assert.equal(ok.docs.some((d) => d.docId === 'doc_saved'), true);
  });
});
