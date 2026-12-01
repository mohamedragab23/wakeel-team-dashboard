/**
 * Link existing Candidate → authoritative live riderCode.
 * Explicit confirmation required. No fuzzy merge. No Liability / money.
 *
 * Roles (P1-4, 2026-12-01): admin (all), recruitment_manager (his own
 * governorate(s) only — JWT dataZone), advertising_girl (her own intake
 * entries only — candidate's sourceGirl, V2 col 52). Scoping is enforced
 * in lib/recruitment/linkRiderCode.ts; the route supplies the inputs
 * (dataZone from the JWT, sourceGirl from the candidate row for girls).
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import {
  assertAdvertisingGirlApiAccess,
  assertRecruitmentApiAccess,
  actorFromJwt,
} from '@/lib/recruitment/recruitmentAuth';
import { resolveRouteId } from '@/lib/recruitment/routeParams';
import { linkCandidateToAuthoritativeRiderCode } from '@/lib/recruitment/linkRiderCode';
import { CANDIDATE_V2_COLS, getRecruitmentV2Store } from '@/lib/recruitmentV2/store';

export const dynamic = 'force-dynamic';

type RouteCtx = { params: Promise<{ id: string }> | { id: string } };

type Decoded = {
  role?: string;
  code?: string;
  name?: string;
  dataZone?: string;
};

export async function POST(request: NextRequest, ctx: RouteCtx) {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
    }
    const decoded = verifyToken(token) as Decoded | null;
    // Girls have their own auth path (assertRecruitmentApiAccess rejects
    // advertising_girl); managers/admins use the recruitment path.
    const denied =
      decoded?.role === 'advertising_girl'
        ? await assertAdvertisingGirlApiAccess(decoded)
        : await assertRecruitmentApiAccess(decoded);
    if (denied) return denied;

    if (
      decoded?.role !== 'admin' &&
      decoded?.role !== 'recruitment_manager' &&
      decoded?.role !== 'advertising_girl'
    ) {
      return NextResponse.json(
        { success: false, error: 'ربط كود المندوب متاح للأدمن ومسئول التعيينات وفتيات الإعلانات فقط' },
        { status: 403 }
      );
    }

    const id = await resolveRouteId(ctx.params);
    const body = await request.json();
    const actor = actorFromJwt(decoded);

    // For girls the lib needs the candidate's sourceGirl (V2 col 52) to
    // prove the entry is hers; the legacy Candidate record has no such
    // field, so read the candidate row here. A missing row is a 404.
    let candidateSourceGirl: string | undefined;
    if (decoded.role === 'advertising_girl') {
      const store = getRecruitmentV2Store();
      const rows = await store.listCandidateRows();
      const row = rows.find((r) => String(r[0] ?? '').trim() === id);
      if (!row) {
        return NextResponse.json({ success: false, error: 'المرشح غير موجود' }, { status: 404 });
      }
      candidateSourceGirl = String(row[CANDIDATE_V2_COLS.sourceGirl] ?? '').trim();
    }

    const result = await linkCandidateToAuthoritativeRiderCode({
      candidateId: id,
      riderCode: String(body.riderCode ?? ''),
      confirmRiderCode: String(body.confirmRiderCode ?? ''),
      confirmLiveRiderExists: body.confirmLiveRiderExists === true,
      confirmOverwriteExistingCode: body.confirmOverwriteExistingCode === true,
      actor: { ...actor, role: String(decoded.role || '') },
      actorGovernorate: String(decoded.dataZone ?? ''),
      candidateSourceGirl,
    });

    if (!result.ok) {
      const status =
        result.code === 'FORBIDDEN'
          ? 403
          : result.code === 'CANDIDATE_NOT_FOUND'
            ? 404
            : 400;
      return NextResponse.json(
        { success: false, code: result.code, error: result.error },
        { status }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        candidateId: result.candidate.id,
        riderCode: result.candidate.riderCode,
        previousRiderCode: result.previousRiderCode,
        liveRiderNameSnapshot: result.liveRiderNameSnapshot,
      },
      financialSideEffects: result.financialSideEffects,
      note: 'Linked riderCode only. Security / activation / Ops supervisor / Liability unchanged.',
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
