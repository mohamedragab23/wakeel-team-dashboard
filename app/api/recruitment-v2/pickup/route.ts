/**
 * Recruitment V2 — ready-for-pickup API (Phase 3).
 *
 * GET: the ready-for-pickup list — this REPLACES Mohamed's
 * «متابعة التعيينات» WhatsApp post (plan §6.10): activated riders
 * awaiting equipment pickup + reactivated riders whose equipment was
 * not re-issued (marked as reactivation). Scoped by the manager's
 * governorate (pipe-list aware — WA-020 sees all three); admin sees all.
 *
 * POST { kind: 'new' | 'reactivation', candidateId | reactivationId,
 *        contacted, outcome }: the manager records the contact outcome
 * with the rider (outcome text always required). Funnel event
 * 'pickup_contact' is the record.
 *
 * Role: recruitment_manager (scoped) or admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import { buildFunnelEvent } from '@/lib/recruitmentV2/funnel';
import { buildPickupList } from '@/lib/recruitmentV2/pickup';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';

export const dynamic = 'force-dynamic';

type Decoded = { role?: string; code?: string; name?: string; dataZone?: string };

const GOVERNORATE_COL = 24;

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

export async function GET(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const isManager = auth.decoded.role === 'recruitment_manager';
    const gov = String(auth.decoded.dataZone ?? '').trim();
    if (isManager && !gov) {
      return NextResponse.json(
        { success: false, error: 'المحافظة غير مسجلة لحسابك في شيت Admins (عمود dataZone) — اطلب من الأدمن تسجيلها' },
        { status: 400 }
      );
    }
    const store = getRecruitmentV2Store();
    const rows = await store.listCandidateRows();
    const candidates = rows.map((r) => ({
      candidateId: String(r[0] ?? '').trim(),
      fullName: String(r[1] ?? ''),
      phone: String(r[2] ?? ''),
      governorate: String(r[GOVERNORATE_COL] ?? ''),
      zone: String(r[25] ?? ''),
      activationStatus: String(r[10] ?? ''),
      activationDate: String(r[11] ?? ''),
      equipmentStatus: String(r[12] ?? ''),
      riderCode: String(r[40] ?? ''),
      // P1-9: the pickup list shows only distributed riders (col 36).
      finalAssignedSupervisorCode: String(r[36] ?? ''),
    }));
    const reactivations = (await store.listReactivations()).map((r) => ({
      reactivationId: r.reactivationId,
      riderCode: r.riderCode,
      fullName: r.fullName,
      phone: r.phone,
      governorate: r.governorate,
      zone: r.zone,
      reactivatedAtIso: r.reactivatedAtIso,
      equipmentReissued: r.equipmentReissued,
      // Repeated-lecture gate (Mohamed 2026-12-01): pickup only after
      // the lecture was attended AND the activation was confirmed.
      lectureAttendance: r.lectureAttendance,
      activationConfirmed: r.activationConfirmed,
      // P2-15: supervisor (if already distributed after pickup) so the
      // delivery form can prefill it.
      distributedSupervisorCode: r.distributedSupervisorCode,
    }));
    const list = buildPickupList(
      candidates,
      reactivations,
      isManager ? gov : undefined
    );
    return NextResponse.json({ success: true, data: list, governorate: gov || null });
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
      kind?: string;
      candidateId?: string;
      reactivationId?: string;
      contacted?: boolean;
      outcome?: string;
    };
    const kind = String(body.kind ?? 'new').trim();
    const outcome = String(body.outcome ?? '').trim();
    if (!outcome) {
      return NextResponse.json(
        { success: false, error: 'نتيجة التواصل مطلوبة (اكتب رد الطيار حتى لو لم يتم التواصل)' },
        { status: 400 }
      );
    }
    const store = getRecruitmentV2Store();
    let targetId = '';
    let governorate = '';
    if (kind === 'reactivation') {
      const reactivationId = String(body.reactivationId ?? '').trim();
      if (!reactivationId) {
        return NextResponse.json({ success: false, error: 'معرّف إعادة التفعيل مطلوب' }, { status: 400 });
      }
      const rec = (await store.listReactivations()).find(
        (r) => r.reactivationId === reactivationId
      );
      if (!rec) {
        return NextResponse.json({ success: false, error: 'إعادة التفعيل غير موجودة' }, { status: 404 });
      }
      targetId = reactivationId;
      governorate = rec.governorate;
    } else if (kind === 'new') {
      const candidateId = String(body.candidateId ?? '').trim();
      if (!candidateId) {
        return NextResponse.json({ success: false, error: 'معرّف المرشح مطلوب' }, { status: 400 });
      }
      const rows = await store.listCandidateRows();
      const row = rows.find((r) => String(r[0] ?? '').trim() === candidateId);
      if (!row) {
        return NextResponse.json({ success: false, error: 'المرشح غير موجود' }, { status: 404 });
      }
      targetId = candidateId;
      governorate = String(row[GOVERNORATE_COL] ?? '');
    } else {
      return NextResponse.json({ success: false, error: 'النوع غير معروف (new أو reactivation)' }, { status: 400 });
    }
    if (auth.decoded.role === 'recruitment_manager') {
      const gov = String(auth.decoded.dataZone ?? '').trim();
      if (!gov || !canManagerAccessCandidate(gov, governorate)) {
        return NextResponse.json({ success: false, error: 'هذا الطيار مش من محافظتك' }, { status: 403 });
      }
    }
    const event = buildFunnelEvent({
      candidateId: targetId,
      type: 'pickup_contact',
      actorUserId: String(auth.decoded.code ?? ''),
      actorRole: String(auth.decoded.role ?? ''),
      governorate,
      payload: { contacted: body.contacted === true, outcome },
    });
    await store.appendFunnelEvent(event);
    return NextResponse.json({ success: true, data: event });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
