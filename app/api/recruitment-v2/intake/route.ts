/**
 * Recruitment V2 — girl intake API (Phase 2).
 *
 * POST: a logged-in advertising girl enters an applicant she contacted on
 * WhatsApp / social (Mohamed §6.1). Writes, in order:
 *   1. a candidate row in مرشحين_التعيين (52 legacy cols + 5 V2 cols,
 *      sourceGirl = the girl, sourceAdId = the ad, papersStatus incomplete);
 *   2. a `girl_intake` funnel event (Phase 1 builder — idempotent by eventId);
 *   3. a notification row in إشعارات_التعيين for the recruitment manager
 *      of that governorate (targetRole recruitment_manager; broadcast when
 *      no manager is registered for the governorate).
 * Duplicate phone → 409 (the existing duplicate guard: never merge).
 *
 * GET: the girl's own intakes only (newest first), each with its latest
 * contact status from the funnel log.
 *
 * Role: advertising_girl only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdvertisingGirlApiAccess } from '@/lib/recruitment/recruitmentAuth';
import {
  buildIntakeCandidate,
  generateCandidateId,
  isDuplicatePhone,
  validateIntakeInput,
  type IntakeInput,
} from '@/lib/recruitmentV2/intake';
import {
  buildGirlIntakeEvent,
  buildIntakeNotificationRow,
  eventsForCandidate,
} from '@/lib/recruitmentV2/funnel';
import {
  CANDIDATE_V2_COLS,
  getRecruitmentV2Store,
} from '@/lib/recruitmentV2/store';
import { resolveGovernorateManager } from '@/lib/recruitmentV2/roles';
import { RecruitmentV2Error } from '@/lib/recruitmentV2/errors';

export const dynamic = 'force-dynamic';

type Decoded = { role?: string; code?: string; name?: string };

async function requireGirl(request: NextRequest): Promise<
  | { ok: true; decoded: Decoded }
  | { ok: false; response: NextResponse }
> {
  const token = extractBearerToken(request);
  if (!token) {
    return { ok: false, response: NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 }) };
  }
  const decoded = verifyToken(token) as Decoded | null;
  const denied = await assertAdvertisingGirlApiAccess(decoded);
  if (denied) return { ok: false, response: denied };
  return { ok: true, decoded: decoded as Decoded };
}

const PHONE_COL = 2;
const GOVERNORATE_COL = 24;

export async function GET(request: NextRequest) {
  const auth = await requireGirl(request);
  if (!auth.ok) return auth.response;
  try {
    const girlId = String(auth.decoded.code ?? '');
    const store = getRecruitmentV2Store();
    const rows = await store.listCandidateRows();
    const mine = rows.filter((r) => String(r[CANDIDATE_V2_COLS.sourceGirl] ?? '').trim() === girlId);
    // Fetch the events tab once for all of this girl's candidates.
    const allEvents = await store.listFunnelEvents();
    const out = [];
    for (const row of mine) {
      const candidateId = String(row[0] ?? '').trim();
      const contacts = eventsForCandidate(allEvents, candidateId).filter((e) => e.type === 'manager_contact');
      const last = contacts[contacts.length - 1];
      out.push({
        candidateId,
        fullName: String(row[1] ?? ''),
        phone: String(row[PHONE_COL] ?? ''),
        governorate: String(row[GOVERNORATE_COL] ?? ''),
        adId: String(row[CANDIDATE_V2_COLS.sourceAdId] ?? ''),
        vehiclePlan: String(row[CANDIDATE_V2_COLS.vehiclePlan] ?? ''),
        vehicleType: String(row[22] ?? ''),
        papersStatus: String(row[CANDIDATE_V2_COLS.papersStatus] ?? ''),
        appointmentStatus: String(row[CANDIDATE_V2_COLS.appointmentStatus] ?? ''),
        contacted: last ? !!last.payload?.contacted : null,
        lastOutcome: last ? String(last.payload?.outcome ?? '') : null,
        createdAt: String(row[19] ?? ''),
      });
    }
    out.reverse();
    return NextResponse.json({ success: true, data: out });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireGirl(request);
  if (!auth.ok) return auth.response;
  try {
    const body = (await request.json()) as IntakeInput & { adTitle?: string };
    const input: IntakeInput = {
      fullName: String(body.fullName ?? ''),
      phone: String(body.phone ?? ''),
      governorate: String(body.governorate ?? ''),
      zone: String(body.zone ?? ''),
      adId: String(body.adId ?? ''),
      adTitle: String(body.adTitle ?? ''),
      notes: String(body.notes ?? ''),
      workedBefore:
        body.workedBefore === 'نعم' ? 'نعم' : body.workedBefore === 'لا' ? 'لا' : undefined,
      vehiclePlan: String(body.vehiclePlan ?? ''),
    };
    const problems = validateIntakeInput(input);
    if (problems.length) {
      return NextResponse.json({ success: false, error: problems.join(' — ') }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const existingRows = await store.listCandidateRows();
    if (isDuplicatePhone(input.phone, existingRows.map((r) => String(r[PHONE_COL] ?? '')))) {
      return NextResponse.json(
        { success: false, error: 'رقم التليفون ده مسجل قبل كده لمتقدم تاني — راجع مسئول التعيينات قبل ما تسجله تاني' },
        { status: 409 }
      );
    }
    const girlId = String(auth.decoded.code ?? '');
    const girlName = String(auth.decoded.name ?? girlId);
    const candidateId = generateCandidateId();
    const { row58, vehiclePlan } = buildIntakeCandidate(input, girlId, candidateId);
    await store.appendCandidateRow(row58);

    const event = buildGirlIntakeEvent({
      candidateId,
      girlUserId: girlId,
      adId: input.adId || undefined,
      governorate: input.governorate,
    });
    await store.appendFunnelEvent(event);

    const managers = await store.listManagers();
    // Dedicated governorate manager first (WA-023 for Alexandria), so
    // the notification does not go to the general manager (WA-020)
    // just because he is listed first and covers all governorates.
    const manager = resolveGovernorateManager(managers, input.governorate);
    const notificationRow = buildIntakeNotificationRow({
      candidateId,
      candidateName: input.fullName,
      girlName,
      adTitle: input.adTitle || input.adId,
      governorate: input.governorate,
      managerUserCode: manager?.userId ?? null,
    });
    await store.appendNotificationRow(notificationRow);

    return NextResponse.json({
      success: true,
      data: { candidateId, vehiclePlan, notifiedManager: manager?.userId ?? null },
    });
  } catch (e) {
    if (e instanceof RecruitmentV2Error) {
      return NextResponse.json({ success: false, error: e.message }, { status: 400 });
    }
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
