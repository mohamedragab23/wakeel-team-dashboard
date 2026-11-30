/**
 * Recruitment V2 — funnel dashboard API (Phase 4).
 *
 * GET ?girlUserId=&adId=&governorate=&from=&to= (dates YYYY-MM-DD):
 * the funnel Mohamed asked for (plan §1.7 / §4.3): per girl, per ad, per
 * governorate, per date range — how many applicants each girl entered,
 * how many the manager contacted (and with what outcome), how many have
 * complete papers, how many attended the lecture, how many were
 * activated, how many actually started working — plus the flag list of
 * intakes the manager never followed up with.
 *
 * Every metric's definition lives in lib/recruitmentV2/funnelDashboard.ts.
 * Two things are HONESTLY NOT measurable and come back as `notRecorded`
 * instead of invented numbers: how many messaged / how many the girl
 * replied to (WhatsApp is not readable; no daily counter was built), and
 * appointments done (the appointment step has no write path yet).
 *
 * Role scoping: admin sees everything; a recruitment manager sees his
 * governorate(s) only (pipe-list aware — WA-020 sees all three); a girl
 * sees only her own numbers (forced server-side, she cannot ask for
 * another girl's user id). Girls are allowed on THIS route (unlike the
 * manager pages) because their own numbers are part of the spec.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertSessionVersionValid } from '@/lib/sessionVersion';
import { hasRecruitmentAccess } from '@/lib/recruitment/recruitmentAuth';
import { buildFunnelDashboard, type FunnelScope } from '@/lib/recruitmentV2/funnelDashboard';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';
import type { CandidateDoc } from '@/lib/recruitmentV2/documents';

export const dynamic = 'force-dynamic';

type Decoded = { role?: string; code?: string; name?: string; dataZone?: string; sv?: number };

async function requireFunnelAccess(request: NextRequest): Promise<
  | { ok: true; decoded: Decoded }
  | { ok: false; response: NextResponse }
> {
  const token = extractBearerToken(request);
  if (!token) {
    return { ok: false, response: NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 }) };
  }
  const decoded = verifyToken(token) as Decoded | null;
  if (!decoded?.role) {
    return { ok: false, response: NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 }) };
  }
  const svErr = await assertSessionVersionValid({
    role: decoded.role,
    code: decoded.code,
    sv: decoded.sv,
  });
  if (svErr) {
    return { ok: false, response: NextResponse.json({ success: false, error: svErr }, { status: 401 }) };
  }
  const role = decoded.role;
  if (role === 'advertising_girl') return { ok: true, decoded: decoded as Decoded };
  if (role === 'recruitment_manager') return { ok: true, decoded: decoded as Decoded };
  if (role === 'admin' && hasRecruitmentAccess(decoded)) {
    return { ok: true, decoded: decoded as Decoded };
  }
  return { ok: false, response: NextResponse.json({ success: false, error: 'لوحة الفانل متاحة للأدمن ومسئول التعيينات وبنات الإعلانات' }, { status: 403 }) };
}

export async function GET(request: NextRequest) {
  const auth = await requireFunnelAccess(request);
  if (!auth.ok) return auth.response;
  try {
    const decoded = auth.decoded;
    const params = request.nextUrl.searchParams;
    const scope: FunnelScope =
      decoded.role === 'advertising_girl'
        ? { role: 'advertising_girl', userId: String(decoded.code ?? '') }
        : decoded.role === 'recruitment_manager'
          ? { role: 'recruitment_manager', governorate: String(decoded.dataZone ?? '') }
          : { role: 'admin' };

    const store = getRecruitmentV2Store();
    const [candidateRows, events, ads, allDocs] = await Promise.all([
      store.listCandidateRows(),
      store.listFunnelEvents(),
      store.listAds(),
      store.listAllDocs(),
    ]);
    const docsByCandidate = new Map<string, CandidateDoc[]>();
    for (const doc of allDocs) {
      const list = docsByCandidate.get(doc.candidateId) ?? [];
      list.push(doc);
      docsByCandidate.set(doc.candidateId, list);
    }
    const dashboard = buildFunnelDashboard({
      candidateRows,
      events,
      ads: ads.map((a) => ({
        adId: a.adId,
        title: a.title,
        girlUserId: a.girlUserId,
        girlName: a.girlName,
      })),
      docsByCandidate,
      scope,
      filter: {
        girlUserId: params.get('girlUserId') ?? undefined,
        adId: params.get('adId') ?? undefined,
        governorate: params.get('governorate') ?? undefined,
        fromIso: params.get('from') ?? undefined,
        toIso: params.get('to') ?? undefined,
      },
    });
    return NextResponse.json({ success: true, data: dashboard });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    const status = /خارج محافظاتك|أرقامك انتي بس|غير مسجلة لحسابك/.test(msg) ? 403 : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
