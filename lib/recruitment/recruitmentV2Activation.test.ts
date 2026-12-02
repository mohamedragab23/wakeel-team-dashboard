/**
 * P0-2 — legacy PUT activation: papers gate + import-tab rider-code match.
 * validateRecruitmentV2Activation is the async layer the PUT route calls
 * when V2 is ON. Tests use an in-memory store + a fake import-tab client:
 * no Google Sheets reads, no production writes.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateRecruitmentV2Activation } from './recruitmentV2';
import { defaultCandidateFields, type Candidate } from './types';
import { InMemoryRecruitmentV2Store } from '@/lib/recruitmentV2/store';
import type { CandidateDoc } from '@/lib/recruitmentV2/documents';
import type { PaperType } from '@/lib/recruitmentV2/papers';
import {
  ACTIVATED_RIDERS_IMPORT_TAB_TITLE,
} from '@/lib/recruitmentV2/config';
import type { TalabatSheetsClient } from '@/lib/recruitmentV2/talabatActivated';

function baseCandidate(partial: Partial<Candidate> = {}): Candidate {
  const fields = defaultCandidateFields(
    {
      fullName: 'أحمد محمد',
      phone: '01012345678',
      jobAd: 'test',
      ...partial,
    },
    'qa'
  );
  return { id: 'cand_test', ...fields, ...partial };
}

async function withRecruitmentV2Flag<T>(enabled: boolean, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.FEATURE_RECRUITMENT_V2_ENABLED;
  try {
    if (enabled) process.env.FEATURE_RECRUITMENT_V2_ENABLED = 'true';
    else delete process.env.FEATURE_RECRUITMENT_V2_ENABLED;
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.FEATURE_RECRUITMENT_V2_ENABLED;
    else process.env.FEATURE_RECRUITMENT_V2_ENABLED = prev;
  }
}

function doc(
  docId: string,
  docType: PaperType,
  extra: Partial<CandidateDoc> = {}
): CandidateDoc {
  return {
    docId,
    candidateId: 'cand_test',
    docType,
    driveFileId: `file_${docId}`,
    driveFileName: `${docId}.jpg`,
    uploadedBy: 'WA-023',
    uploadedAt: '2026-12-01T00:00:00.000Z',
    amountEgp: null,
    dateIso: '',
    familyContactsCount: null,
    ...extra,
  };
}

/** A complete papers checklist: every paper (front+back ID, front+back motorcycle licence) + 2× 10,000 amanah receipts + insurance with 2 contacts. */
function completeDocs(): CandidateDoc[] {
  return [
    doc('d1', 'id_card_front'),
    doc('d2', 'id_card_back'),
    doc('d3', 'license_front'),
    doc('d4', 'license_back'),
    doc('d5', 'uniform_selfie'),
    doc('d6', 'white_background_photo'),
    doc('d7', 'insurance_declaration', { familyContactsCount: 2 }),
    doc('d8', 'receipt', { amountEgp: 10000, dateIso: '2026-11-20' }),
    doc('d9', 'receipt', { amountEgp: 10000, dateIso: '2026-11-20' }),
    doc('d10', 'nda_pledge'),
    doc('d11', 'social_media_papers'),
  ];
}

function fakeImportClient(rows: unknown[][]): TalabatSheetsClient {
  return {
    spreadsheets: {
      get: async () => ({
        data: {
          sheets: [
            { properties: { sheetId: 1, title: ACTIVATED_RIDERS_IMPORT_TAB_TITLE } },
          ],
        },
      }),
      values: {
        get: async () => ({ data: { values: rows } }),
      },
    },
  };
}

const IMPORT_ROWS: unknown[][] = [
  ['كود الطيار', 'اسم الطيار', 'رقم الهاتف'],
  ['4875934', 'أحمد محمد', '01012345678'],
  ['4876850', 'محمود علي', '01599999999'],
];

/** Candidate ready for activation: attended lecture 2026-08-02 (Sunday). */
function activatable(partial: Partial<Candidate> = {}): Candidate {
  return baseCandidate({
    activationStatus: 'غير مفعل',
    activationConfirmed: 'غير مؤكد',
    lectureAttendance: 'حضر',
    lectureDate: '2026-08-02',
    lectureConfirmed: 'مؤكد',
    riderCode: '4875934',
    // Contacts exception waives the live contacts-sheet read (assertMinContacts
    // is pre-existing behavior, already covered elsewhere).
    contactsExceptionApproved: true,
    ...partial,
  });
}

describe('P0-2 — legacy PUT activation: papers gate + import-tab code match', () => {
  it('allows activation when papers are complete and the code matches the import tab', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const patch: Partial<Candidate> = {
        activationStatus: 'مفعل - تم القبول',
        activationDate: '2026-08-03',
      };
      const err = await validateRecruitmentV2Activation('cand_test', activatable(), patch, {
        store,
        importClient: fakeImportClient(IMPORT_ROWS),
      });
      assert.equal(err, null);
      assert.equal(patch.riderCode, '4875934');
    });
  });

  it('rejects activation when papers are incomplete, naming the missing papers', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(doc('d1', 'id_card'));
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        activatable(),
        { activationStatus: 'مفعل - تم القبول', activationDate: '2026-08-03' },
        { store, importClient: fakeImportClient(IMPORT_ROWS) }
      );
      assert.match(String(err), /الورق غير مكتمل/);
      assert.match(String(err), /صفحة المحاضرات/);
    });
  });

  it('rejects a hand-written rider code that does not match the import tab', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        activatable(),
        {
          activationStatus: 'مفعل - تم القبول',
          activationDate: '2026-08-03',
          riderCode: '1111111',
        },
        { store, importClient: fakeImportClient(IMPORT_ROWS) }
      );
      assert.match(String(err), /لا يطابق الكود المقروء من تاب الاستيراد/);
      assert.match(String(err), /4875934/);
    });
  });

  it('rejects activation when the rider is absent from the import tab (fail closed)', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        activatable({ fullName: 'اسم غير موجود', phone: '01000000000' }),
        { activationStatus: 'مفعل - تم القبول', activationDate: '2026-08-03' },
        { store, importClient: fakeImportClient(IMPORT_ROWS) }
      );
      assert.match(String(err), /تاب الاستيراد/);
    });
  });

  it('rejects activation with no rider code on the candidate', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        activatable({ riderCode: '' }),
        { activationStatus: 'مفعل - تم القبول', activationDate: '2026-08-03' },
        { store, importClient: fakeImportClient(IMPORT_ROWS) }
      );
      assert.match(String(err), /كود المندوب/);
    });
  });

  it('checks the import tab for a rider-code rewrite on an already-activated candidate', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      const activated = activatable({
        activationStatus: 'مفعل - تم القبول',
        activationConfirmed: 'مؤكد',
        activationDate: '2026-08-03',
      });
      // Rewrite to a code that is not in the import tab → rejected.
      const bad = await validateRecruitmentV2Activation('cand_test', activated, { riderCode: '9999999' }, {
        store,
        importClient: fakeImportClient(IMPORT_ROWS),
      });
      assert.match(String(bad), /لا يطابق الكود المقروء من تاب الاستيراد/);
      // Rewrite to the import-tab code (fixing a legacy wrong code) → allowed.
      const good = await validateRecruitmentV2Activation(
        'cand_test',
        { ...activated, riderCode: '0000000' },
        { riderCode: '4875934' },
        { store, importClient: fakeImportClient(IMPORT_ROWS) }
      );
      assert.equal(good, null);
    });
  });

  it('does not touch the store or the import tab for non-activation patches', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      const err = await validateRecruitmentV2Activation('cand_test', activatable(), {
        notes: 'ملاحظة',
      });
      assert.equal(err, null);
      assert.equal(store.docs.length, 0);
    });
  });

  it('is a no-op when the V2 flag is OFF', async () => {
    await withRecruitmentV2Flag(false, async () => {
      const store = new InMemoryRecruitmentV2Store();
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        activatable({ riderCode: '1111111' }),
        { activationStatus: 'مفعل - تم القبول', activationDate: '2026-08-03' },
        { store, importClient: fakeImportClient(IMPORT_ROWS) }
      );
      assert.equal(err, null);
    });
  });
});

describe('Legacy PUT lecture gate — papers + Friday (2026-12-02)', () => {
  const FRIDAY = '2026-12-04';
  const SUNDAY = '2026-12-06';

  /** Candidate who has not attended yet and has no lecture scheduled. */
  function awaitingLecture(partial: Partial<Candidate> = {}): Candidate {
    return baseCandidate({
      activationStatus: 'غير مفعل',
      activationConfirmed: 'غير مؤكد',
      lectureAttendance: 'لم يحضر',
      lectureDate: '',
      lecturePlannedDate: '',
      lectureConfirmed: 'غير مؤكد',
      riderCode: '',
      contactsExceptionApproved: false,
      ...partial,
    });
  }

  /** completeDocs but the insurance declaration has only 1 family contact. */
  function docsWithOneContact(): CandidateDoc[] {
    return completeDocs().map((d) =>
      d.docType === 'insurance_declaration' ? { ...d, familyContactsCount: 1 } : d
    );
  }

  it('allows marking attendance with complete papers on a non-Friday date', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture(),
        { lectureAttendance: 'حضر', lectureDate: SUNDAY },
        { store }
      );
      assert.equal(err, null);
    });
  });

  it('refuses marking attendance when papers are incomplete', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(doc('d1', 'id_card'));
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture(),
        { lectureAttendance: 'حضر', lectureDate: SUNDAY },
        { store }
      );
      assert.match(String(err), /الورق غير مكتمل/);
      assert.match(String(err), /صفحة المحاضرات/);
    });
  });

  it('refuses marking attendance on a Friday lecture date', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture(),
        { lectureAttendance: 'حضر', lectureDate: FRIDAY },
        { store }
      );
      assert.match(String(err), /لا توجد محاضرات يوم الجمعة/);
    });
  });

  it('allows marking attendance when the only gap is the contacts count and the admin exception is approved', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...docsWithOneContact());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture({ contactsExceptionApproved: true }),
        { lectureAttendance: 'حضر', lectureDate: SUNDAY },
        { store }
      );
      assert.equal(err, null);
    });
  });

  it('does not let the contacts exception waive other missing papers', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(doc('d1', 'id_card'));
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture({ contactsExceptionApproved: true }),
        { lectureAttendance: 'حضر', lectureDate: SUNDAY },
        { store }
      );
      assert.match(String(err), /الورق غير مكتمل/);
    });
  });

  it('does not let the contacts exception waive a missing insurance declaration', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs().filter((d) => d.docType !== 'insurance_declaration'));
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture({ contactsExceptionApproved: true }),
        { lectureAttendance: 'حضر', lectureDate: SUNDAY },
        { store }
      );
      assert.match(String(err), /الورق غير مكتمل/);
      assert.match(String(err), /التأمين/);
    });
  });

  it('refuses a planned lecture on Friday even with complete papers', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture(),
        { lecturePlannedDate: FRIDAY },
        { store }
      );
      assert.match(String(err), /لا توجد محاضرات يوم الجمعة/);
    });
  });

  it('allows a planned lecture on a non-Friday date with complete papers', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture(),
        { lecturePlannedDate: SUNDAY },
        { store }
      );
      assert.equal(err, null);
    });
  });

  it('refuses a planned lecture when papers are incomplete', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(doc('d1', 'id_card'));
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture(),
        { lecturePlannedDate: SUNDAY },
        { store }
      );
      assert.match(String(err), /الورق غير مكتمل/);
      assert.match(String(err), /صفحة المحاضرات/);
    });
  });

  it('checks Friday before papers for a planned lecture', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(doc('d1', 'id_card'));
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture(),
        { lecturePlannedDate: FRIDAY },
        { store }
      );
      assert.match(String(err), /لا توجد محاضرات يوم الجمعة/);
      assert.doesNotMatch(String(err), /الورق غير مكتمل/);
    });
  });

  it('refuses moving the attendance date itself to a Friday', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      store.docs.push(...completeDocs());
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        activatable(),
        { lectureDate: FRIDAY },
        { store }
      );
      assert.match(String(err), /لا توجد محاضرات يوم الجمعة/);
    });
  });

  it('does not gate a re-save that changes no lecture field', async () => {
    await withRecruitmentV2Flag(true, async () => {
      const store = new InMemoryRecruitmentV2Store();
      // No docs at all — the gate must not run for a no-op re-save.
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture({ lecturePlannedDate: SUNDAY }),
        { lecturePlannedDate: SUNDAY },
        { store }
      );
      assert.equal(err, null);
      assert.equal(store.docs.length, 0);
    });
  });

  it('is a no-op when the V2 flag is OFF', async () => {
    await withRecruitmentV2Flag(false, async () => {
      const store = new InMemoryRecruitmentV2Store();
      const err = await validateRecruitmentV2Activation(
        'cand_test',
        awaitingLecture(),
        { lecturePlannedDate: FRIDAY },
        { store }
      );
      assert.equal(err, null);
    });
  });
});
