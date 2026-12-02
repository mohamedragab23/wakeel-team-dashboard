/**
 * Recruitment V2 — contact-list row filter (pure).
 *
 * Walkthrough 2026-12-01: the contact API used to filter on a non-empty
 * sourceGirl ("V2 intakes only"), so office-entered candidates (empty
 * sourceGirl) never appeared on the lectures or contacts pages. The
 * discriminator is the pipeline status (col 15): '' or 'active' is
 * active, anything else (e.g. 'archived') is dropped; rows with an
 * empty id are dropped too. Governorate scoping: admins see all,
 * managers only their own (canManagerAccessCandidate).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterContactRows, isActiveCandidateRow } from './contactList';

/** Candidate row: col 0 id, col 15 pipeline status, col 24 governorate, col 52 sourceGirl. */
function row(
  id: string,
  governorate: string,
  status: string,
  sourceGirl = ''
): unknown[] {
  const r: unknown[] = [];
  r[0] = id;
  r[15] = status;
  r[24] = governorate;
  r[52] = sourceGirl;
  return r;
}

const OFFICE_ALEX = row('cand_office', 'الإسكندرية', ''); // office-entered: no sourceGirl, empty status
const GIRL_ALEX = row('cand_girl', 'الإسكندرية', 'active', 'WA-024');
const ARCHIVED_ALEX = row('cand_archived', 'الإسكندرية', 'archived', 'WA-024');
const CAIRO = row('cand_cairo', 'القاهرة', 'active', 'WA-025');
const NO_ID = row('', 'الإسكندرية', 'active', 'WA-024');

const ALL = [OFFICE_ALEX, GIRL_ALEX, ARCHIVED_ALEX, CAIRO, NO_ID];

describe('isActiveCandidateRow', () => {
  it('empty status counts as active (rowToCandidate fallback)', () => {
    assert.equal(isActiveCandidateRow(OFFICE_ALEX), true);
  });
  it("'active' is active, 'archived' is not", () => {
    assert.equal(isActiveCandidateRow(GIRL_ALEX), true);
    assert.equal(isActiveCandidateRow(ARCHIVED_ALEX), false);
  });
});

describe('filterContactRows', () => {
  it('includes office-entered candidates (empty sourceGirl)', () => {
    const out = filterContactRows(ALL, {
      isManager: false,
      governorate: '',
    });
    assert.ok(out.includes(OFFICE_ALEX));
  });
  it('includes girl-intake candidates', () => {
    const out = filterContactRows(ALL, {
      isManager: false,
      governorate: '',
    });
    assert.ok(out.includes(GIRL_ALEX));
  });
  it('excludes archived rows', () => {
    const out = filterContactRows(ALL, {
      isManager: false,
      governorate: '',
    });
    assert.ok(!out.includes(ARCHIVED_ALEX));
  });
  it('excludes rows with an empty id', () => {
    const out = filterContactRows(ALL, {
      isManager: false,
      governorate: '',
    });
    assert.ok(!out.includes(NO_ID));
  });
  it('manager sees only his governorate', () => {
    const out = filterContactRows(ALL, {
      isManager: true,
      governorate: 'الإسكندرية',
    });
    assert.ok(out.includes(OFFICE_ALEX));
    assert.ok(out.includes(GIRL_ALEX));
    assert.ok(!out.includes(CAIRO));
  });
  it('admin sees every governorate', () => {
    const out = filterContactRows(ALL, {
      isManager: false,
      governorate: '',
    });
    assert.ok(out.includes(CAIRO));
    assert.equal(out.length, 3); // office + girl + Cairo
  });
});
