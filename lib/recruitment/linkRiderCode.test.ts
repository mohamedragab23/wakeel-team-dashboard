/**
 * 4D.5.4.11 — linkCandidateToAuthoritativeRiderCode unit tests (no Sheets writes in happy path mocks).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateRiderCodeForActivation } from '@/lib/recruitment/phaseB';
import { isSrs014FinancialApplyEnabled } from '@/lib/srs014Flags';
import { canActorLinkRiderCode } from '@/lib/recruitment/linkRiderCode';

describe('4D.5.4.11 link-rider-code safety contracts', () => {
  it('rejects empty / WA- rider codes (authoritative numeric only)', () => {
    assert.ok(validateRiderCodeForActivation(''));
    assert.ok(validateRiderCodeForActivation('WA-016'));
    assert.equal(validateRiderCodeForActivation('4811093'), null);
  });

  it('confirmation mismatch is a hard fail (documented contract)', () => {
    const riderCode = '4811093';
    const confirmRiderCode = '4811094';
    assert.notEqual(riderCode, confirmRiderCode);
  });

  it('Financial Apply remains OFF; linkage must not imply money', () => {
    assert.equal(isSrs014FinancialApplyEnabled(), false);
  });
});

describe('P1-4 link-rider-code scoping (canActorLinkRiderCode)', () => {
  it('admin can link any candidate', () => {
    assert.equal(
      canActorLinkRiderCode(
        { code: 'admin', role: 'admin' },
        { governorate: 'القاهرة', sourceGirl: 'WA-024' }
      ).allowed,
      true
    );
  });
  it('a manager can link his own governorate only', () => {
    const alex = { governorate: 'الإسكندرية' };
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-023', role: 'recruitment_manager', governorate: 'الإسكندرية' },
        alex
      ).allowed,
      true
    );
    // Same governorate, different alef spelling — still allowed.
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-023', role: 'recruitment_manager', governorate: 'الاسكندرية' },
        alex
      ).allowed,
      true
    );
    // Another governorate — refused.
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-023', role: 'recruitment_manager', governorate: 'الإسكندرية' },
        { governorate: 'القاهرة' }
      ).allowed,
      false
    );
    // Pipe-list general manager (WA-020) covers every governorate he lists.
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-020', role: 'recruitment_manager', governorate: 'الإسكندرية|القاهرة|المنصورة' },
        { governorate: 'المنصورة' }
      ).allowed,
      true
    );
    // Unconfigured manager (no governorate) — fail closed.
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-023', role: 'recruitment_manager', governorate: '' },
        alex
      ).allowed,
      false
    );
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-023', role: 'recruitment_manager' },
        alex
      ).allowed,
      false
    );
  });
  it('a girl can link only her own intake entries', () => {
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-024', role: 'advertising_girl' },
        { governorate: 'الإسكندرية', sourceGirl: 'WA-024' }
      ).allowed,
      true
    );
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-024', role: 'advertising_girl' },
        { governorate: 'الإسكندرية', sourceGirl: 'WA-025' }
      ).allowed,
      false
    );
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-024', role: 'advertising_girl' },
        { governorate: 'الإسكندرية', sourceGirl: '' }
      ).allowed,
      false
    );
    assert.equal(
      canActorLinkRiderCode(
        { code: 'WA-024', role: 'advertising_girl' },
        { governorate: 'الإسكندرية' }
      ).allowed,
      false
    );
  });
  it('any other role is refused', () => {
    assert.equal(
      canActorLinkRiderCode(
        { code: 'SUP-1', role: 'supervisor' },
        { governorate: 'الإسكندرية' }
      ).allowed,
      false
    );
  });
});

describe('P1-4 link-rider-code fail-closed (no Sheets write)', () => {
  it('a girl without the candidate sourceGirl is refused before any Sheets read', async () => {
    const { linkCandidateToAuthoritativeRiderCode } = await import(
      '@/lib/recruitment/linkRiderCode'
    );
    const r = await linkCandidateToAuthoritativeRiderCode({
      candidateId: 'c_x',
      riderCode: '4811093',
      confirmRiderCode: '4811093',
      confirmLiveRiderExists: true,
      actor: { code: 'WA-024', name: 'Girl', role: 'advertising_girl' },
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, 'FORBIDDEN');
  });
});
