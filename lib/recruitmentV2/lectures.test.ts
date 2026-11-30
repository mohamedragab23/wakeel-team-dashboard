/**
 * Recruitment V2 — lecture registration + attendance (pure, Phase 3).
 * Papers-before-lecture gate, no Friday, attendance needs a reason when absent.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { registerLecture, confirmLectureAttendance } from './lectures';
import type { PapersChecklist } from './papers';

const MOHAMED = 'admin';

const REF = { driveFileId: 'drive_file_1' };
const RECEIPT = {
  kind: 'receipt_10000_amanah',
  amountEgp: 10000,
  dateIso: '2026-11-28',
  photoDriveFileId: 'drive_receipt_1',
};

function fullChecklist(): PapersChecklist {
  return {
    idCard: REF,
    license: REF,
    uniformSelfie: REF,
    whiteBackgroundPhoto: REF,
    insuranceDeclaration: { ...REF, familyContactsCount: 2 },
    receipts: [RECEIPT, { ...RECEIPT, photoDriveFileId: 'drive_receipt_2' }],
    ndaPledge: REF,
  };
}

function incompleteChecklist(): PapersChecklist {
  return { ...fullChecklist(), license: null, receipts: [] };
}

describe('registerLecture', () => {
  it('registers when papers are complete', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05', // Saturday
      checklist: fullChecklist(),
      mohamedUserId: MOHAMED,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.lecture.exceptionApplied, false);
    assert.deepEqual(res.lecture.missingPapers, []);
  });
  it('refuses a Friday lecture', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-04', // Friday
      checklist: fullChecklist(),
      mohamedUserId: MOHAMED,
    });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.match(res.error, /جمعة/);
  });
  it('refuses incomplete papers without a Mohamed exception', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      checklist: incompleteChecklist(),
      mohamedUserId: MOHAMED,
    });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.match(res.error, /غير مكتمل/);
    assert.match(res.error, /رخصة/);
  });
  it('allows incomplete papers with a valid Mohamed exception', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      checklist: incompleteChecklist(),
      exception: { grantedByUserId: MOHAMED, reason: 'الرخصة في التجديد' },
      mohamedUserId: MOHAMED,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.lecture.exceptionApplied, true);
  });
  it('rejects an exception from anyone but Mohamed', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      checklist: incompleteChecklist(),
      exception: { grantedByUserId: 'WA-023', reason: 'مشرف التعيينات سمح' },
      mohamedUserId: MOHAMED,
    });
    assert.equal(res.ok, false);
  });
});

describe('confirmLectureAttendance', () => {
  it('confirms attendance for a valid lecture date', () => {
    const res = confirmLectureAttendance({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      attended: true,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.attendance.attended, true);
    assert.equal(res.attendance.absenceReason, null);
  });
  it('refuses attendance on a Friday', () => {
    const res = confirmLectureAttendance({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-04',
      attended: true,
    });
    assert.equal(res.ok, false);
  });
  it('records absence only with a reason', () => {
    const noReason = confirmLectureAttendance({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      attended: false,
    });
    assert.equal(noReason.ok, false);
    const withReason = confirmLectureAttendance({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      attended: false,
      absenceReason: 'ظرف عائلي طارئ',
    });
    assert.equal(withReason.ok, true);
    if (!withReason.ok) return;
    assert.equal(withReason.attendance.absenceReason, 'ظرف عائلي طارئ');
  });
});
