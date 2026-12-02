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
    idCardFront: REF,
    idCardBack: REF,
    licenseFront: REF,
    licenseBack: REF,
    uniformSelfie: REF,
    whiteBackgroundPhoto: REF,
    insuranceDeclaration: { ...REF, familyContactsCount: 2 },
    receipts: [RECEIPT, { ...RECEIPT, photoDriveFileId: 'drive_receipt_2' }],
    ndaPledge: REF,
    socialMediaPapers: REF,
  };
}

function incompleteChecklist(): PapersChecklist {
  return { ...fullChecklist(), licenseFront: null, licenseBack: null, receipts: [] };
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
  it('registers a bicycle rider with no license (P1-6)', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05', // Saturday
      checklist: incompleteChecklist(),
      mohamedUserId: MOHAMED,
      vehicleType: 'عجلة',
    });
    // incompleteChecklist lacks the license AND the receipts — receipts
    // still block a bicycle rider; only the license is waived.
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.match(res.error, /إيصال/);
    assert.doesNotMatch(res.error, /رخصة/);
    const withReceipts = {
      ...incompleteChecklist(),
      receipts: [RECEIPT, { ...RECEIPT, photoDriveFileId: 'drive_receipt_2' }],
    };
    const ok = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      checklist: withReceipts,
      mohamedUserId: MOHAMED,
      vehicleType: 'عجلة',
    });
    assert.equal(ok.ok, true);
  });
  it('registers a rent/installments rider with no license (vehiclePlan)', () => {
    const withReceipts = {
      ...incompleteChecklist(),
      receipts: [RECEIPT, { ...RECEIPT, photoDriveFileId: 'drive_receipt_2' }],
    };
    // vehiclePlan 'معهوش وعايز يأجر' needs no license; vehicleType is
    // empty for no-vehicle riders, so the plan alone must waive it.
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05', // Saturday
      checklist: withReceipts,
      mohamedUserId: MOHAMED,
      vehicleType: '',
      vehiclePlan: 'معهوش وعايز يأجر',
    });
    assert.equal(res.ok, true);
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
  it('says how many of the 2 receipts are recorded (walkthrough 2026-12-01)', () => {
    // Everything complete except exactly 1 of the 2 amanah receipts.
    const oneReceipt = { ...fullChecklist(), receipts: [RECEIPT] };
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05', // Saturday
      checklist: oneReceipt,
      mohamedUserId: MOHAMED,
    });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.match(res.error, /مسجل 1 من 2/);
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
    assert.equal(res.attendance.willNotAttend, false);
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
    assert.equal(withReason.attendance.willNotAttend, false);
  });
});

describe('registerLecture — reschedule (P2-10)', () => {
  it('marks a first registration as not rescheduled', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05', // Saturday
      checklist: fullChecklist(),
      mohamedUserId: MOHAMED,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.lecture.rescheduled, false);
  });
  it('reschedules to a new valid date with the same rules', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-06', // Sunday
      checklist: fullChecklist(),
      mohamedUserId: MOHAMED,
      existingLectureDateIso: '2026-12-05',
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.lecture.rescheduled, true);
    assert.equal(res.lecture.lectureDateIso, '2026-12-06');
  });
  it('blocks a reschedule to a Friday, same as first scheduling', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-04', // Friday
      checklist: fullChecklist(),
      mohamedUserId: MOHAMED,
      existingLectureDateIso: '2026-12-05',
    });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.match(res.error, /جمعة/);
  });
  it('blocks a reschedule while papers are incomplete without a Mohamed exception', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-06',
      checklist: incompleteChecklist(),
      mohamedUserId: MOHAMED,
      existingLectureDateIso: '2026-12-05',
    });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.match(res.error, /غير مكتمل/);
  });
  it('allows a reschedule with a valid Mohamed exception', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-06',
      checklist: incompleteChecklist(),
      exception: { grantedByUserId: MOHAMED, reason: 'الرخصة في التجديد' },
      mohamedUserId: MOHAMED,
      existingLectureDateIso: '2026-12-05',
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.lecture.rescheduled, true);
    assert.equal(res.lecture.exceptionApplied, true);
  });
  it('blocks rescheduling an already-attended lecture', () => {
    const res = registerLecture({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-06',
      checklist: fullChecklist(),
      mohamedUserId: MOHAMED,
      existingLectureDateIso: '2026-12-05',
      alreadyAttended: true,
    });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.match(res.error, /تأكيد حضور/);
  });
});

describe("confirmLectureAttendance — won't attend at all (P2-11)", () => {
  it('requires a reason for will-not-attend', () => {
    const res = confirmLectureAttendance({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      attended: false,
      willNotAttend: true,
    });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.match(res.error, /نهائياً/);
  });
  it('records will-not-attend with the reason, attended stays false', () => {
    const res = confirmLectureAttendance({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      attended: false,
      absenceReason: 'سافر خارج المحافظة نهائياً',
      willNotAttend: true,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.attendance.attended, false);
    assert.equal(res.attendance.willNotAttend, true);
    assert.equal(res.attendance.absenceReason, 'سافر خارج المحافظة نهائياً');
  });
  it('rejects attended + will-not-attend together', () => {
    const res = confirmLectureAttendance({
      candidateId: 'cand_1',
      lectureDateIso: '2026-12-05',
      attended: true,
      absenceReason: 'x',
      willNotAttend: true,
    });
    assert.equal(res.ok, false);
  });
});
