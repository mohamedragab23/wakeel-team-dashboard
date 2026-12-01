/**
 * Equipment V2 — delivery recording API (Phase 3, flow 1).
 *
 * POST: the recruitment manager (or an admin) records a delivery with a
 * photo proof. The photo is uploaded to the CONFIRMED Drive folder
 * ("فولدر صور التسليمات والمعدات") — never to Sheets, never base64.
 * Recording NEVER opens a liability: the record starts as
 * 'pending_approval' and only Mohamed's approval (see [id]/approve) opens
 * one. V2 storage is fail-closed: without EQUIPMENT_V2_SPREADSHEET_ID the
 * route answers 503 and writes nothing anywhere.
 *
 * GET: pending deliveries for approval (admin) or the recorder's own
 * records (recruitment manager).
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import {
  assertRecruitmentApiAccess,
  actorFromJwt,
} from '@/lib/recruitment/recruitmentAuth';
import { EquipmentV2Error } from '@/lib/equipmentV2/pricing';
import {
  buildDeliveryRecord,
  type DeliveryInput,
} from '@/lib/equipmentV2/deliveryRecording';
import { uploadDeliveryPhoto } from '@/lib/equipmentV2/drivePhotos';
import {
  getV2Store,
  isRiderDistributed,
  parseRosterRows,
  readRosterRows,
  resolveV2PricingSnapshot,
} from '@/lib/equipmentV2/sheetsStoreV2';
import { appendAuditEntry } from '@/lib/equipmentV2/auditLog';
import { actorFromDecoded } from '@/lib/equipmentV2/config';

export const dynamic = 'force-dynamic';

function parseBool(v: FormDataEntryValue | null): boolean {
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'on';
}

/** Optional whole-number form field: '' / missing → undefined (default applies). */
function parseCount(v: FormDataEntryValue | null): number | undefined {
  const s = String(v ?? '').trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export async function POST(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }
  const decoded = verifyToken(token) as { role?: string; code?: string; name?: string } | null;
  const denied = await assertRecruitmentApiAccess(decoded);
  if (denied) return denied;
  const role = decoded?.role ?? '';
  if (role !== 'admin' && role !== 'recruitment_manager') {
    return NextResponse.json({ success: false, error: 'مسئول التعيينات أو الأدمن فقط' }, { status: 403 });
  }

  try {
    const form = await request.formData();
    const isFree = parseBool(form.get('isFreeTalabatReplacement'));
    const photo = form.get('photo');
    let photoDriveFileId: string | null = null;
    let photoDriveFileName: string | null = null;
    const deliveryId = `v2-del-${randomUUID()}`;
    const riderCode = String(form.get('riderCode') ?? '').trim();

    // P1-9 (order enforcement): no delivery — paid or free — for a rider
    // who has not been distributed yet. The المناديب roster is the
    // distribution record: the rider needs a row with a supervisor.
    // Checked BEFORE the photo upload, so a rejected delivery leaves no
    // orphan photo on Drive. A roster read failure fails closed (503).
    if (riderCode) {
      let roster;
      try {
        roster = parseRosterRows(await readRosterRows());
      } catch {
        return NextResponse.json(
          { success: false, error: 'تعذر التحقق من توزيع الطيار (ورقة المناديب غير متاحة) — حاول مرة أخرى' },
          { status: 503 },
        );
      }
      if (!isRiderDistributed(roster, riderCode)) {
        return NextResponse.json(
          { success: false, error: `الطيار (كود ${riderCode}) لم يتم توزيعه على مشرف بعد — وزّع الطيار أولاً من شاشة التوزيع قبل تسجيل تسليم المعدات` },
          { status: 400 },
        );
      }
    }

    if (photo instanceof File && photo.size > 0) {
      const buffer = Buffer.from(await photo.arrayBuffer());
      const uploaded = await uploadDeliveryPhoto({
        buffer,
        mimeType: photo.type || 'image/jpeg',
        originalName: photo.name,
        riderCode,
        deliveryId,
      });
      photoDriveFileId = uploaded.fileId;
      photoDriveFileName = uploaded.fileName;
    }

    const input: DeliveryInput = {
      riderCode,
      riderName: String(form.get('riderName') ?? '').trim(),
      zone: String(form.get('zone') ?? '').trim(),
      supervisorCode: String(form.get('supervisorCode') ?? '').trim(),
      bagType: String(form.get('bagType') ?? '').trim() as DeliveryInput['bagType'],
      deliveryKind: (String(form.get('deliveryKind') ?? 'new').trim() || 'new') as DeliveryInput['deliveryKind'],
      securityPaidUpfront: parseBool(form.get('securityPaidUpfront')),
      isFreeTalabatReplacement: isFree,
      cashPaidEgp: Number(String(form.get('cashPaidEgp') ?? '0').trim()),
      activationDateIso: String(form.get('activationDateIso') ?? '').trim(),
      photoDriveFileId,
      photoDriveFileName,
      // Quantities (P1-8): missing fields keep the fixed-package defaults
      // (1 bag + 2 t-shirts, no jackets); 'box' means the bag is a box.
      bagCount: parseCount(form.get('bagCount')),
      containerKind: (String(form.get('containerKind') ?? '').trim() || undefined) as DeliveryInput['containerKind'],
      tshirtCount: parseCount(form.get('tshirtCount')),
      jacketCount: parseCount(form.get('jacketCount')),
    };

    const recorder = actorFromDecoded(decoded);
    // Resolve the Admin pricing snapshot at recording time too, so a
    // jacket delivery is priced from the Admin jacket price here (the
    // approve route re-resolves it before opening the liability).
    const pricing = await resolveV2PricingSnapshot();
    const record = buildDeliveryRecord(input, recorder, deliveryId, undefined, pricing);

    const store = getV2Store();
    await store.appendDelivery(record);
    const audit = appendAuditEntry([], {
      timestampIso: new Date().toISOString(),
      actorUserId: recorder.userId,
      actorRole: recorder.role,
      action: 'delivery_recorded',
      liabilityId: '',
      riderCode: record.riderCode,
      amountPiasters: null,
      balanceBeforePiasters: 0,
      balanceAfterPiasters: 0,
      reason: `delivery ${deliveryId} recorded (pending Mohamed's approval)`,
    });
    await store.appendAuditEntries(audit);

    return NextResponse.json({
      success: true,
      delivery: record,
      message: 'تم تسجيل التسليم — بانتظار اعتماد محمد (لم تُفتح عهدة بعد)',
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[equipment-v2/deliveries POST]', msg);
    if (error instanceof EquipmentV2Error) {
      const status = msg.includes('not configured') || msg.includes('غير مهيأ') ? 503 : 400;
      return NextResponse.json({ success: false, error: msg }, { status });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }
  const decoded = verifyToken(token) as { role?: string; code?: string; name?: string } | null;
  const role = decoded?.role ?? '';
  if (role === 'admin') {
    const access = await assertAdminApiAccess(decoded, 'equipment_liability');
    if (access) return access;
  } else if (role === 'recruitment_manager') {
    const denied = await assertRecruitmentApiAccess(decoded);
    if (denied) return denied;
  } else {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }

  try {
    const store = getV2Store();
    const all = await store.listDeliveries();
    const status = new URL(request.url).searchParams.get('status') || '';
    let deliveries = all;
    if (status) deliveries = deliveries.filter((d) => d.status === status);
    if (role === 'recruitment_manager') {
      const me = actorFromJwt(decoded as { code: string; name: string });
      deliveries = deliveries.filter((d) => d.recordedByUserId === me.code);
    }
    deliveries = deliveries.slice().sort((a, b) => (a.createdAtIso < b.createdAtIso ? 1 : -1));
    return NextResponse.json({ success: true, deliveries });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[equipment-v2/deliveries GET]', msg);
    if (error instanceof EquipmentV2Error) {
      return NextResponse.json({ success: false, error: msg }, { status: 503 });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
