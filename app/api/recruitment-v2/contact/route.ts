import { requireManagerOrAdmin } from '@/lib/recruitmentV2/managerAccess';
/**
 * Recruitment V2 — manager contact recording API (Phase 2).
 *
 * GET: the recruitment manager's active candidates — candidates of HIS
 * governorate only (governorate = the Admins sheet `dataZone` on his
 * account, per Mohamed §6.7: one manager per governorate), each with its
 * latest contact event. Admins see all governorates (dataZone filter
 * applies only to the manager role). This is every active candidate,
 * whether entered by an advertising girl or by the manager himself at
 * the office — the pipeline status (col 15) is the discriminator, not
 * sourceGirl (walkthrough 2026-12-01: office-entered candidates were
 * invisible on the lectures page because of the old sourceGirl filter).
 *
 * POST: the manager records the contact outcome for one of his intakes
 * (Phase 1 funnel engine — outcome text is ALWAYS required, even when he
 * did not contact the applicant). The event is the record; no legacy
 * candidate column is touched.
 *
 * Role: recruitment_manager (scoped) or admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import {
  eventsForCandidate,
  recordManagerContact,
} from '@/lib/recruitmentV2/funnel';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import { filterContactRows } from '@/lib/recruitmentV2/contactList';
import { findLinkedReactivation } from '@/lib/recruitmentV2/reactivationRouting';
import { getSheetData } from '@/lib/googleSheets';
import { ADMIN_SHEET_TAB_CANDIDATES, parseAdminsSheetDataMatrix } from '@/lib/adminsSheetParser';
import { isAdvertisingGirlPermissions } from '@/lib/recruitmentV2/roles';
import {
  CANDIDATE_V2_COLS,
  getRecruitmentV2Store,
} from '@/lib/recruitmentV2/store';

export const dynamic = 'force-dynamic';

type Decoded = { role?: string; code?: string; name?: string; dataZone?: string };



const PHONE_COL = 2;
const GOVERNORATE_COL = 24;
// 2026-12-02 — reactivation routing: workedBefore lives on col 23,
// the linked rider code on col 40 (written at activation / link time).
const WORKED_BEFORE_COL = 23;
const RIDER_CODE_COL = 40;

function managerGovernorate(decoded: Decoded): string {
  return String(decoded.dataZone ?? '').trim();
}

export async function GET(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const isManager = auth.decoded.role === 'recruitment_manager';
    const gov = managerGovernorate(auth.decoded);
    if (isManager && !gov) {
      return NextResponse.json(
        { success: false, error: 'المحافظة غير مسجلة لحسابك في شيت Admins (عمود dataZone) — اطلب من الأدمن تسجيلها' },
        { status: 400 }
      );
    }
    const store = getRecruitmentV2Store();
    const rows = await store.listCandidateRows();
    // Active candidates only (pipeline status col 15: '' or 'active'),
    // governorate-scoped for managers — office-entered candidates
    // (empty sourceGirl) are included, archived rows are not.
    const mine = filterContactRows(rows, { isManager, governorate: gov });
    // Resolve identity on the server; never accept the submitting girl's name from the client.
    const girlNames = new Map<string, string>();
    for (const tab of ADMIN_SHEET_TAB_CANDIDATES) {
      const adminRows = await getSheetData(tab, false, `${tab}!A:ZZ`);
      if (!adminRows.length) continue;
      for (const user of parseAdminsSheetDataMatrix(adminRows).admins) {
        if (isAdvertisingGirlPermissions(user.permissions) && user.code && user.name) {
          girlNames.set(user.code.trim().toUpperCase(), user.name.trim());
        }
      }
      break;
    }
    const girlTotals = new Map<string, { code: string; name: string; count: number }>();
    for (const row of rows) {
      const code = String(row[CANDIDATE_V2_COLS.sourceGirl] ?? '').trim();
      if (!code || !String(row[0] ?? '').trim()) continue;
      if (isManager && !canManagerAccessCandidate(gov, row[GOVERNORATE_COL])) continue;
      const key = code.toUpperCase();
      const previous = girlTotals.get(key);
      girlTotals.set(key, { code, name: girlNames.get(key) || code, count: (previous?.count || 0) + 1 });
    }
    // 2026-12-02 — reactivation routing: load the reactivation
    // records once (same governorate scoping as the reactivation GET)
    // so the lectures page can link each workedBefore candidate to
    // his record and route his lecture through the no-gate
    // reactivation flow instead of the generic gated route.
    const allReactivations = await store.listReactivations();
    const reactivations = isManager
      ? allReactivations.filter((r) => canManagerAccessCandidate(gov, r.governorate))
      : allReactivations;
    // Read the shared events tab once, rather than once per candidate.
    // A per-candidate Sheets read exhausts the per-user minute quota.
    const allEvents = await store.listFunnelEvents();
    const out = [];
    for (const row of mine) {
      const candidateId = String(row[0] ?? '').trim();
      const contacts = eventsForCandidate(allEvents, candidateId).filter((e) => e.type === 'manager_contact');
      const last = contacts[contacts.length - 1];
      const linkedReactivation = findLinkedReactivation(
        {
          riderCode: String(row[RIDER_CODE_COL] ?? ''),
          phone: String(row[PHONE_COL] ?? ''),
        },
        reactivations
      );
      out.push({
        candidateId,
        fullName: String(row[1] ?? ''),
        phone: String(row[PHONE_COL] ?? ''),
        governorate: String(row[GOVERNORATE_COL] ?? ''),
        sourceGirl: String(row[CANDIDATE_V2_COLS.sourceGirl] ?? ''),
        sourceGirlName: girlNames.get(String(row[CANDIDATE_V2_COLS.sourceGirl] ?? '').trim().toUpperCase()) || '',
        adId: String(row[CANDIDATE_V2_COLS.sourceAdId] ?? ''),
        papersStatus: String(row[CANDIDATE_V2_COLS.papersStatus] ?? ''),
        appointmentStatus: String(row[CANDIDATE_V2_COLS.appointmentStatus] ?? ''),
        contacted: last ? !!last.payload?.contacted : null,
        lastOutcome: last ? String(last.payload?.outcome ?? '') : null,
        lastContactAt: last ? String(last.createdAtIso ?? '') : null,
        createdAt: String(row[19] ?? ''),
        lecturePlannedDate: String(row[28] ?? ''),
        lectureDate: String(row[9] ?? ''),
        lectureAttendance: String(row[8] ?? ''),
        lectureConfirmed: String(row[29] ?? ''),
        // P2-11/P2-13 — the lectures page shows the absence reason and
        // the why-not-activated reason from this list response.
        lectureAbsenceReason: String(row[49] ?? ''),
        activationStatus: String(row[10] ?? ''),
        activationNotActivatedReason: String(row[50] ?? ''),
        riderCode: String(row[RIDER_CODE_COL] ?? ''),
        // 2026-12-02 — reactivation routing: 'نعم' means this
        // candidate worked at Talabat before; his lecture goes through
        // the reactivation flow (no papers gate). `reactivation` is
        // the linked record (by code, else by phone) or null when no
        // reactivation has been confirmed yet — the page then offers
        // the confirm action first.
        workedBefore: String(row[WORKED_BEFORE_COL] ?? ''),
        reactivation: linkedReactivation
          ? {
              reactivationId: linkedReactivation.reactivationId,
              riderCode: linkedReactivation.riderCode,
              lectureDateIso: linkedReactivation.lectureDateIso,
              lectureAttendance: linkedReactivation.lectureAttendance,
              lectureAbsenceReason: linkedReactivation.lectureAbsenceReason,
              activationDateIso: linkedReactivation.activationDateIso,
              activationConfirmed: linkedReactivation.activationConfirmed,
            }
          : null,
      });
    }
    out.reverse();
    return NextResponse.json({ success: true, data: out, governorate: gov || null, girlTotals: [...girlTotals.values()] });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const body = (await request.json()) as {
      candidateId?: string;
      contacted?: boolean;
      outcome?: string;
    };
    const candidateId = String(body.candidateId ?? '').trim();
    if (!candidateId) {
      return NextResponse.json({ success: false, error: 'معرّف المرشح مطلوب' }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const rows = await store.listCandidateRows();
    const row = rows.find((r) => String(r[0] ?? '').trim() === candidateId);
    if (!row) {
      return NextResponse.json({ success: false, error: 'المرشح غير موجود' }, { status: 404 });
    }
    if (auth.decoded.role === 'recruitment_manager') {
      const gov = managerGovernorate(auth.decoded);
      if (!gov || !canManagerAccessCandidate(gov, String(row[GOVERNORATE_COL] ?? ''))) {
        return NextResponse.json({ success: false, error: 'هذا المتقدم مش من محافظتك' }, { status: 403 });
      }
    }
    const existing = await store.listFunnelEvents(candidateId);
    const result = recordManagerContact(existing, {
      candidateId,
      managerUserId: String(auth.decoded.code ?? ''),
      contacted: body.contacted === true,
      outcome: String(body.outcome ?? ''),
    });
    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }
    await store.appendFunnelEvent(result.event);
    return NextResponse.json({ success: true, data: result.event });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
