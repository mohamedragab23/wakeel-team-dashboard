/**
 * Recruitment V2 — reactivation API (Phase 3 + lecture-repeat fix 2026-12-01).
 *
 * GET: confirmed reactivation records (tab «إعادة_تفعيل_V2»), scoped by
 * the manager's governorate; admin sees all.
 *
 * POST { name?, phone?, riderCode?, governorate, zone }: confirm a
 * reactivation against the imported Talabat tab
 * «إعادة_التفعيل_طلبات» — ONLY rows whose Status is
 * 'Approved & Created' count. The rider links to the EXISTING rider
 * with the SAME RiderCode (he was a rider before — no new code), AND he
 * REPEATS the lecture (Mohamed's decision 2026-12-01 00:03 — the Phase 3
 * "no lecture again" assumption is overturned). The record lands in the
 * ready-for-pickup list ONLY after the repeated lecture is attended and
 * the activation is confirmed (action 'confirm-activation', lecture+1).
 * Re-confirming the same rider code is idempotent (returns the existing
 * record while its equipment is still unissued).
 *
 * POST actions (all manager / admin, governorate-scoped for managers):
 * - 'confirm' (default): confirm against the import tab, create the record.
 * - 'register-lecture' { reactivationId, lectureDateIso }: register the
 *   repeated lecture — no Friday, NO papers gate (papers were already
 *   submitted at first hiring).
 * - 'attend' { reactivationId, lectureDateIso?, attended, absenceReason? }:
 *   confirm attendance manually; absence needs a written reason.
 * - 'confirm-activation' { reactivationId, activationDateIso?,
 *   exceptionReason? }: attendance must be confirmed first; activation =
 *   lecture + 1 (or a Mohamed exception); the code is re-verified against
 *   the import tab at confirm time, so a status change in Talabat's tab
 *   fails closed.
 *
 * Role: recruitment_manager (scoped) or admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import { getMohamedUserId } from '@/lib/recruitmentV2/config';
import {
  buildActivationRecord,
  confirmActivationAgainstImport,
} from '@/lib/recruitmentV2/activation';
import { addDaysIso } from '@/lib/recruitmentV2/dates';
import {
  canConfirmReactivationActivation,
  confirmReactivationAttendance,
  registerReactivationLecture,
  REACTIVATION_LECTURE_ATTENDED,
} from '@/lib/recruitmentV2/reactivationLecture';
import {
  REACTIVATION_RECORD_STATUS,
  type ReactivationRecord,
} from '@/lib/recruitmentV2/store';
import {
  findReactivatedRider,
  REACTIVATED_STATUS,
} from '@/lib/recruitmentV2/reactivation';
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
    const isManager = auth.decoded.role === 'recruitment_manager';
    const gov = String(auth.decoded.dataZone ?? '').trim();
    if (isManager && !gov) {
      return NextResponse.json(
        { success: false, error: 'المحافظة غير مسجلة لحسابك في شيت Admins (عمود dataZone) — اطلب من الأدمن تسجيلها' },
        { status: 400 }
      );
    }
    const store = getRecruitmentV2Store();
    const all = await store.listReactivations();
    const list = isManager
      ? all.filter((r) => canManagerAccessCandidate(gov, r.governorate))
      : all;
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
      action?: string;
      name?: string;
      phone?: string;
      riderCode?: string;
      governorate?: string;
      zone?: string;
      reactivationId?: string;
      lectureDateIso?: string;
      attended?: boolean;
      absenceReason?: string;
      activationDateIso?: string;
      exceptionReason?: string;
    };
    const action = String(body.action ?? 'confirm').trim();
    const store = getRecruitmentV2Store();
    const nowIso = new Date().toISOString();
    const actorCode = String(auth.decoded.code ?? '');

    // --- confirm a new reactivation against the import tab ---
    if (action === 'confirm') {
      const governorate = String(body.governorate ?? '').trim();
      const zone = String(body.zone ?? '').trim();
      if (!governorate) {
        return NextResponse.json({ success: false, error: 'المحافظة مطلوبة' }, { status: 400 });
      }
      if (auth.decoded.role === 'recruitment_manager') {
        const gov = String(auth.decoded.dataZone ?? '').trim();
        if (!gov || !canManagerAccessCandidate(gov, governorate)) {
          return NextResponse.json({ success: false, error: 'هذه المحافظة مش من محافظاتك' }, { status: 403 });
        }
      }
      // Confirm against the import tab — only 'Approved & Created' counts.
      const found = await findReactivatedRider({
        name: body.name,
        phone: body.phone,
        riderCode: body.riderCode,
      });
      const existing = (await store.listReactivations()).find(
        (r) => r.riderCode === found.riderCode && !r.equipmentReissued
      );
      if (existing) {
        return NextResponse.json({
          success: true,
          data: { ...existing, alreadyRecorded: true },
        });
      }
      const record: ReactivationRecord = {
        reactivationId: `re_${found.riderCode}_${randomUUID().slice(0, 8)}`,
        riderCode: found.riderCode,
        fullName: found.matchedName,
        phone: found.matchedPhone,
        governorate,
        zone: zone || found.zone,
        status: REACTIVATION_RECORD_STATUS,
        reactivatedAtIso: nowIso,
        confirmedByUserId: actorCode,
        equipmentReissued: false,
        equipmentNote: '',
        createdAtIso: nowIso,
        // Repeated lecture (Mohamed 2026-12-01): not registered yet.
        lectureDateIso: '',
        lectureAttendance: '',
        lectureAbsenceReason: '',
        activationDateIso: '',
        activationConfirmed: false,
        // Distribution (Mohamed 2026-12-01 00:47): not distributed yet —
        // the manager picks the supervisor after pickup is done.
        distributedSupervisorCode: '',
        distributedByUserId: '',
        distributedAtIso: '',
      };
      await store.appendReactivation(record);
      return NextResponse.json({
        success: true,
        data: { ...record, talabatStatus: REACTIVATED_STATUS, importSheetRow: found.sheetRow },
      });
    }

    // --- lecture / activation actions on an existing record ---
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
    if (auth.decoded.role === 'recruitment_manager') {
      const gov = String(auth.decoded.dataZone ?? '').trim();
      if (!gov || !canManagerAccessCandidate(gov, rec.governorate)) {
        return NextResponse.json({ success: false, error: 'إعادة التفعيل دي مش من محافظتك' }, { status: 403 });
      }
    }

    if (action === 'register-lecture') {
      const result = registerReactivationLecture({
        reactivationId,
        lectureDateIso: String(body.lectureDateIso ?? '').trim(),
      });
      if (!result.ok) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }
      // A new lecture resets any previous attendance (e.g. after an absence).
      await store.updateReactivationCells(reactivationId, {
        12: result.lecture.lectureDateIso,
        13: '',
        14: '',
      });
      return NextResponse.json({ success: true, data: result.lecture });
    }

    if (action === 'attend') {
      const lectureDateIso = String(body.lectureDateIso ?? '').trim() || rec.lectureDateIso;
      const result = confirmReactivationAttendance({
        reactivationId,
        lectureDateIso,
        attended: body.attended === true,
        absenceReason: body.absenceReason,
      });
      if (!result.ok) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }
      await store.updateReactivationCells(reactivationId, {
        12: lectureDateIso,
        13: result.attendance.attended ? REACTIVATION_LECTURE_ATTENDED : 'غائب',
        14: result.attendance.absenceReason ?? '',
      });
      return NextResponse.json({ success: true, data: result.attendance });
    }

    if (action === 'confirm-activation') {
      // Idempotent: an already-confirmed reactivation returns as-is.
      if (rec.activationConfirmed) {
        return NextResponse.json({
          success: true,
          data: { ...rec, alreadyConfirmed: true },
        });
      }
      const gate = canConfirmReactivationActivation({
        lectureDateIso: rec.lectureDateIso,
        lectureAttendance: rec.lectureAttendance,
        activationConfirmed: rec.activationConfirmed,
      });
      if (!gate.ok) {
        return NextResponse.json({ success: false, error: gate.error }, { status: 400 });
      }
      // A Mohamed exception can only be granted by Mohamed himself.
      const exceptionReason = String(body.exceptionReason ?? '').trim();
      let exception = null;
      if (exceptionReason) {
        if (
          auth.decoded.role !== 'admin' ||
          actorCode !== getMohamedUserId()
        ) {
          return NextResponse.json(
            { success: false, error: 'الاستثناء من قاعدة التفعيل (محاضرة + يوم) يمنحه محمد فقط' },
            { status: 403 }
          );
        }
        exception = {
          grantedByUserId: actorCode,
          reason: exceptionReason,
          grantedAtIso: nowIso,
        };
      }
      const activationDateIso =
        String(body.activationDateIso ?? '').trim() || addDaysIso(rec.lectureDateIso, 1);
      if (!activationDateIso) {
        return NextResponse.json(
          { success: false, error: 'تاريخ المحاضرة المسجل غير صحيح — لا يمكن حساب تاريخ التفعيل' },
          { status: 400 }
        );
      }
      // Re-verify against the import tab at confirm time — the code is
      // never invented, and a status change in Talabat's tab fails closed.
      const found = await findReactivatedRider({ riderCode: rec.riderCode });
      const built = buildActivationRecord({
        candidateId: reactivationId,
        lectureDateIso: rec.lectureDateIso,
        activationDateIso,
        riderCode: found.riderCode,
        exception,
        mohamedUserId: getMohamedUserId(),
      });
      if (!built.ok) {
        return NextResponse.json({ success: false, error: built.error }, { status: 400 });
      }
      const confirmed = confirmActivationAgainstImport(built.record, {
        confirmedByUserId: actorCode,
        confirmedAtIso: nowIso,
        riderCode: found.riderCode,
        importSheetRow: found.sheetRow,
        importSheetTitle: found.sheetTitle,
      });
      await store.updateReactivationCells(reactivationId, {
        15: activationDateIso,
        16: 'مؤكد',
      });
      return NextResponse.json({
        success: true,
        data: {
          reactivationId,
          riderCode: confirmed.riderCode,
          activationDateIso,
          status: confirmed.status,
          importSheetRow: confirmed.importSheetRow,
        },
      });
    }

    return NextResponse.json(
      { success: false, error: 'الإجراء غير معروف (confirm أو register-lecture أو attend أو confirm-activation)' },
      { status: 400 }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
