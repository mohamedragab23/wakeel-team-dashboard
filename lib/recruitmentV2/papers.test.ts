/**
 * Recruitment V2 — papers checklist + lecture gate (pure).
 * Papers complete before lecture; exactly TWO receipts, BOTH the same
 * 10,000 EGP amanah receipt (signed twice = 20,000 EGP total — Mohamed's
 * clarification 2026-11-30 20:43).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canRegisterLecture,
  emptyPapersChecklist,
  missingPapers,
  papersComplete,
  papersStatus,
  receiptProblems,
  type PapersChecklist,
  type Receipt,
} from './papers';
import type { MohamedException } from './activation';

const MOHAMED = 'admin';
const ref = (id: string) => ({ driveFileId: id });
const amanahReceipt = (over: Partial<Receipt> = {}): Receipt => ({
  kind: 'receipt_10000_amanah',
  amountEgp: 10000,
  dateIso: '2026-11-25',
  photoDriveFileId: 'photo_amanah',
  ...over,
});
const otherReceipt = (over: Partial<Receipt> = {}): Receipt => ({
  kind: 'receipt_other',
  amountEgp: 500,
  dateIso: '2026-11-25',
  photoDriveFileId: 'photo_other',
  ...over,
});

function fullChecklist(): PapersChecklist {
  return {
    idCard: ref('file_id'),
    license: ref('file_license'),
    uniformSelfie: ref('file_selfie'),
    whiteBackgroundPhoto: ref('file_white'),
    insuranceDeclaration: { ...ref('file_insurance'), familyContactsCount: 2 },
    // Same amanah receipt signed twice (Mohamed 2026-11-30 20:43).
    receipts: [amanahReceipt(), amanahReceipt({ photoDriveFileId: 'photo_amanah2' })],
    ndaPledge: ref('file_nda'),
  };
}

describe('missingPapers', () => {
  it('empty checklist misses everything', () => {
    const missing = missingPapers(emptyPapersChecklist());
    assert.deepEqual(missing, [
      'id_card',
      'license',
      'uniform_selfie',
      'white_background_photo',
      'insurance_declaration',
      'receipt',
      'nda_pledge',
    ]);
    assert.equal(papersComplete(emptyPapersChecklist()), false);
    assert.equal(papersStatus(emptyPapersChecklist()), 'incomplete');
  });
  it('a full checklist is complete', () => {
    assert.deepEqual(missingPapers(fullChecklist()), []);
    assert.equal(papersComplete(fullChecklist()), true);
    assert.equal(papersStatus(fullChecklist()), 'complete');
  });
  it('insurance with fewer than 2 family contacts is missing', () => {
    const c = fullChecklist();
    c.insuranceDeclaration = { ...ref('file_insurance'), familyContactsCount: 1 };
    assert.deepEqual(missingPapers(c), ['insurance_declaration']);
  });
  it('a ref without a drive file id counts as missing', () => {
    const c = fullChecklist();
    c.idCard = { driveFileId: '   ' };
    assert.deepEqual(missingPapers(c), ['id_card']);
  });
});

describe('receiptProblems', () => {
  it('requires exactly two amanah receipts (same receipt signed twice = 20,000)', () => {
    assert.ok(receiptProblems([amanahReceipt()]).length > 0);
    assert.ok(
      receiptProblems([amanahReceipt(), amanahReceipt(), amanahReceipt()]).length > 0
    );
    assert.deepEqual(
      receiptProblems([amanahReceipt(), amanahReceipt({ photoDriveFileId: 'p2' })]),
      []
    );
  });
  it('the second receipt must also be the 10,000 amanah receipt — not another kind', () => {
    const problems = receiptProblems([amanahReceipt(), otherReceipt()]);
    assert.ok(problems.length > 0);
    assert.ok(problems.some((p) => p.includes('20,000') || p.includes('20000')));
  });
  it('requires the 10,000 amanah receipt', () => {
    const problems = receiptProblems([otherReceipt(), otherReceipt({ photoDriveFileId: 'p2' })]);
    assert.ok(problems.some((p) => p.includes('10,000') || p.includes('10000')));
  });
  it('requires amount, date and photo on every receipt', () => {
    assert.ok(receiptProblems([amanahReceipt({ amountEgp: 0 }), amanahReceipt({ photoDriveFileId: 'p2' })]).length > 0);
    assert.ok(receiptProblems([amanahReceipt({ dateIso: 'bad' }), amanahReceipt({ photoDriveFileId: 'p2' })]).length > 0);
    assert.ok(receiptProblems([amanahReceipt(), amanahReceipt({ photoDriveFileId: '' })]).length > 0);
    assert.ok(receiptProblems([amanahReceipt({ amountEgp: 9000 }), amanahReceipt({ photoDriveFileId: 'p2' })]).length > 0);
  });
});

describe('canRegisterLecture', () => {
  const exc = (over: Partial<MohamedException> = {}): MohamedException => ({
    grantedByUserId: MOHAMED,
    reason: 'الورق هيكمل قبل المحاضرة بيوم — استثناء محمد',
    ...over,
  });
  it('allows registration when papers are complete', () => {
    const res = canRegisterLecture(fullChecklist());
    assert.deepEqual(res, { allowed: true, missing: [], exceptionApplied: false });
  });
  it('blocks registration when papers are incomplete', () => {
    const res = canRegisterLecture(emptyPapersChecklist());
    assert.equal(res.allowed, false);
    assert.equal(res.missing.length, 7);
    assert.equal(res.exceptionApplied, false);
  });
  it('a valid Mohamed exception permits this one registration (papers stay incomplete)', () => {
    const res = canRegisterLecture(emptyPapersChecklist(), exc(), MOHAMED);
    assert.equal(res.allowed, true);
    assert.equal(res.exceptionApplied, true);
    assert.equal(res.missing.length, 7);
  });
  it('exception from someone else or without a reason does not permit it', () => {
    assert.equal(
      canRegisterLecture(emptyPapersChecklist(), exc({ grantedByUserId: 'x' }), MOHAMED).allowed,
      false
    );
    assert.equal(
      canRegisterLecture(emptyPapersChecklist(), exc({ reason: '' }), MOHAMED).allowed,
      false
    );
    assert.equal(canRegisterLecture(emptyPapersChecklist(), exc()).allowed, false);
  });
});
