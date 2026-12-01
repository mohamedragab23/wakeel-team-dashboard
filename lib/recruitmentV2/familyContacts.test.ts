/**
 * Recruitment V2 — family contacts view (Phase 4).
 *
 * Read-only display model for the normal rider search. The states are
 * explicit: `recorded` (contacts found), `not_recorded` (none — with the
 * reason), and `mismatch` when the insurance declaration says contacts
 * were recorded but the contacts tab is empty.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildFamilyContactsView } from './familyContacts';
import type { CandidateContact } from '@/lib/recruitment/types';
import type { CandidateDoc } from './documents';

function contact(over: Partial<CandidateContact>): CandidateContact {
  return {
    contactId: 'ct_1',
    candidateId: 'cand_1',
    name: 'أحمد محمد',
    relationship: 'أب',
    relationshipOther: '',
    phone: '01011111111',
    active: true,
    createdAt: '2026-11-26T10:00:00.000Z',
    createdBy: 'WA-023',
    ...over,
  };
}

function insuranceDoc(count: number | null): CandidateDoc {
  return {
    docId: 'doc_ins_1',
    candidateId: 'cand_1',
    docType: 'insurance_declaration',
    driveFileId: 'file_ins',
    driveFileName: 'insurance.jpg',
    uploadedBy: 'WA-023',
    uploadedAt: '2026-11-26T10:00:00.000Z',
    amountEgp: null,
    dateIso: '',
    familyContactsCount: count,
  };
}

describe('buildFamilyContactsView', () => {
  it('recorded: lists the contacts with the insurance source label', () => {
    const v = buildFamilyContactsView({
      riderCode: '652049',
      candidateId: 'cand_1',
      contacts: [
        contact({}),
        contact({ contactId: 'ct_2', name: 'فاطمة علي', relationship: 'أم', phone: '01022222222' }),
      ],
      insuranceDocs: [insuranceDoc(2)],
    });
    assert.equal(v.status, 'recorded');
    assert.equal(v.contacts.length, 2);
    assert.equal(v.contacts[0].name, 'أحمد محمد');
    assert.equal(v.contacts[0].relationship, 'أب');
    assert.equal(v.candidateFound, true);
    assert.equal(v.insuranceDeclaration.present, true);
    assert.equal(v.insuranceDeclaration.familyContactsCount, 2);
    assert.equal(v.mismatch, false);
    assert.match(v.sourceLabel, /إقرار التأمين/);
    assert.match(v.noteAr, /للقراءة فقط/);
  });

  it('not_recorded: no candidate file linked to the rider code', () => {
    const v = buildFamilyContactsView({
      riderCode: '652049',
      candidateId: null,
      contacts: [],
      insuranceDocs: [],
    });
    assert.equal(v.status, 'not_recorded');
    assert.equal(v.contacts.length, 0);
    assert.equal(v.candidateFound, false);
    assert.equal(v.mismatch, false);
    assert.match(v.noteAr, /لا يوجد ملف مرشح/);
  });

  it('not_recorded: candidate file exists but no active contacts', () => {
    const v = buildFamilyContactsView({
      riderCode: '652049',
      candidateId: 'cand_1',
      contacts: [],
      insuranceDocs: [],
    });
    assert.equal(v.status, 'not_recorded');
    assert.equal(v.candidateFound, true);
    assert.equal(v.insuranceDeclaration.present, false);
    assert.match(v.noteAr, /مفيش أي جهة اتصال نشطة/);
  });

  it('mismatch: insurance doc says 2 contacts but the contacts tab is empty', () => {
    const v = buildFamilyContactsView({
      riderCode: '652049',
      candidateId: 'cand_1',
      contacts: [],
      insuranceDocs: [insuranceDoc(2)],
    });
    assert.equal(v.status, 'not_recorded');
    assert.equal(v.mismatch, true);
    assert.match(v.noteAr, /عدم تطابق/);
  });

  it('latest insurance doc wins for the recorded count', () => {
    const v = buildFamilyContactsView({
      riderCode: '652049',
      candidateId: 'cand_1',
      contacts: [contact({})],
      insuranceDocs: [
        insuranceDoc(1),
        { ...insuranceDoc(3), docId: 'doc_ins_2', uploadedAt: '2026-11-27T10:00:00.000Z' },
      ],
    });
    assert.equal(v.insuranceDeclaration.familyContactsCount, 3);
    assert.equal(v.mismatch, false);
  });
});
