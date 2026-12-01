/**
 * Recruitment V2 — distribution API (Phase 3 + 22:21 fix).
 *
 * GET: riders awaiting distribution (activated, no supervisor yet) +
 * the supervisors list (from the المشرفين sheet — never free text).
 * A recruitment manager sees only his governorate(s); admin sees all.
 *
 * POST { candidateId, supervisorCode, note? }: the recruitment manager
 * distributes an activated rider — after Mohamed (as manager) decides
 * which supervisor the rider goes to, the manager picks the supervisor's
 * name from the dashboard (Mohamed's answer 2026-11-30 22:21). Admin can
 * distribute too. Re-assigning the same supervisor is an idempotent
 * success.
 *
 * On every assignment the المناديب row is created AUTOMATICALLY
 * (dashboard ↔ sheet two-way sync): a new 10-column row when the rider
 * has none, or an update of the supervisor + status when the row already
 * exists — never a duplicate. The rider-row write happens BEFORE the
 * candidate-row update, so a retry after a partial failure is safe.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import { getAllSupervisors } from '@/lib/adminService';
import {
  ACTIVATION_STATUS_VALUE,
  getMohamedUserId,
} from '@/lib/recruitmentV2/config';
import { validateDistribution, buildDistributionDecision } from '@/lib/recruitmentV2/distribution';
import { buildFunnelEvent } from '@/lib/recruitmentV2/funnel';
import { isAwaitingDistribution } from '@/lib/recruitmentV2/pickup';
import { buildRiderRow } from '@/lib/recruitmentV2/riders';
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

function managerGovernorate(decoded: Decoded): string {
  return String(decoded.dataZone ?? '').trim();
}

export async function GET(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const isManager = auth.decoded.role === 'recruitment_manager';
    const gov = managerGovernorate(auth.decoded);
    if (isManager && !gov) {
      return NextResponse.json(
        { success: false, error: 'المحافظة غير مسجلة لحسابك في شيت Admins (عمود dataZone) — اطلب من الأدمن تسجيلها' },
        { status: 400 }
      );
    }
    const store = getRecruitmentV2Store();
    const rows = await store.listCandidateRows();
    const awaiting = rows
      .filter((r) => {
        if (
          !isAwaitingDistribution({
            activationStatus: String(r[10] ?? ''),
            finalAssignedSupervisorCode: String(r[36] ?? ''),
          })
        ) {
          return false;
        }
        if (!isManager) return true;
        return canManagerAccessCandidate(gov, String(r[GOVERNORATE_COL] ?? ''));
      })
      .map((r) => ({
        candidateId: String(r[0] ?? '').trim(),
        fullName: String(r[1] ?? ''),
        phone: String(r[2] ?? ''),
        governorate: String(r[24] ?? ''),
        zone: String(r[25] ?? ''),
        riderCode: String(r[40] ?? ''),
        activationDate: String(r[11] ?? ''),
        equipmentStatus: String(r[12] ?? ''),
      }));
    const supervisors = (await getAllSupervisors(false)).map((s) => ({
      code: s.code,
      name: s.name,
      region: s.region,
    }));
    return NextResponse.json({ success: true, data: { awaiting, supervisors }, governorate: gov || null });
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
      candidateId?: string;
      supervisorCode?: string;
      note?: string;
    };
    const candidateId = String(body.candidateId ?? '').trim();
    const supervisorCode = String(body.supervisorCode ?? '').trim();
    if (!candidateId) {
      return NextResponse.json({ success: false, error: 'معرّف المرشح مطلوب' }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const rows = await store.listCandidateRows();
    const row = rows.find((r) => String(r[0] ?? '').trim() === candidateId);
    const supervisors = await getAllSupervisors(false);
    const result = validateDistribution({
      actorRole: String(auth.decoded.role ?? ''),
      actorGovernorate: managerGovernorate(auth.decoded),
      candidate: row
        ? {
            candidateId,
            riderCode: String(row[40] ?? ''),
            fullName: String(row[1] ?? ''),
            activationStatus: String(row[10] ?? ''),
            finalAssignedSupervisorCode: String(row[36] ?? ''),
            governorate: String(row[24] ?? ''),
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
      riderCode: String(row?.[40] ?? ''),
      fullName: String(row?.[1] ?? ''),
      phone: String(row?.[2] ?? ''),
      zone: String(row?.[25] ?? ''),
      governorate: String(row?.[24] ?? ''),
      supervisorCode,
      supervisorName: String(supervisor?.name ?? ''),
      activationDateIso: String(row?.[11] ?? ''),
    });
    if (!built.ok) {
      return NextResponse.json({ success: false, error: built.error }, { status: 400 });
    }
    // المناديب row first (idempotent retry): create it, or update the
    // supervisor + status when it already exists — never duplicate.
    const riderRow = await store.upsertRiderRow(built.row);
    if (result.alreadyAssigned) {
      return NextResponse.json({
        success: true,
        data: { candidateId, supervisorCode, alreadyAssigned: true, riderRow },
      });
    }
    const nowIso = new Date().toISOString();
    const note = String(body.note ?? '').trim();
    // P1-7: record Mohamed's decision (which supervisor + when) on the
    // existing assignment record — col 36 supervisor, col 37 time, and
    // col 38 (assignmentNote) the decision note naming the decider
    // (Mohamed), the supervisor, the time, and who executed it. The
    // funnel event below carries the same note.
    const decision = buildDistributionDecision({
      riderName: String(row?.[1] ?? ''),
      riderCode: String(row?.[40] ?? ''),
      supervisorCode,
      supervisorName: String(supervisor?.name ?? ''),
      decidedByUserId: getMohamedUserId(),
      decidedAtIso: nowIso,
      executedByUserId: String(auth.decoded.code ?? ''),
      executedByName: String(auth.decoded.name ?? ''),
      decidedDirectlyByMohamed:
        auth.decoded.role === 'admin' &&
        String(auth.decoded.code ?? '') === getMohamedUserId(),
    });
    await store.updateCandidateCells(candidateId, {
      34: supervisorCode,
      35: 'تم التعيين',
      36: supervisorCode,
      37: nowIso,
      38: note ? `${decision.note} — ملاحظة مسئول التعيينات: ${note}` : decision.note,
    });
    await store.appendFunnelEvent(
      buildFunnelEvent({
        candidateId,
        type: 'supervisor_assigned',
        actorUserId: String(auth.decoded.code ?? ''),
        actorRole: String(auth.decoded.role ?? ''),
        governorate: String(row?.[24] ?? ''),
        note: `تم التوزيع على المشرف ${supervisorCode}${note ? ` — ${note}` : ''}${riderRow.created ? ' — وأُضيف الطيار في ورقة المناديب' : ' — صف المناديب كان موجوداً وتم تحديثه'} — ${decision.note}`,
        createdAtIso: nowIso,
      })
    );
    return NextResponse.json({
      success: true,
      data: { candidateId, supervisorCode, alreadyAssigned: false, riderRow },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
