/**
 * Recruitment V2 — advertising girls' ads API (Phase 2).
 *
 * GET: the logged-in girl's own ads (she sees only her own).
 * POST: the girl registers an ad / Facebook page she manages, with the
 * WhatsApp number linked to it (Mohamed §6.1 — each girl has a WhatsApp
 * number linked to a different page).
 *
 * Role: advertising_girl only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdvertisingGirlApiAccess } from '@/lib/recruitment/recruitmentAuth';
import { getRecruitmentV2Store, type Ad } from '@/lib/recruitmentV2/store';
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

export async function GET(request: NextRequest) {
  const auth = await requireGirl(request);
  if (!auth.ok) return auth.response;
  try {
    const store = getRecruitmentV2Store();
    const ads = await store.listAds({ girlUserId: String(auth.decoded.code ?? '') });
    return NextResponse.json({ success: true, data: ads });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireGirl(request);
  if (!auth.ok) return auth.response;
  try {
    const body = (await request.json()) as {
      title?: string;
      facebookPage?: string;
      whatsappNumber?: string;
    };
    const title = String(body.title ?? '').trim();
    const whatsappNumber = String(body.whatsappNumber ?? '').trim();
    const facebookPage = String(body.facebookPage ?? '').trim();
    if (!title) throw new RecruitmentV2Error('عنوان الإعلان مطلوب');
    if (!whatsappNumber) throw new RecruitmentV2Error('رقم الواتساب المرتبط بالإعلان مطلوب');
    const ad: Ad = {
      adId: `ad_${randomUUID()}`,
      title,
      facebookPage,
      whatsappNumber,
      girlName: String(auth.decoded.name ?? auth.decoded.code ?? ''),
      girlUserId: String(auth.decoded.code ?? ''),
      active: true,
      createdAt: new Date().toISOString(),
      createdBy: String(auth.decoded.code ?? ''),
    };
    await getRecruitmentV2Store().appendAd(ad);
    return NextResponse.json({ success: true, data: ad });
  } catch (e) {
    if (e instanceof RecruitmentV2Error) {
      return NextResponse.json({ success: false, error: e.message }, { status: 400 });
    }
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
