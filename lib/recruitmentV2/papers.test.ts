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
  isBicycleVehicle,
  isLicenseRequired,
  missingPaperLabels,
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
    idCardFront: ref('file_id_front'),
    idCardBack: ref('file_id_back'),
    licenseFront: ref('file_license_front'),
    licenseBack: ref('file_license_back'),
    uniformSelfie: ref('file_selfie'),
    whiteBackgroundPhoto: ref('file_white'),
    insuranceDeclaration: { ...ref('file_insurance'), familyContactsCount: 2 },
    // Same amanah receipt signed twice (Mohamed 2026-11-30 20:43).
    receipts: [amanahReceipt(), amanahReceipt({ photoDriveFileId: 'photo_amanah2' })],
    ndaPledge: ref('file_nda'),
    socialMediaPapers: ref('file_social'),
  };
}

describe('missingPapers', () => {
  it('empty checklist misses everything (motorcycle default: 8 items — the two aliased pairs count once)', () => {
    const missing = missingPapers(emptyPapersChecklist());
    assert.deepEqual(missing, [
      'id_card_front',
      'id_card_back',
      'license_front',
      'license_back',
      'uniform_selfie',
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
    c.idCardFront = { driveFileId: '   ' };
    assert.deepEqual(missingPapers(c), ['id_card_front']);
  });
  it('an ID back side is required even when the front is present', () => {
    const c = fullChecklist();
    c.idCardBack = null;
    assert.deepEqual(missingPapers(c), ['id_card_back']);
  });
});

describe('missingPapers — aliased documents (2026-12-02)', () => {
  it('NDA pledge and social-media papers are the SAME document — either one satisfies both', () => {
    // Only the pledge uploaded (social filed under nothing).
    const pledgeOnly = fullChecklist();
    pledgeOnly.socialMediaPapers = null;
    assert.deepEqual(missingPapers(pledgeOnly), []);
    // Only the social-media papers uploaded (pledge filed under nothing).
    const socialOnly = fullChecklist();
    socialOnly.ndaPledge = null;
    assert.deepEqual(missingPapers(socialOnly), []);
    // Neither uploaded: the item is listed ONCE, as 'nda_pledge'.
    const neither = fullChecklist();
    neither.ndaPledge = null;
    neither.socialMediaPapers = null;
    assert.deepEqual(missingPapers(neither), ['nda_pledge']);
    assert.deepEqual(missingPaperLabels(neither), ['تعهد عدم النشر بعلامة طلبات / اليونيفورم']);
  });
  it('selfie and white-background photo are interchangeable — either one satisfies both', () => {
    // Only a selfie uploaded.
    const selfieOnly = fullChecklist();
    selfieOnly.whiteBackgroundPhoto = null;
    assert.deepEqual(missingPapers(selfieOnly), []);
    // Only a white-background photo uploaded.
    const whiteOnly = fullChecklist();
    whiteOnly.uniformSelfie = null;
    assert.deepEqual(missingPapers(whiteOnly), []);
    // Neither uploaded: the photo is listed ONCE, as 'uniform_selfie'.
    const neither = fullChecklist();
    neither.uniformSelfie = null;
    neither.whiteBackgroundPhoto = null;
    assert.deepEqual(missingPapers(neither), ['uniform_selfie']);
    assert.deepEqual(missingPaperLabels(neither), ['صورة باليونيفورم (سيلفي)']);
  });
  it('the aliases hold for bicycle riders too', () => {
    const c = fullChecklist();
    c.licenseFront = null;
    c.licenseBack = null;
    c.socialMediaPapers = null;
    c.whiteBackgroundPhoto = null;
    assert.deepEqual(missingPapers(c, 'عجلة'), []);
    assert.equal(papersComplete(c, 'عجلة'), true);
  });
});

describe('missingPapers — vehicle branching (P1-6)', () => {
  it('bicycle riders need no license at all', () => {
    const c = fullChecklist();
    c.licenseFront = null;
    c.licenseBack = null;
    assert.deepEqual(missingPapers(c, 'عجلة'), []);
    assert.equal(papersComplete(c, 'عجلة'), true);
    assert.equal(isBicycleVehicle('عجلة'), true);
    assert.equal(isBicycleVehicle('موتوسيكل'), false);
  });
  it('motorcycle riders miss both license sides when absent', () => {
    const c = fullChecklist();
    c.licenseFront = null;
    c.licenseBack = null;
    assert.deepEqual(missingPapers(c, 'موتوسيكل'), ['license_front', 'license_back']);
    assert.equal(papersComplete(c, 'موتوسيكل'), false);
  });
  it('unknown / missing vehicle fails closed as motorcycle', () => {
    const c = fullChecklist();
    c.licenseFront = null;
    c.licenseBack = null;
    assert.deepEqual(missingPapers(c), ['license_front', 'license_back']);
    assert.deepEqual(missingPapers(c, ''), ['license_front', 'license_back']);
    assert.deepEqual(missingPapers(c, undefined), ['license_front', 'license_back']);
  });
  it('a bicycle rider with an empty checklist misses 6 items (no license; aliased pairs count once)', () => {
    assert.deepEqual(missingPapers(emptyPapersChecklist(), 'عجلة'), [
      'id_card_front',
      'id_card_back',
      'uniform_selfie',
      'insurance_declaration',
      'receipt',
      'nda_pledge',
    ]);
  });
});

describe('isLicenseRequired — vehicle plan (B1)', () => {
  it('a license is required only for the motorcycle plan', () => {
    assert.equal(isLicenseRequired('موتوسيكل'), true);
    assert.equal(isLicenseRequired('عجلة'), false);
    assert.equal(isLicenseRequired('معهوش وعايز يأجر'), false);
    assert.equal(isLicenseRequired('معهوش وعايز يقسّط'), false);
  });
  it('the recorded plan wins over vehicleType', () => {
    // Rent/installments rider whose legacy vehicleType cell still says
    // motorcycle (or is empty): no license until he actually gets one.
    assert.equal(isLicenseRequired('معهوش وعايز يأجر', 'موتوسيكل'), false);
    assert.equal(isLicenseRequired('معهوش وعايز يقسّط', ''), false);
    // And a motorcycle plan needs a license even if vehicleType is stale.
    assert.equal(isLicenseRequired('موتوسيكل', 'عجلة'), true);
  });
  it('no plan recorded (legacy row) falls back to the vehicleType rule', () => {
    assert.equal(isLicenseRequired('', 'عجلة'), false);
    assert.equal(isLicenseRequired(undefined, 'عجلة'), false);
    assert.equal(isLicenseRequired('', 'موتوسيكل'), true);
    assert.equal(isLicenseRequired('', ''), true);
    assert.equal(isLicenseRequired(undefined, undefined), true);
  });
});

describe('missingPapers — vehicle plan (B1)', () => {
  it('rent/installments riders miss 6 items (no license; aliased pairs count once), like bicycle riders', () => {
    const noLicense = fullChecklist();
    noLicense.licenseFront = null;
    noLicense.licenseBack = null;
    for (const plan of ['عجلة', 'معهوش وعايز يأجر', 'معهوش وعايز يقسّط'] as const) {
      assert.deepEqual(missingPapers(noLicense, 'موتوسيكل', plan), []);
      assert.equal(papersComplete(noLicense, 'موتوسيكل', plan), true);
    }
    assert.deepEqual(missingPapers(noLicense, 'موتوسيكل', 'موتوسيكل'), ['license_front', 'license_back']);
    assert.deepEqual(
      missingPapers(emptyPapersChecklist(), '', 'معهوش وعايز يقسّط'),
      [
        'id_card_front',
        'id_card_back',
        'uniform_selfie',
        'insurance_declaration',
        'receipt',
        'nda_pledge',
      ]
    );
  });
  it('a missing plan keeps the legacy vehicleType behaviour', () => {
    const c = fullChecklist();
    c.licenseFront = null;
    c.licenseBack = null;
    assert.deepEqual(missingPapers(c, 'عجلة'), []);
    assert.deepEqual(missingPapers(c, 'موتوسيكل'), ['license_front', 'license_back']);
    assert.deepEqual(missingPapers(c, 'موتوسيكل', ''), ['license_front', 'license_back']);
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
    assert.equal(res.missing.length, 8);
    assert.equal(res.exceptionApplied, false);
  });
  it('a valid Mohamed exception permits this one registration (papers stay incomplete)', () => {
    const res = canRegisterLecture(emptyPapersChecklist(), exc(), MOHAMED);
    assert.equal(res.allowed, true);
    assert.equal(res.exceptionApplied, true);
    assert.equal(res.missing.length, 8);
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
  it('a bicycle rider with no license passes the gate; a motorcycle rider does not', () => {
    const noLicense = fullChecklist();
    noLicense.licenseFront = null;
    noLicense.licenseBack = null;
    assert.equal(canRegisterLecture(noLicense, null, MOHAMED, 'عجلة').allowed, true);
    assert.equal(canRegisterLecture(noLicense, null, MOHAMED, 'موتوسيكل').allowed, false);
  });
  it('a rent/installments rider with no license passes the gate via the vehicle plan', () => {
    const noLicense = fullChecklist();
    noLicense.licenseFront = null;
    noLicense.licenseBack = null;
    assert.equal(
      canRegisterLecture(noLicense, null, MOHAMED, 'موتوسيكل', 'معهوش وعايز يأجر').allowed,
      true
    );
    assert.equal(
      canRegisterLecture(noLicense, null, MOHAMED, 'موتوسيكل', 'معهوش وعايز يقسّط').allowed,
      true
    );
    assert.equal(
      canRegisterLecture(noLicense, null, MOHAMED, 'موتوسيكل', 'موتوسيكل').allowed,
      false
    );
  });
});

describe('missingPaperLabels', () => {
  it('a complete checklist has no labels', () => {
    assert.deepEqual(missingPaperLabels(fullChecklist()), []);
  });
  it('one of two receipts recorded says so explicitly (مسجل 1 من 2)', () => {
    const c = fullChecklist();
    c.receipts = [amanahReceipt()];
    const labels = missingPaperLabels(c);
    assert.equal(labels.length, 1);
    assert.match(labels[0], /مسجل 1 من 2/);
    assert.match(labels[0], /10,000 جنيه/);
  });
  it('zero receipts uses the full static label (names the 2 copies)', () => {
    const labels = missingPaperLabels(emptyPapersChecklist());
    const receiptLabel = labels.find((l) => l.includes('إيصالا الأمانة'));
    assert.ok(receiptLabel);
    assert.match(receiptLabel, /مرتين/);
  });
});
