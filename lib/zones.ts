export const ZONE_OPTIONS = [
  'Ain shams',
  'Alexandria',
  'El rehab city',
  'Heliopolis',
  'Mansoura',
  'Nasr city',
  'Tagammoa golden square',
] as const;

export type ZoneOption = (typeof ZONE_OPTIONS)[number];

/**
 * Old spellings still present in sheet data, canonicalized to the
 * spelling Mohamed confirmed (Tagammoa, single m). The supervisors sheet
 * and old admin rows contain both 'Tagammaa' and 'Tagammoa'.
 */
export const ZONE_ALIASES: Record<string, ZoneOption> = {
  'Tagammaa golden square': 'Tagammoa golden square',
};

export function canonicalZoneName(v: unknown): string {
  const s = String(v ?? '').trim();
  return ZONE_ALIASES[s] ?? s;
}

export function isAllowedZone(v: unknown): v is ZoneOption {
  const s = String(v ?? '').trim();
  return (ZONE_OPTIONS as readonly string[]).includes(s);
}

/**
 * محافظات التعيينات (نفس قيم INTAKE_GOVERNORATES في lib/recruitmentV2/intake.ts).
 * مدير التعيينات يغطي محافظة واحدة، والمحافظة تُكتب عربي في عمود dataZone
 * بشيت Admins — فلازم الـ parser يحتفظ بيها، مش يرميها لأنها مش من زونات
 * الإنجليزي بتاعة نطاق الأدمن. ZONE_OPTIONS نفسها ماتتغيرش (فلتر الشفتات
 * القديم بيلف عليها وبيعامل أي قيمة زيادة كمنطقة قاهرة).
 */
export const RECRUITMENT_GOVERNORATES = [
  'الإسكندرية',
  'القاهرة',
  'المنصورة',
] as const;

/** نفس تطبيع الحروف العربي المستخدم في lib/recruitmentV2/roles.ts. */
function normalizeGovernorateKey(v: unknown): string {
  return String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

export function canonicalRecruitmentGovernorate(v: unknown): string | null {
  const key = normalizeGovernorateKey(v);
  if (!key) return null;
  for (const g of RECRUITMENT_GOVERNORATES) {
    if (normalizeGovernorateKey(g) === key) return g;
  }
  return null;
}

export function isRecruitmentGovernorate(v: unknown): boolean {
  return canonicalRecruitmentGovernorate(v) !== null;
}

/**
 * Parses admin scope cell: one zone, or several separated by | ; newline or comma.
 * Stored canonically as pipe-separated allowed zones only.
 * (Also keeps the 3 Arabic recruitment governorates, canonically spelled,
 * so a recruitment manager's dataZone survives parsing and matches the
 * intake governorate. ZONE_OPTIONS itself is unchanged.)
 */
export function parseAdminAllowedZonesList(v: unknown): ZoneOption[] {
  if (Array.isArray(v)) {
    v = (v as unknown[]).map((x) => String(x ?? '').trim()).filter(Boolean).join('|');
  }
  const s = String(v ?? '').trim();
  if (!s) return [];

  const chunks = s
    .split(/[|;\n\r]+/)
    .map((x) => x.trim())
    .filter(Boolean);

  const tokens: string[] = [];
  for (const c of chunks) {
    if (isAllowedZone(c)) {
      tokens.push(c);
      continue;
    }
    for (const part of c.split(',').map((x) => x.trim()).filter(Boolean)) {
      tokens.push(part);
    }
  }

  const out: ZoneOption[] = [];
  const seen = new Set<string>();
  for (const t of tokens) {
    // Old spelling → canonical (Tagammaa → Tagammoa).
    const z = canonicalZoneName(t);
    // محافظة تعيينات عربي → تتخزن بالشكل الرسمي (الإسكندرية مش الاسكندرية).
    const gov = canonicalRecruitmentGovernorate(z);
    if (gov) {
      if (seen.has(gov)) continue;
      seen.add(gov);
      // القيمة عربي مش ZoneOption إنجليزي، لكن الـ type بيتعامل مع dataZone
      // كسلسلة نصية في كل المستهلكين؛ الـ cast هنا مقصود وموثّق.
      out.push(gov as ZoneOption);
      continue;
    }
    if (!isAllowedZone(z) || seen.has(z)) continue;
    seen.add(z);
    out.push(z as ZoneOption);
  }
  return out;
}

/** Canonical string for sheet / JWT (empty = no restriction). */
export function serializeAdminAllowedZones(zones: Iterable<string>): string {
  const list = parseAdminAllowedZonesList(Array.from(zones).join('|'));
  return list.join('|');
}

/**
 * Admin scope (allowed zones): include supervisor if any stored zone intersects allowed.
 * Supports pipe-separated official zones in the supervisor sheet cell.
 */
export function supervisorZonesOverlapAllowed(
  supervisorRegionCell: unknown,
  allowedZones: readonly string[]
): boolean {
  const allowed = new Set(allowedZones.map((z) => String(z).trim()).filter(Boolean));
  if (allowed.size === 0) return true;
  const supList = parseAdminAllowedZonesList(supervisorRegionCell);
  if (supList.length > 0) {
    return supList.some((z) => allowed.has(z));
  }
  const raw = String(supervisorRegionCell ?? '').trim();
  if (!raw) return false;
  return allowed.has(raw);
}

/** Single-zone dropdown filter (شفتات / أداء المشرفين): row matches if it includes that zone. */
export function supervisorRowMatchesZoneFilter(supervisorRegionCell: unknown, zoneFilter: string): boolean {
  const z = String(zoneFilter || '').trim();
  if (!z || z === 'all') return true;
  const list = parseAdminAllowedZonesList(supervisorRegionCell);
  if (list.length > 0) {
    return list.some((x) => x === z);
  }
  return String(supervisorRegionCell ?? '').trim() === z;
}

