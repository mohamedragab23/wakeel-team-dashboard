/**
 * Recruitment V2 — documents (Drive upload + checklist building).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildChecklistFromDocs,
  buildDocumentPhotoFileName,
  docFromRow,
  docToRow,
  uploadDocumentPhoto,
  type CandidateDoc,
  type DriveUploadClient,
} from './documents';
import { missingPapers, papersComplete } from './papers';

const doc = (over: Partial<CandidateDoc> = {}): CandidateDoc => ({
  docId: 'doc_1',
  candidateId: 'c_1',
  docType: 'id_card',
  driveFileId: 'file_id',
  driveFileName: 'DOC-c_1-id_card.jpg',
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
    assert.equal(docFromRow(['', 'c_1', 'id_card']), null);
    assert.equal(docFromRow(['doc_1', '', 'id_card']), null);
    assert.equal(docFromRow([]), null);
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
        docType: 'id_card',
        folderId: 'folder_test',
      },
      fakeDriveClient('drive_file_9')
    );
    assert.equal(res.fileId, 'drive_file_9');
    assert.equal(res.folderId, 'folder_test');
    assert.match(res.fileName, /^DOC-c_1-id_card-.*\.jpg$/);
  });
  it('rejects empty buffers and non-image mime types', async () => {
    await assert.rejects(
      uploadDocumentPhoto(
        { buffer: Buffer.from(''), mimeType: 'image/jpeg', candidateId: 'c_1', docType: 'id_card' },
        fakeDriveClient()
      )
    );
    await assert.rejects(
      uploadDocumentPhoto(
        { buffer: Buffer.from('x'), mimeType: 'application/pdf', candidateId: 'c_1', docType: 'id_card' },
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
        { buffer: Buffer.from('x'), mimeType: 'image/jpeg', candidateId: 'c_1', docType: 'id_card' },
        failing
      ),
      /مستندات المرشحين.*Editor/
    );
  });
});

describe('buildChecklistFromDocs', () => {
  it('builds a complete checklist incl. two amanah receipts', () => {
    const docs = [
      doc({ docType: 'id_card' }),
      doc({ docId: 'd2', docType: 'license', driveFileId: 'f_lic' }),
      doc({ docId: 'd3', docType: 'uniform_selfie', driveFileId: 'f_self' }),
      doc({ docId: 'd4', docType: 'white_background_photo', driveFileId: 'f_white' }),
      doc({ docId: 'd5', docType: 'insurance_declaration', driveFileId: 'f_ins', familyContactsCount: 2 }),
      doc({ docId: 'd6', docType: 'receipt', driveFileId: 'f_r1', amountEgp: 10000, dateIso: '2026-11-25' }),
      doc({ docId: 'd7', docType: 'receipt', driveFileId: 'f_r2', amountEgp: 10000, dateIso: '2026-11-26' }),
      doc({ docId: 'd8', docType: 'nda_pledge', driveFileId: 'f_nda' }),
    ];
    const checklist = buildChecklistFromDocs(docs);
    assert.equal(papersComplete(checklist), true);
    assert.deepEqual(missingPapers(checklist), []);
  });
  it('one receipt only is incomplete (two amanah receipts required)', () => {
    const docs = [
      doc({ docType: 'id_card' }),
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
