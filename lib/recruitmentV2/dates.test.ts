/**
 * Recruitment V2 — calendar-date helpers (pure).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addDaysIso,
  compareIsoDates,
  dayOfWeekIso,
  isFridayIso,
  isIsoDateString,
  parseIsoDate,
} from './dates';

describe('parseIsoDate', () => {
  it('parses a valid date', () => {
    assert.deepEqual(parseIsoDate('2026-11-28'), { year: 2026, month: 11, day: 28 });
  });
  it('rejects malformed and impossible dates', () => {
    assert.equal(parseIsoDate('2026-13-01'), null);
    assert.equal(parseIsoDate('2026-02-30'), null);
    assert.equal(parseIsoDate('2023-02-29'), null);
    assert.equal(parseIsoDate('28-11-2026'), null);
    assert.equal(parseIsoDate(''), null);
    assert.equal(parseIsoDate(null), null);
    assert.equal(parseIsoDate('2026-11-28T00:00:00Z'), null);
  });
  it('accepts leap day', () => {
    assert.deepEqual(parseIsoDate('2024-02-29'), { year: 2024, month: 2, day: 29 });
  });
  it('isIsoDateString narrows', () => {
    assert.equal(isIsoDateString('2026-11-28'), true);
    assert.equal(isIsoDateString('nope'), false);
  });
});

describe('day of week (UTC — timezone-independent)', () => {
  it('2027-01-01 is a Friday (the week-rule example month)', () => {
    assert.equal(dayOfWeekIso('2027-01-01'), 5);
    assert.equal(isFridayIso('2027-01-01'), true);
  });
  it('2026-11-28 is a Saturday, 2026-11-29 a Sunday', () => {
    assert.equal(dayOfWeekIso('2026-11-28'), 6);
    assert.equal(dayOfWeekIso('2026-11-29'), 0);
    assert.equal(isFridayIso('2026-11-28'), false);
  });
  it('invalid dates are not Fridays', () => {
    assert.equal(dayOfWeekIso('bad'), null);
    assert.equal(isFridayIso('bad'), false);
  });
});

describe('addDaysIso', () => {
  it('lecture day 28 → activation day 29', () => {
    assert.equal(addDaysIso('2026-11-28', 1), '2026-11-29');
  });
  it('crosses month and year boundaries', () => {
    assert.equal(addDaysIso('2026-11-30', 1), '2026-12-01');
    assert.equal(addDaysIso('2026-12-31', 1), '2027-01-01');
    assert.equal(addDaysIso('2027-01-01', -1), '2026-12-31');
  });
  it('returns null for invalid input', () => {
    assert.equal(addDaysIso('bad', 1), null);
  });
});

describe('compareIsoDates', () => {
  it('orders dates', () => {
    assert.equal(compareIsoDates('2026-11-28', '2026-11-29'), -1);
    assert.equal(compareIsoDates('2026-11-29', '2026-11-28'), 1);
    assert.equal(compareIsoDates('2026-11-28', '2026-11-28'), 0);
    assert.equal(compareIsoDates('bad', '2026-11-28'), null);
  });
});
