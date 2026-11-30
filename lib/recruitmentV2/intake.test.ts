/**
 * Recruitment V2 — intake (pure helpers).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildIntakeCandidate,
  isDuplicatePhone,
  normalizePhoneForCompare,
  validateIntakeInput,
} from './intake';
import { CANDIDATE_V2_COLS } from './store';

describe('normalizePhoneForCompare', () => {
  it('ignores country code, leading zero, and formatting', () => {
    assert.equal(normalizePhoneForCompare('+20 101 234 5678'), '1012345678');
    assert.equal(normalizePhoneForCompare('01012345678'), '1012345678');
    assert.equal(normalizePhoneForCompare('1012345678'), '1012345678');
  });
});

describe('validateIntakeInput', () => {
  it('accepts a complete intake', () => {
    assert.deepEqual(
      validateIntakeInput({ fullName: 'أحمد محمد', phone: '01012345678', governorate: 'الإسكندرية' }),
      []
    );
  });
  it('requires name, a valid phone, and governorate', () => {
    const problems = validateIntakeInput({ fullName: '', phone: '123', governorate: '' });
    assert.ok(problems.length >= 3);
  });
});

describe('isDuplicatePhone', () => {
  it('matches the same number across formats', () => {
    assert.equal(isDuplicatePhone('+201012345678', ['01012345678']), true);
    assert.equal(isDuplicatePhone('01012345678', ['01599999999']), false);
  });
});

describe('buildIntakeCandidate', () => {
  it('builds a 57-column row with the V2 source columns set', () => {
    const { candidate, row57 } = buildIntakeCandidate(
      {
        fullName: 'أحمد محمد',
        phone: '01012345678',
        governorate: 'الإسكندرية',
        zone: 'سموحة',
        adId: 'ad_1',
        adTitle: 'إعلان اسكندرية',
        notes: 'اتكلمت معاه على واتساب',
      },
      'girl_1',
      'c_test_1'
    );
    assert.equal(row57.length, 57);
    assert.equal(candidate.fullName, 'أحمد محمد');
    assert.equal(row57[CANDIDATE_V2_COLS.sourceGirl], 'girl_1');
    assert.equal(row57[CANDIDATE_V2_COLS.sourceAdId], 'ad_1');
    assert.equal(row57[CANDIDATE_V2_COLS.papersStatus], 'incomplete');
    assert.equal(row57[0], 'c_test_1');
  });
});
