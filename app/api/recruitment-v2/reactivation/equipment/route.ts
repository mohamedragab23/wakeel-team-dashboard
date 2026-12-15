import { requireManagerOrAdmin } from '@/lib/recruitmentV2/managerAccess';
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
import { getMohamedUserId } from '@/lib/recruitmentV2/config';
import {
  buildFunnelEvent,
  buildPendingDistributionNotificationRow,
  shouldNotifyReactivationPendingDistribution,
} from '@/lib/recruitmentV2/funnel';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';

export const dynamic = 'force-dynamic';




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
      // P2 follow-up — the reactivated rider only becomes
      // pending-distribution HERE (equipment re-issued), so the
      // activation-time admin notification never covered him. Notify
      // Mohamed (same إشعارات_التعيين pattern as the activation route's
      // P1-7 notification) exactly once, on the transition to re-issued
      // and only while he still has no supervisor.
      if (
        shouldNotifyReactivationPendingDistribution({
          equipmentReissued: reissued,
          wasEquipmentReissued: rec.equipmentReissued,
          distributedSupervisorCode: rec.distributedSupervisorCode,
        })
      ) {
        await store.appendNotificationRow(
          buildPendingDistributionNotificationRow({
            candidateName: rec.fullName,
            riderCode: rec.riderCode,
            governorate: rec.governorate,
            mohamedUserId: getMohamedUserId(),
            createdAtIso: new Date().toISOString(),
          })
        );
      }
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
