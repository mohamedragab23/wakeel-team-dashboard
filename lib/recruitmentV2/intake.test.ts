/**
 * Recruitment V2 — intake (pure helpers).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildIntakeCandidate,
  isDuplicatePhone,
  isValidEgyptianMobile,
  normalizePhoneForCompare,
  normalizePhoneForStorage,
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

describe('normalizePhoneForStorage — #ERROR! fix (2026-12-02)', () => {
  it('turns a WhatsApp-pasted +20 number into canonical 01...', () => {
    assert.equal(normalizePhoneForStorage('+201012345678'), '01012345678');
    assert.equal(normalizePhoneForStorage('+20 101 234 5678'), '01012345678');
    assert.equal(normalizePhoneForStorage('201012345678'), '01012345678');
  });
  it('leaves an already-canonical 01... number unchanged', () => {
    assert.equal(normalizePhoneForStorage('01012345678'), '01012345678');
    assert.equal(normalizePhoneForStorage('01551234567'), '01551234567');
  });
  it('adds the leading zero to a bare 10-digit national number', () => {
    assert.equal(normalizePhoneForStorage('1012345678'), '01012345678');
  });
  it('strips formatting characters', () => {
    assert.equal(normalizePhoneForStorage('0101-234-5678'), '01012345678');
  });
});

describe('isValidEgyptianMobile', () => {
  it('accepts 11-digit numbers starting with 01 in any pasted form', () => {
    assert.equal(isValidEgyptianMobile('01012345678'), true);
    assert.equal(isValidEgyptianMobile('+201012345678'), true);
    assert.equal(isValidEgyptianMobile('1012345678'), true);
  });
  it('rejects too-short, too-long, and non-01 numbers', () => {
    assert.equal(isValidEgyptianMobile('0101234567'), false);
    assert.equal(isValidEgyptianMobile('123'), false);
    assert.equal(isValidEgyptianMobile(''), false);
    assert.equal(isValidEgyptianMobile('02012345678'), false);
  });
});

describe('validateIntakeInput', () => {
  it('accepts a complete intake', () => {
    assert.deepEqual(
      validateIntakeInput({ fullName: 'أحمد محمد', phone: '01012345678', governorate: 'الإسكندرية', vehiclePlan: 'موتوسيكل' }),
      []
    );
  });
  it('accepts a WhatsApp-pasted +20 number (normalized before the check)', () => {
    assert.deepEqual(
      validateIntakeInput({ fullName: 'أحمد محمد', phone: '+201012345678', governorate: 'الإسكندرية', vehiclePlan: 'موتوسيكل' }),
      []
    );
  });
  it('rejects a value starting with = outright (formula injection)', () => {
    const problems = validateIntakeInput({ fullName: 'أحمد محمد', phone: '=01012345678', governorate: 'الإسكندرية', vehiclePlan: 'موتوسيكل' });
    assert.ok(problems.length > 0);
    assert.ok(problems.some((p) => p.includes('=')));
  });
  it('rejects a too-short number', () => {
    const problems = validateIntakeInput({ fullName: 'أحمد محمد', phone: '0101234567', governorate: 'الإسكندرية', vehiclePlan: 'موتوسيكل' });
    assert.ok(problems.length > 0);
  });
  it('requires name, a valid phone, and governorate', () => {
    const problems = validateIntakeInput({ fullName: '', phone: '123', governorate: '', vehiclePlan: 'موتوسيكل' });
    assert.ok(problems.length >= 3);
  });
  it('requires a vehicle plan (exactly one of the 4 options)', () => {
    const base = { fullName: 'أحمد', phone: '01012345678', governorate: 'الإسكندرية' };
    assert.ok(validateIntakeInput(base).length > 0);
    assert.ok(validateIntakeInput({ ...base, vehiclePlan: 'معهوش وعايز يأجر' as never }).length === 0);
    assert.ok(validateIntakeInput({ ...base, vehiclePlan: 'طيارة' as never }).length > 0);
    for (const plan of ['موتوسيكل', 'عجلة', 'معهوش وعايز يأجر', 'معهوش وعايز يقسّط'] as const) {
      assert.deepEqual(validateIntakeInput({ ...base, vehiclePlan: plan }), []);
    }
  });
});

describe('isDuplicatePhone', () => {
  it('matches the same number across formats', () => {
    assert.equal(isDuplicatePhone('+201012345678', ['01012345678']), true);
    assert.equal(isDuplicatePhone('01012345678', ['01599999999']), false);
  });
});

describe('buildIntakeCandidate', () => {
  it('builds a 58-column row with the V2 source columns set', () => {
    const { candidate, row58 } = buildIntakeCandidate(
      {
        fullName: 'أحمد محمد',
        phone: '01012345678',
        governorate: 'الإسكندرية',
        zone: 'سموحة',
        adId: 'ad_1',
        adTitle: 'إعلان اسكندرية',
        notes: 'اتكلمت معاه على واتساب',
        vehiclePlan: 'موتوسيكل',
      },
      'girl_1',
      'c_test_1'
    );
    assert.equal(row58.length, 58);
    assert.equal(candidate.fullName, 'أحمد محمد');
    assert.equal(row58[CANDIDATE_V2_COLS.sourceGirl], 'girl_1');
    assert.equal(row58[CANDIDATE_V2_COLS.sourceAdId], 'ad_1');
    assert.equal(row58[CANDIDATE_V2_COLS.papersStatus], 'incomplete');
    assert.equal(row58[0], 'c_test_1');
  });

  it('stores a WhatsApp-pasted +20 phone as canonical 01... (col 2) — #ERROR! fix', () => {
    const { candidate, row58 } = buildIntakeCandidate(
      { fullName: 'أحمد محمد', phone: '+201012345678', governorate: 'الإسكندرية', vehiclePlan: 'موتوسيكل' },
      'girl_1',
      'c_phone_plus20'
    );
    assert.equal(candidate.phone, '01012345678');
    assert.equal(row58[2], '01012345678');
  });

  it('leaves an already-canonical 01... phone unchanged in the stored row', () => {
    const { candidate, row58 } = buildIntakeCandidate(
      { fullName: 'أحمد محمد', phone: '01012345678', governorate: 'الإسكندرية', vehiclePlan: 'موتوسيكل' },
      'girl_1',
      'c_phone_canon'
    );
    assert.equal(candidate.phone, '01012345678');
    assert.equal(row58[2], '01012345678');
  });

  it('records workedBefore on the candidate row (col 23) — P1-4', () => {
    const yes = buildIntakeCandidate(
      {
        fullName: 'أحمد محمد',
        phone: '01012345678',
        governorate: 'الإسكندرية',
        workedBefore: 'نعم',
        vehiclePlan: 'موتوسيكل',
      },
      'girl_1',
      'c_test_2'
    );
    assert.equal(yes.candidate.workedBefore, 'نعم');
    assert.equal(yes.row58[23], 'نعم');
    const no = buildIntakeCandidate(
      { fullName: 'أحمد محمد', phone: '01012345678', governorate: 'الإسكندرية', vehiclePlan: 'عجلة' },
      'girl_1',
      'c_test_3'
    );
    assert.equal(no.candidate.workedBefore, 'لا');
    assert.equal(no.row58[23], 'لا');
  });

  it('stores the vehicle plan in the new V2 column (col 57) for all 4 options', () => {    const cases = [
      { plan: 'موتوسيكل', vehicleType: 'موتوسيكل' },
      { plan: 'عجلة', vehicleType: 'عجلة' },
      // No vehicle yet: plan recorded, vehicleType left empty (unknown).
      { plan: 'معهوش وعايز يأجر', vehicleType: '' },
      { plan: 'معهوش وعايز يقسّط', vehicleType: '' },
    ] as const;
    cases.forEach(({ plan, vehicleType }, i) => {
      const { candidate, row58, vehiclePlan } = buildIntakeCandidate(
        { fullName: 'أحمد', phone: '01012345678', governorate: 'الإسكندرية', vehiclePlan: plan },
        'girl_1',
        `c_plan_${i}`
      );
      assert.equal(vehiclePlan, plan);
      assert.equal(row58[CANDIDATE_V2_COLS.vehiclePlan], plan);
      assert.equal(row58[57], plan);
      assert.equal(candidate.vehicleType, vehicleType);
      assert.equal(row58[22], vehicleType);
      assert.equal(row58.length, 58);
    });
  });

  it('a legacy caller without a plan keeps the old motorcycle default and an empty plan cell', () => {
    const { candidate, row58, vehiclePlan } = buildIntakeCandidate(
      { fullName: 'أحمد', phone: '01012345678', governorate: 'الإسكندرية' },
      'girl_1',
      'c_legacy'
    );
    assert.equal(vehiclePlan, '');
    assert.equal(row58[CANDIDATE_V2_COLS.vehiclePlan], '');
    assert.equal(candidate.vehicleType, 'موتوسيكل');
    assert.equal(row58[22], 'موتوسيكل');
  });

  it('rejects an invalid workedBefore value', () => {
    const problems = validateIntakeInput({
      fullName: 'أحمد',
      phone: '01012345678',
      governorate: 'الإسكندرية',
      vehiclePlan: 'موتوسيكل',
      workedBefore: 'maybe' as never,
    });
    assert.ok(problems.length > 0);
  });
});
