/**
 * Recruitment V2 — reactivation equipment API (Phase 3).
 *
 * POST { reactivationId, equipmentReissued, equipmentNote? }: the
 * recruitment manager records whether equipment was RE-ISSUED to the
 * reactivated rider (the equipment V2 delivery flow itself already
 * exists for the actual delivery). Once marked re-issued, the rider
 * leaves the ready-for-pickup list.
 *
 * Role: recruitment_manager (scoped) or admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import { buildFunnelEvent } from '@/lib/recruitmentV2/funnel';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';

export const dynamic = 'force-dynamic';

type Decoded = { role?: string; code?: string; name?: string; dataZone?: string };

async function requireManagerOrAdmin(request: NextRequest): Promise<
  | { ok: true; decoded: Decoded }
  | { ok: false; response: NextResponse }
> {
  const token = extractBearerToken(request);
  if (!token) {
    return { ok: false, response: NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 }) };
  }
  const decoded = verifyToken(token) as Decoded | null;
  const denied = await assertRecruitmentApiAccess(decoded);
  if (denied) return { ok: false, response: denied };
  const role = decoded?.role ?? '';
  if (role !== 'admin' && role !== 'recruitment_manager') {
    return { ok: false, response: NextResponse.json({ success: false, error: 'مسئول التعيينات أو الأدمن فقط' }, { status: 403 }) };
  }
  return { ok: true, decoded: decoded as Decoded };
}

export async function POST(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const body = (await request.json()) as {
      reactivationId?: string;
      equipmentReissued?: boolean;
      equipmentNote?: string;
    };
    const reactivationId = String(body.reactivationId ?? '').trim();
    if (!reactivationId) {
      return NextResponse.json({ success: false, error: 'معرّف إعادة التفعيل مطلوب' }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const rec = (await store.listReactivations()).find(
      (r) => r.reactivationId === reactivationId
    );
    if (!rec) {
      return NextResponse.json({ success: false, error: 'إعادة التفعيل غير موجودة' }, { status: 404 });
    }
    if (auth.decoded.role === 'recruitment_manager') {
      const gov = String(auth.decoded.dataZone ?? '').trim();
      if (!gov || !canManagerAccessCandidate(gov, rec.governorate)) {
        return NextResponse.json({ success: false, error: 'هذا الطيار مش من محافظتك' }, { status: 403 });
      }
    }
    const reissued = body.equipmentReissued === true;
    const note = String(body.equipmentNote ?? '').trim();
    await store.updateReactivationCells(reactivationId, {
      9: reissued ? 'yes' : 'no',
      10: note,
    });
    if (reissued) {
      await store.appendFunnelEvent(
        buildFunnelEvent({
          candidateId: reactivationId,
          type: 'equipment_received',
          actorUserId: String(auth.decoded.code ?? ''),
          actorRole: String(auth.decoded.role ?? ''),
          governorate: rec.governorate,
          note: `إعادة صرف معدات للطيار المعاد تفعيله ${rec.fullName} (كود ${rec.riderCode})${note ? ` — ${note}` : ''}`,
        })
      );
    }
    return NextResponse.json({
      success: true,
      data: { reactivationId, equipmentReissued: reissued, equipmentNote: note },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
