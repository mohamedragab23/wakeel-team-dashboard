/**
 * Recruitment V2 — roles and scoping (pure, Phase 1).
 *
 * Fixes the fragile recruitment-manager recognition (plan §3.6): the old code
 * required the Admins-sheet permissions cell to EQUAL `recruitment_manager`
 * exactly, so any extra permission text in the same cell made the account
 * log in as admin instead. Recognition is now token-based: the token only
 * needs to be present in the permission list.
 *
 * New role (Mohamed §6.1): `advertising_girl` — advertising girls get
 * dashboard accounts and enter the applicants they talk to on WhatsApp /
 * social pages; a girl sees only her own entries.
 *
 * Scoping (Mohamed §6.7): ONE recruitment manager per governorate — a manager
 * sees/edits only candidates in his governorate. Admin sees all.
 */

export const RECRUITMENT_MANAGER_TOKEN = 'recruitment_manager';
export const ADVERTISING_GIRL_TOKEN = 'advertising_girl';

export type RecruitmentRole = 'recruitment_manager' | 'advertising_girl' | 'admin';

/**
 * Split a permissions cell into lowercase tokens. Separators: comma,
 * semicolon, whitespace, pipe. A leading `role:` prefix on a token is
 * stripped, so both `recruitment_manager` and `role:recruitment_manager`
 * (and `role:RECRUITMENT_MANAGER|limited:recruitment`) match.
 */
export function splitPermissionTokens(
  permissions: string | null | undefined
): string[] {
  const raw = String(permissions ?? '').trim();
  if (!raw) return [];
  return raw
    .split(/[,;\s|]+/)
    .map((t) => t.trim().toLowerCase().replace(/^role:/, ''))
    .filter(Boolean);
}

/** True when the exact token is present in the permission list. */
export function hasPermissionToken(
  permissions: string | null | undefined,
  token: string
): boolean {
  const want = String(token).trim().toLowerCase();
  if (!want) return false;
  return splitPermissionTokens(permissions).includes(want);
}

/** Robust recruitment-manager recognition — replaces the old exact `===` match. */
export function isRecruitmentManagerPermissions(
  permissions: string | null | undefined
): boolean {
  return hasPermissionToken(permissions, RECRUITMENT_MANAGER_TOKEN);
}

/** Advertising-girl recognition (new role, Mohamed §6.1). */
export function isAdvertisingGirlPermissions(
  permissions: string | null | undefined
): boolean {
  return hasPermissionToken(permissions, ADVERTISING_GIRL_TOKEN);
}

/**
 * Derive the recruitment role from a permissions cell. Manager wins when
 * both tokens are present (a person should never hold both — that is a
 * configuration error the admin must fix).
 */
export function deriveRecruitmentRole(
  permissions: string | null | undefined
): RecruitmentRole {
  if (isRecruitmentManagerPermissions(permissions)) return 'recruitment_manager';
  if (isAdvertisingGirlPermissions(permissions)) return 'advertising_girl';
  return 'admin';
}

/**
 * Normalize a governorate name for comparison: trim, collapse whitespace,
 * unify alef forms (أإآ → ا), ة → ه, ى → ي, lowercase Latin.
 * This makes "الإسكندرية" and "الاسكندرية" the same governorate.
 */
export function normalizeGovernorate(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

/**
 * A manager's governorate value is a pipe-separated list (dataZone can hold
 * several governorates — e.g. a general manager covering all of them).
 * Split + normalize each part; empty parts dropped.
 */
export function splitManagerGovernorates(value: unknown): string[] {
  return String(value ?? '')
    .split(/[|;\n\r]+/)
    .map((x) => normalizeGovernorate(x))
    .filter(Boolean);
}

/**
 * Can this recruitment manager see/edit this candidate?
 * The candidate's governorate must be one of the manager's governorates
 * after normalization. Fail closed: an unconfigured manager (empty
 * governorate) or a candidate without a governorate is visible to nobody
 * but admin.
 */
export function canManagerAccessCandidate(
  managerGovernorate: unknown,
  candidateGovernorate: unknown
): boolean {
  const c = normalizeGovernorate(candidateGovernorate);
  if (!c) return false;
  return splitManagerGovernorates(managerGovernorate).includes(c);
}

/** An advertising girl sees only entries she created herself. */
export function canGirlAccessEntry(
  girlUserId: unknown,
  entryCreatedByUserId: unknown
): boolean {
  const g = String(girlUserId ?? '').trim();
  const e = String(entryCreatedByUserId ?? '').trim();
  if (!g || !e) return false;
  return g === e;
}

export type ManagerProfile = { userId: string; governorate: string };

/** First manager registered for a governorate, or null when none. */
export function findManagerForGovernorate(
  managers: readonly ManagerProfile[],
  governorate: unknown
): ManagerProfile | null {
  const want = normalizeGovernorate(governorate);
  if (!want) return null;
  for (const m of managers) {
    if (splitManagerGovernorates(m.governorate).includes(want)) return m;
  }
  return null;
}

/**
 * The dedicated manager for a governorate: the manager whose dataZone
 * list has EXACTLY one entry, equal to the target governorate. A general
 * manager (WA-020, dataZone = all 3 governorates) is never dedicated —
 * he covers the governorate, but he is not its manager.
 */
export function findDedicatedManagerForGovernorate(
  managers: readonly ManagerProfile[],
  governorate: unknown
): ManagerProfile | null {
  const want = normalizeGovernorate(governorate);
  if (!want) return null;
  for (const m of managers) {
    const zones = splitManagerGovernorates(m.governorate);
    if (zones.length === 1 && zones[0] === want) return m;
  }
  return null;
}

/**
 * Who should a girl-intake notification go to? The governorate's
 * dedicated manager first (walkthrough 2026-12-01: the old
 * first-match lookup returned WA-020, the general manager listed
 * before WA-023, so Alexandria notifications went to the wrong
 * manager). Falls back to the first manager covering the governorate
 * when there is no dedicated one (e.g. only the general manager),
 * else null (broadcast).
 */
export function resolveGovernorateManager(
  managers: readonly ManagerProfile[],
  governorate: unknown
): ManagerProfile | null {
  return (
    findDedicatedManagerForGovernorate(managers, governorate) ??
    findManagerForGovernorate(managers, governorate)
  );
}

/**
 * Who should a girl-intake notification be addressed to?
 * Exactly one manager for the governorate → that manager's userId.
 * None, or more than one (e.g. a general manager covering all governorates
 * plus the governorate's own manager) → null, meaning broadcast to all
 * recruitment managers.
 */
export function resolveIntakeNotificationTarget(
  managers: readonly ManagerProfile[],
  governorate: unknown
): string | null {
  const want = normalizeGovernorate(governorate);
  if (!want) return null;
  const matches = managers.filter((m) =>
    splitManagerGovernorates(m.governorate).includes(want)
  );
  if (matches.length !== 1) return null;
  return matches[0].userId;
}
