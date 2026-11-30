/**
 * Equipment V2 — delivery approval API (Phase 3, flow 1, second half).
 *
 * POST /api/equipment-v2/deliveries/[id]/approve
 * Body: { action: 'approve' | 'reject', reason?: string }
 *
 * MOHAMED ONLY. The named-approver gate (engine) refuses everyone else
 * and refuses everything when EQUIPMENT_V2_MOHAMED_USER_ID is unset.
 * Approval OPENS the liability (via createLiabilityOnApproval); a free
 * Talabat replacement opens NO liability (status 'approved_no_liability').
 * Idempotency: a delivery that is not 'pending_approval' is answered 409
 * and nothing is re-applied — re-approving can never double-open a
 * liability. A liability already stored for this deliveryId is also a 409.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { EquipmentV2Error } from '@/lib/equipmentV2/pricing';
import { createLiabilityOnApproval, requireNamedApprover } from '@/lib/equipmentV2/liability';
import { deliveryToLiabilityInput } from '@/lib/equipmentV2/deliveryRecording';
import {
  getV2Store,
  resolveV2PricingSnapshot,
} from '@/lib/equipmentV2/sheetsStoreV2';
import { appendAuditEntry } from '@/lib/equipmentV2/auditLog';
import { actorFromDecoded, getApproverConfig } from '@/lib/equipmentV2/config';

export const dynamic = 'force-dynamic';

type RouteCtx = { params: Promise<{ id: string }> | { id: string } };

async function resolveId(ctx: RouteCtx): Promise<string> {
  const params = await ctx.params;
  return String(params?.id ?? '').trim();
}

export async function POST(request: NextRequest, ctx: RouteCtx) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }
  const decoded = verifyToken(token) as { role?: string; code?: string; name?: string } | null;
  const access = await assertAdminApiAccess(decoded, 'equipment_liability');
  if (access) return access;

  try {
    const deliveryId = await resolveId(ctx);
    if (!deliveryId) {
      return NextResponse.json({ success: false, error: 'معرّف التسليم مطلوب' }, { status: 400 });
    }
    const body = await request.json().catch(() => ({}));
    const action = String(body?.action ?? '').trim();
    if (action !== 'approve' && action !== 'reject') {
      return NextResponse.json({ success: false, error: 'الإجراء لازم يكون approve أو reject' }, { status: 400 });
    }
    const reason = String(body?.reason ?? '').trim();

    const actor = actorFromDecoded(decoded);
    const approverConfig = getApproverConfig();
    // Mohamed only — for approve AND reject. Fails closed when unconfigured.
    requireNamedApprover(actor, 'decide on an equipment delivery', approverConfig);

    const store = getV2Store();
    const deliveries = await store.listDeliveries();
    const record = deliveries.find((d) => d.deliveryId === deliveryId);
    if (!record) {
      return NextResponse.json({ success: false, error: 'التسليم غير موجود' }, { status: 404 });
    }
    if (record.status !== 'pending_approval') {
      return NextResponse.json(
        { success: false, error: `التسليم تم البتّ فيه من قبل (الحالة: ${record.status}) — لا يمكن إعادة القرار` },
        { status: 409 },
      );
    }
    // Guard against a half-finished earlier approval (liability stored, delivery not updated).
    const existing = (await store.listLiabilities()).find((l) => l.deliveryId === deliveryId);
    if (existing) {
      return NextResponse.json(
        { success: false, error: 'يوجد عهدة مفتوحة لهذا التسليم بالفعل — لا يمكن إعادة الاعتماد' },
        { status: 409 },
      );
    }

    const nowIso = new Date().toISOString();
    if (action === 'reject') {
      const rejected = {
        ...record,
        status: 'rejected' as const,
        decidedByUserId: actor.userId,
        decidedAtIso: nowIso,
        decisionReason: reason || null,
        updatedAtIso: nowIso,
      };
      await store.updateDelivery(rejected);
      const audit = appendAuditEntry([], {
        timestampIso: nowIso,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'delivery_rejected',
        liabilityId: '',
        riderCode: record.riderCode,
        amountPiasters: null,
        balanceBeforePiasters: 0,
        balanceAfterPiasters: 0,
        reason: reason || `delivery ${deliveryId} rejected by Mohamed`,
      });
      await store.appendAuditEntries(audit);
      return NextResponse.json({ success: true, delivery: rejected, message: 'تم رفض التسليم' });
    }

    // approve
    const pricing = await resolveV2PricingSnapshot();
    const liabilityId = `v2-liab-${deliveryId}`;
    const liability = createLiabilityOnApproval(
      deliveryToLiabilityInput(record, liabilityId),
      actor,
      approverConfig,
      pricing,
      nowIso,
    );
    let approved;
    let auditEntries = appendAuditEntry([], {
      timestampIso: nowIso,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: 'delivery_approved',
      liabilityId: liability ? liability.liabilityId : '',
      riderCode: record.riderCode,
      amountPiasters: liability ? liability.originalDebtPiasters : null,
      balanceBeforePiasters: 0,
      balanceAfterPiasters: liability ? liability.originalDebtPiasters : 0,
      reason: reason || `delivery ${deliveryId} approved by Mohamed`,
    });
    if (liability) {
      await store.appendLiability({
        ...liability,
        deliveryId,
        activationDateIso: record.activationDateIso,
      });
      auditEntries = appendAuditEntry(auditEntries, {
        timestampIso: nowIso,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: 'liability_created',
        liabilityId: liability.liabilityId,
        riderCode: record.riderCode,
        amountPiasters: liability.originalDebtPiasters,
        balanceBeforePiasters: 0,
        balanceAfterPiasters: liability.originalDebtPiasters,
        reason: `liability opened from delivery ${deliveryId}`,
      });
      approved = { ...record, status: 'approved' as const, liabilityId: liability.liabilityId };
    } else {
      // Free bag replacement at Talabat itself: NO liability at El Wakeel.
      approved = { ...record, status: 'approved_no_liability' as const, liabilityId: null };
    }
    approved = { ...approved, decidedByUserId: actor.userId, decidedAtIso: nowIso, decisionReason: reason || null, updatedAtIso: nowIso };
    await store.updateDelivery(approved);
    await store.appendAuditEntries(auditEntries);
    return NextResponse.json({
      success: true,
      delivery: approved,
      liability: liability ?? null,
      message: liability
        ? `تم الاعتماد وفُتحت العهدة (${liability.originalDebtPiasters / 100} جنيه)`
        : 'تم الاعتماد — استبدال مجاني من طلبات، لا عهدة في الوكيل',
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[equipment-v2/deliveries approve POST]', msg);
    if (error instanceof EquipmentV2Error) {
      const status = msg.includes('not configured') ? 503 : 400;
      return NextResponse.json({ success: false, error: msg }, { status });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
