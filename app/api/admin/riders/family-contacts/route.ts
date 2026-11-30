/**
 * Admin Riders — family (emergency) contacts for one rider (Phase 4).
 *
 * GET ?riderCode= — read-only. This closes the plan §4.5 gap: rider-360
 * already shows family contacts, but the NORMAL rider search
 * (قائمة المناديب) did not.
 *
 * Sources (display only — nothing here edits family data):
 * - Names/relationships/phones: the legacy `جهات_اتصال_المرشحين` tab,
 *   via the candidate linked by rider code (ACTIVE contacts only, max 3).
 * - Cross-check: the V2 insurance declaration doc
 *   (`مستندات_المرشحين_V2`, docType `insurance_declaration`) and the
 *   family-contacts count recorded on it.
 *
 * States are explicit, never guessed:
 * - `recorded` — contacts found (with the source label "ورقة إقرار
 *   التأمين ضد الحوادث").
 * - `not_recorded` — no contacts: either no candidate file is linked to
 *   this rider code, or the candidate file has no active contacts. The
 *   note says which.
 * - `mismatch: true` — the insurance declaration says N contacts were
 *   recorded but the contacts tab is empty (fix from the candidate's
 *   documents screen, not from here).
 *
 * Fail-closed: a Sheets failure throws → 500, never an empty list passed
 * off as "not recorded". (Known limitation, same as rider-360: the legacy
 * candidate/contacts readers return [] silently on a read failure — plan
 * §3.9 — so a total read outage would look like "no candidate file"
 * instead of an error. The V2 docs read IS fail-closed.)
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { findCandidateByRiderCode } from '@/lib/equipmentLiability/store';
import { listByCandidate } from '@/lib/recruitment/contactsStore';
import { buildFamilyContactsView } from '@/lib/recruitmentV2/familyContacts';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
    }
    const decoded = verifyToken(token);
    if (!decoded || decoded.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
    }
    const denied = await assertAdminApiAccess(decoded, 'riders');
    if (denied) return denied;

    const riderCode = normalizeRiderCodeForPerformance(
      request.nextUrl.searchParams.get('riderCode') || ''
    );
    if (!riderCode) {
      return NextResponse.json(
        { success: false, error: 'كود المندوب مطلوب' },
        { status: 400 }
      );
    }

    const candidate = await findCandidateByRiderCode(riderCode);
    const contacts = candidate ? await listByCandidate(candidate.id) : [];
    const store = getRecruitmentV2Store();
    const docs = candidate ? await store.listDocs(candidate.id) : [];
    const insuranceDocs = docs.filter((d) => d.docType === 'insurance_declaration');

    const view = buildFamilyContactsView({
      riderCode,
      candidateId: candidate?.id ?? null,
      contacts,
      insuranceDocs,
    });
    return NextResponse.json({
      success: true,
      data: {
        ...view,
        riderName: candidate?.fullName ?? null,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    console.error('[riders/family-contacts]', msg);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
