/**
 * Recruitment V2 — roles and scoping (pure).
 * Token-based permission recognition; one manager per governorate;
 * advertising girls see only their own entries.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeAdminDataZone } from '../adminFeatureAccess';
import {
  canGirlAccessEntry,
  canManagerAccessCandidate,
  deriveRecruitmentRole,
  findDedicatedManagerForGovernorate,
  findManagerForGovernorate,
  hasPermissionToken,
  isAdvertisingGirlPermissions,
  isRecruitmentManagerPermissions,
  normalizeGovernorate,
  resolveGovernorateManager,
  resolveIntakeNotificationTarget,
  splitPermissionTokens,
} from './roles';

describe('splitPermissionTokens', () => {
  it('splits on comma, semicolon, space and pipe', () => {
    assert.deepEqual(splitPermissionTokens('recruitment_manager, admin'), [
      'recruitment_manager',
      'admin',
    ]);
    assert.deepEqual(splitPermissionTokens('recruitment_manager;admin'), [
      'recruitment_manager',
      'admin',
    ]);
    assert.deepEqual(splitPermissionTokens('  recruitment_manager  admin  '), [
      'recruitment_manager',
      'admin',
    ]);
  });
  it('strips a role: prefix and lowercases', () => {
    assert.deepEqual(
      splitPermissionTokens('role:RECRUITMENT_MANAGER|limited:recruitment'),
      ['recruitment_manager', 'limited:recruitment']
    );
  });
  it('empty or null gives no tokens', () => {
    assert.deepEqual(splitPermissionTokens(''), []);
    assert.deepEqual(splitPermissionTokens(null), []);
    assert.deepEqual(splitPermissionTokens(undefined), []);
  });
});

describe('recruitment-manager recognition (the auth.ts fix)', () => {
  it('matches the exact token (old behavior preserved)', () => {
    assert.equal(isRecruitmentManagerPermissions('recruitment_manager'), true);
  });
  it('matches when extra permissions are present — the old bug', () => {
    assert.equal(isRecruitmentManagerPermissions('recruitment_manager, admin'), true);
    assert.equal(isRecruitmentManagerPermissions('admin, recruitment_manager'), true);
    assert.equal(
      isRecruitmentManagerPermissions('role:recruitment_manager|limited:recruitment'),
      true
    );
  });
  it('does not match look-alikes or the bare feature key', () => {
    assert.equal(isRecruitmentManagerPermissions('recruitment'), false);
    assert.equal(isRecruitmentManagerPermissions('recruitment_manager2'), false);
    assert.equal(isRecruitmentManagerPermissions('admin'), false);
    assert.equal(isRecruitmentManagerPermissions(''), false);
    assert.equal(hasPermissionToken('admin', 'recruitment_manager'), false);
  });
});

describe('advertising_girl role', () => {
  it('recognizes the token', () => {
    assert.equal(isAdvertisingGirlPermissions('advertising_girl'), true);
    assert.equal(isAdvertisingGirlPermissions('advertising_girl, limited'), true);
    assert.equal(isAdvertisingGirlPermissions('recruitment_manager'), false);
  });
  it('deriveRecruitmentRole: manager wins, then girl, else admin', () => {
    assert.equal(deriveRecruitmentRole('recruitment_manager'), 'recruitment_manager');
    assert.equal(deriveRecruitmentRole('advertising_girl'), 'advertising_girl');
    assert.equal(deriveRecruitmentRole('admin'), 'admin');
    assert.equal(deriveRecruitmentRole(''), 'admin');
    assert.equal(
      deriveRecruitmentRole('recruitment_manager, advertising_girl'),
      'recruitment_manager'
    );
  });
});

describe('normalizeGovernorate', () => {
  it('unifies alef forms and ة/ى', () => {
    assert.equal(
      normalizeGovernorate('الإسكندرية'),
      normalizeGovernorate('الاسكندرية')
    );
    assert.equal(
      normalizeGovernorate('القاهرة'),
      normalizeGovernorate('القاهره')
    );
    assert.equal(
      normalizeGovernorate('  المنصورة  '),
      normalizeGovernorate('المنصوره')
    );
  });
});

describe('per-governorate scoping (one manager per governorate)', () => {
  it('manager sees only his governorate', () => {
    assert.equal(
      canManagerAccessCandidate('الإسكندرية', 'الاسكندرية'),
      true
    );
    assert.equal(
      canManagerAccessCandidate('الإسكندرية', 'القاهرة'),
      false
    );
  });
  it('fails closed when either side is unconfigured', () => {
    assert.equal(canManagerAccessCandidate('', 'الإسكندرية'), false);
    assert.equal(canManagerAccessCandidate('الإسكندرية', ''), false);
    assert.equal(canManagerAccessCandidate(null, 'الإسكندرية'), false);
  });
});

describe('girl scoping (own entries only)', () => {
  it('a girl sees only her own entries', () => {
    assert.equal(canGirlAccessEntry('girl_1', 'girl_1'), true);
    assert.equal(canGirlAccessEntry('girl_1', 'girl_2'), false);
    assert.equal(canGirlAccessEntry('', 'girl_1'), false);
    assert.equal(canGirlAccessEntry('girl_1', ''), false);
  });
});

describe('manager lookup for a governorate', () => {
  const managers = [
    { userId: 'mgr_alex', governorate: 'الإسكندرية' },
    { userId: 'mgr_cairo', governorate: 'القاهرة' },
  ];
  it('finds the manager (alef-insensitive)', () => {
    assert.deepEqual(findManagerForGovernorate(managers, 'الاسكندرية'), {
      userId: 'mgr_alex',
      governorate: 'الإسكندرية',
    });
    assert.equal(findManagerForGovernorate(managers, 'المنصورة'), null);
  });
  it('notification target: exactly one manager, else broadcast (null)', () => {
    assert.equal(
      resolveIntakeNotificationTarget(managers, 'القاهرة'),
      'mgr_cairo'
    );
    assert.equal(resolveIntakeNotificationTarget(managers, 'المنصورة'), null);
    assert.equal(
      resolveIntakeNotificationTarget(
        [...managers, { userId: 'mgr_alex2', governorate: 'الإسكندرية' }],
        'الإسكندرية'
      ),
      null
    );
  });
});

describe('dedicated governorate manager for intake notifications (walkthrough 2026-12-01)', () => {
  // WA-020 is the general manager (all 3 governorates) and is listed
  // BEFORE WA-023 (Alexandria only) — the old first-match lookup sent
  // Alexandria notifications to WA-020.
  const managers = [
    { userId: 'WA-020', governorate: 'الإسكندرية|القاهرة|المنصورة' },
    { userId: 'WA-023', governorate: 'الإسكندرية' },
  ];
  it('Alexandria resolves to the dedicated manager WA-023, not the general manager', () => {
    assert.deepEqual(resolveGovernorateManager(managers, 'الإسكندرية'), {
      userId: 'WA-023',
      governorate: 'الإسكندرية',
    });
    assert.deepEqual(findDedicatedManagerForGovernorate(managers, 'الإسكندرية'), {
      userId: 'WA-023',
      governorate: 'الإسكندرية',
    });
  });
  it('a governorate with only the general manager resolves to him', () => {
    assert.deepEqual(resolveGovernorateManager(managers, 'القاهرة'), {
      userId: 'WA-020',
      governorate: 'الإسكندرية|القاهرة|المنصورة',
    });
    assert.equal(findDedicatedManagerForGovernorate(managers, 'القاهرة'), null);
  });
  it('no manager resolves to null (broadcast)', () => {
    assert.equal(resolveGovernorateManager([], 'الإسكندرية'), null);
    assert.equal(
      resolveGovernorateManager(
        [{ userId: 'WA-023', governorate: 'الإسكندرية' }],
        'المنصورة'
      ),
      null
    );
  });
  it('dedicated matching is alef-insensitive', () => {
    assert.equal(
      resolveGovernorateManager(managers, 'الاسكندريه')?.userId,
      'WA-023'
    );
  });
});

describe('dataZone governorate survives Admins parsing (WA-023 setup)', () => {
  // Regression: the Admins parser used to drop any dataZone value that was
  // not an English zone name, so an Arabic governorate (الإسكندرية) came out
  // empty and the manager matched nothing. lib/zones.ts now keeps the 3
  // Arabic recruitment governorates (canonical spelling) alongside the
  // English zone list.
  it('normalizeAdminDataZone keeps Arabic governorates, drops junk', () => {
    assert.equal(normalizeAdminDataZone('الإسكندرية'), 'الإسكندرية');
    assert.equal(normalizeAdminDataZone('القاهرة'), 'القاهرة');
    assert.equal(normalizeAdminDataZone('المنصورة'), 'المنصورة');
    assert.equal(normalizeAdminDataZone('القاهرة|المنصورة'), 'القاهرة|المنصورة');
    assert.equal(normalizeAdminDataZone('الاسكندرية'), 'الإسكندرية');
    assert.equal(normalizeAdminDataZone('Alexandria'), 'Alexandria');
    // Old zone spelling canonicalizes to the spelling Mohamed confirmed.
    assert.equal(
      normalizeAdminDataZone('Tagammaa golden square'),
      'Tagammoa golden square'
    );
    assert.equal(
      normalizeAdminDataZone('Tagammoa golden square'),
      'Tagammoa golden square'
    );
    // No Giza in this operation (Mohamed 2026-11-30): الجيزة is dropped.
    assert.equal(normalizeAdminDataZone('الجيزة'), '');
    assert.equal(normalizeAdminDataZone('مش محافظة'), '');
    assert.equal(normalizeAdminDataZone(''), '');
  });
  it('a manager whose dataZone is the Arabic governorate matches intake', () => {
    const managers = [
      { userId: 'WA-023', governorate: normalizeAdminDataZone('الإسكندرية') },
    ];
    assert.deepEqual(findManagerForGovernorate(managers, 'الإسكندرية'), {
      userId: 'WA-023',
      governorate: 'الإسكندرية',
    });
    assert.equal(
      resolveIntakeNotificationTarget(managers, 'الإسكندرية'),
      'WA-023'
    );
    assert.equal(
      canManagerAccessCandidate(
        normalizeAdminDataZone('الإسكندرية'),
        'الإسكندرية'
      ),
      true
    );
    assert.equal(
      canManagerAccessCandidate(
        normalizeAdminDataZone('الإسكندرية'),
        'القاهرة'
      ),
      false
    );
  });
});

describe('general manager covering all governorates (WA-020)', () => {
  // WA-020's dataZone is all four governorates, pipe-separated. Matching
  // must treat it as a list, not one literal string.
  const allGov = normalizeAdminDataZone(
    'الإسكندرية|القاهرة|المنصورة'
  );
  const managers = [
    { userId: 'WA-020', governorate: allGov },
    { userId: 'WA-023', governorate: 'الإسكندرية' },
  ];
  it('general manager matches every governorate', () => {
    for (const g of ['الإسكندرية', 'القاهرة', 'المنصورة']) {
      assert.equal(canManagerAccessCandidate(allGov, g), true);
    }
    assert.equal(canManagerAccessCandidate(allGov, 'أسوان'), false);
    assert.equal(
      findManagerForGovernorate(managers, 'القاهرة')?.userId,
      'WA-020'
    );
  });
  it('Alexandria has two managers, so its notification broadcasts', () => {
    assert.equal(
      resolveIntakeNotificationTarget(managers, 'الإسكندرية'),
      null
    );
    assert.equal(
      resolveIntakeNotificationTarget(managers, 'القاهرة'),
      'WA-020'
    );
  });
});
