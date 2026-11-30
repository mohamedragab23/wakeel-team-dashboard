/**
 * Recruitment V2 — reactivation distribution API.
 *
 * GET: the supervisors list (from the المشرفين sheet — never free text).
 *
 * POST { reactivationId, supervisorCode }: the recruitment manager
 * distributes a reactivated rider — after Mohamed (as manager) decides
 * which supervisor he goes to, the manager picks the supervisor's name
 * from the dashboard (Mohamed's decision 2026-12-01 00:47 — same as for
 * a new rider). Admin can distribute too; girls are rejected.
 *
 * Gate: only AFTER pickup is done — the repeated lecture was attended,
 * the activation was confirmed (lecture+1, same old RiderCode), and the
 * equipment was re-issued. Distributing earlier fails with a message
 * naming the missing step.
 *
 * On assignment the EXISTING المناديب row is updated via upsertRiderRow
 * (supervisor D/E + status H → 'نشط' only; never duplicated, never
 * clobbers name/phone/region/join-date/contract). If no row exists for
 * the code (edge case), buildRiderRow creates it (Part Time, end =
 * activation + 1 year). The assignment is recorded on the reactivation
 * record itself (cols R–T: distributedSupervisorCode / distributedByUserId
 * / distributedAtIso) — that record is the audit trail; no funnel event
 * is appended (the funnel counts distinct *candidates*).
 * Re-assigning the same supervisor is an idempotent success.
 *
 * Role: recruitment_manager (scoped) or admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import { getAllSupervisors } from '@/lib/adminService';
import { validateReactivationDistribution } from '@/lib/recruitmentV2/reactivationDistribution';
import { buildRiderRow } from '@/lib/recruitmentV2/riders';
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

export async function GET(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const supervisors = (await getAllSupervisors(false)).map((s) => ({
      code: s.code,
      name: s.name,
      region: s.region,
    }));
    return NextResponse.json({ success: true, data: { supervisors } });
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
      reactivationId?: string;
      supervisorCode?: string;
    };
    const reactivationId = String(body.reactivationId ?? '').trim();
    const supervisorCode = String(body.supervisorCode ?? '').trim();
    if (!reactivationId) {
      return NextResponse.json({ success: false, error: 'معرّف إعادة التفعيل مطلوب' }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const rec = (await store.listReactivations()).find(
      (r) => r.reactivationId === reactivationId
    );
    const supervisors = await getAllSupervisors(false);
    const result = validateReactivationDistribution({
      actorRole: String(auth.decoded.role ?? ''),
      actorGovernorate: String(auth.decoded.dataZone ?? '').trim(),
      reactivation: rec
        ? {
            reactivationId,
            riderCode: rec.riderCode,
            governorate: rec.governorate,
            lectureAttendance: rec.lectureAttendance,
            activationConfirmed: rec.activationConfirmed,
            equipmentReissued: rec.equipmentReissued,
            distributedSupervisorCode: rec.distributedSupervisorCode,
          }
        : null,
      supervisorCode,
      supervisors: supervisors.map((s) => ({ code: s.code, name: s.name })),
    });
    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: result.forbidden ? 403 : 400 }
      );
    }
    const supervisor = supervisors.find((s) => s.code === supervisorCode);
    const built = buildRiderRow({
      riderCode: rec?.riderCode ?? '',
      fullName: rec?.fullName ?? '',
      phone: rec?.phone ?? '',
      zone: rec?.zone ?? '',
      governorate: rec?.governorate ?? '',
      supervisorCode,
      supervisorName: String(supervisor?.name ?? ''),
      activationDateIso: rec?.activationDateIso ?? '',
    });
    if (!built.ok) {
      return NextResponse.json({ success: false, error: built.error }, { status: 400 });
    }
    // المناديب row first (idempotent retry): update the existing row's
    // supervisor + status, or create it when the code has none — never
    // duplicate.
    const riderRow = await store.upsertRiderRow(built.row);
    if (result.alreadyAssigned) {
      return NextResponse.json({
        success: true,
        data: {
          reactivationId,
          riderCode: rec?.riderCode ?? '',
          supervisorCode,
          alreadyAssigned: true,
          riderRow,
        },
      });
    }
    const nowIso = new Date().toISOString();
    await store.updateReactivationCells(reactivationId, {
      17: supervisorCode,
      18: String(auth.decoded.code ?? ''),
      19: nowIso,
    });
    return NextResponse.json({
      success: true,
      data: {
        reactivationId,
        riderCode: rec?.riderCode ?? '',
        supervisorCode,
        supervisorName: String(supervisor?.name ?? ''),
        alreadyAssigned: false,
        distributedByUserId: String(auth.decoded.code ?? ''),
        distributedAtIso: nowIso,
        riderRow,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
