/**
 * Recruitment V2 — shared search/display normalizers (pure, client-safe).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  displayEgyptianPhone,
  nameMatchesQuery,
  normalizeArabicForSearch,
  normalizePhoneDigits,
  phoneMatchesQuery,
} from './searchNormalize';

describe('normalizeArabicForSearch', () => {
  it('unifies alef/hamza forms so «احمد» finds «أحمد»', () => {
    assert.equal(normalizeArabicForSearch('أحمد'), normalizeArabicForSearch('احمد'));
    assert.equal(normalizeArabicForSearch('إبراهيم'), normalizeArabicForSearch('ابراهيم'));
    assert.equal(normalizeArabicForSearch('آية'), normalizeArabicForSearch('ايه'));
  });
  it('unifies ة/ه and ى/ي', () => {
    assert.equal(normalizeArabicForSearch('فاطمة'), normalizeArabicForSearch('فاطمه'));
    assert.equal(normalizeArabicForSearch('مصطفى'), normalizeArabicForSearch('مصطفي'));
  });
});

describe('normalizePhoneDigits', () => {
  it('drops one leading zero and a +20 prefix', () => {
    assert.equal(normalizePhoneDigits('01000000002'), '1000000002');
    assert.equal(normalizePhoneDigits('1000000002'), '1000000002');
    assert.equal(normalizePhoneDigits('+201000000002'), '1000000002');
  });
  it('converts Arabic-Indic digits', () => {
    assert.equal(normalizePhoneDigits('٠١٠٠٠٠٠٠٠٠٢'), '1000000002');
  });
  it('strips spaces and dashes', () => {
    assert.equal(normalizePhoneDigits('0100 000 0002'), '1000000002');
  });
});

describe('displayEgyptianPhone', () => {
  it('restores the leading zero of a stored 10-digit mobile', () => {
    assert.equal(displayEgyptianPhone('1000000002'), '01000000002');
  });
  it('leaves other values as stored', () => {
    assert.equal(displayEgyptianPhone('01000000002'), '01000000002');
    assert.equal(displayEgyptianPhone('12345'), '12345');
    assert.equal(displayEgyptianPhone(''), '');
  });
});

describe('phoneMatchesQuery', () => {
  it('matches with or without the leading zero', () => {
    assert.equal(phoneMatchesQuery('1000000002', '01000000002'), true);
    assert.equal(phoneMatchesQuery('1000000002', '1000000002'), true);
    assert.equal(phoneMatchesQuery('1000000002', '00002'), true);
  });
  it('needs at least 4 digits', () => {
    assert.equal(phoneMatchesQuery('1000000002', '100'), false);
  });
  it('does not match a different number', () => {
    assert.equal(phoneMatchesQuery('1000000002', '01000000003'), false);
  });
});

describe('nameMatchesQuery', () => {
  it('matches Arabic-insensitively', () => {
    assert.equal(nameMatchesQuery('أحمد محمد', 'احمد'), true);
    assert.equal(nameMatchesQuery('فاطمة علي', 'فاطمه'), true);
  });
  it('does not match other names', () => {
    assert.equal(nameMatchesQuery('أحمد محمد', 'كريم'), false);
  });
});
