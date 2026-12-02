/**
 * Recruitment V2 — activation API (Phase 3).
 *
 * POST { candidateId, activationDateIso?, exceptionReason? }:
 * 1. The candidate must have attended the lecture (manager-confirmed).
 * 2. Activation date = lecture date + 1 day (Mohamed §6.6), unless a
 *    Mohamed exception is supplied (admin whose code is the Mohamed
 *    user id).
 * 3. The RiderCode is read from the imported Talabat tab
 *    «الطيارين_المفعلين_طلبات» by name/phone — NEVER invented
 *    (findActivatedRiderCode fails closed when the rider is not there
 *    or the import is not synced).
 * 4. The activation is confirmed against that import row (NO Looker —
 *    Mohamed's correction 2026-11-30 21:51) and the candidate becomes
 *    'مفعل - تم القبول', then a notification goes to the governorate's
 *    recruitment manager that the rider is ready for pickup.
 *
 * Role: recruitment_manager (scoped) or admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import {
  ACTIVATION_STATUS_VALUE,
  getMohamedUserId,
} from '@/lib/recruitmentV2/config';
import {
  buildActivationRecord,
  buildNotActivatedReason,
  confirmActivationAgainstImport,
} from '@/lib/recruitmentV2/activation';
import { addDaysIso } from '@/lib/recruitmentV2/dates';
import {
  buildFunnelEvent,
  buildNotificationRow,
  buildPendingDistributionNotificationRow,
} from '@/lib/recruitmentV2/funnel';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import { findActivatedRiderCode } from '@/lib/recruitmentV2/talabatActivated';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';
import { resolveIntakeNotificationTarget } from '@/lib/recruitmentV2/roles';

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

export async function POST(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const body = (await request.json()) as {
      candidateId?: string;
      activationDateIso?: string;
      exceptionReason?: string;
    };
    const candidateId = String(body.candidateId ?? '').trim();
    if (!candidateId) {
      return NextResponse.json({ success: false, error: 'معرّف المرشح مطلوب' }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const rows = await store.listCandidateRows();
    const row = rows.find((r) => String(r[0] ?? '').trim() === candidateId);
    if (!row) {
      return NextResponse.json({ success: false, error: 'المرشح غير موجود' }, { status: 404 });
    }
    const governorate = String(row[GOVERNORATE_COL] ?? '');
    if (auth.decoded.role === 'recruitment_manager') {
      const gov = String(auth.decoded.dataZone ?? '').trim();
      if (!gov || !canManagerAccessCandidate(gov, governorate)) {
        return NextResponse.json({ success: false, error: 'هذا المرشح مش من محافظتك' }, { status: 403 });
      }
    }
    const lectureDateIso = String(row[9] ?? '').trim();
    const attendance = String(row[8] ?? '').trim();
    // 2026-12-02 — reactivation routing: a workedBefore candidate
    // (col 23 = 'نعم') is activated through the reactivation flow
    // (confirm-activation on the reactivation record, verified against
    // the reactivation import tab), never through the new-rider
    // activation (which reads the activated-riders tab). Already
    // activated rows keep their existing "already activated" response
    // below, so the guard only fires for not-yet-activated rows.
    const WORKED_BEFORE_COL = 23;
    if (
      String(row[WORKED_BEFORE_COL] ?? '').trim() === 'نعم' &&
      String(row[10] ?? '').trim() !== ACTIVATION_STATUS_VALUE
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            'هذا الطيار اشتغل قبل كده — تفعيله بيتم من مسار إعادة التفعيل (صفحة إعادة التفعيل)، مش من المسار العادي.',
        },
        { status: 400 }
      );
    }
    if (!lectureDateIso || attendance !== 'حضر') {
      // P2-13 — persist WHY it did not activate (col 50,
      // activationNotActivatedReason) so the reason is visible later on
      // the lectures page, not only in this error response.
      await store.updateCandidateCells(candidateId, {
        50: buildNotActivatedReason('not_attended', ''),
      });
      return NextResponse.json(
        { success: false, error: 'لا يمكن التفعيل قبل تأكيد حضور المحاضرة' },
        { status: 400 }
      );
    }
    if (String(row[10] ?? '').trim() === ACTIVATION_STATUS_VALUE) {
      return NextResponse.json(
        { success: false, error: 'المرشح مفعَّل بالفعل' },
        { status: 400 }
      );
    }
    const activationDateIso =
      String(body.activationDateIso ?? '').trim() || addDaysIso(lectureDateIso, 1);
    if (!activationDateIso) {
      return NextResponse.json(
        { success: false, error: 'تاريخ المحاضرة المسجل غير صحيح — لا يمكن حساب تاريخ التفعيل' },
        { status: 400 }
      );
    }

    // A Mohamed exception can only be granted by Mohamed himself.
    const exceptionReason = String(body.exceptionReason ?? '').trim();
    let exception = null;
    if (exceptionReason) {
      if (
        auth.decoded.role !== 'admin' ||
        String(auth.decoded.code ?? '') !== getMohamedUserId()
      ) {
        return NextResponse.json(
          { success: false, error: 'الاستثناء من قاعدة التفعيل (محاضرة + يوم) يمنحه محمد فقط' },
          { status: 403 }
        );
      }
      exception = {
        grantedByUserId: String(auth.decoded.code ?? ''),
        reason: exceptionReason,
        grantedAtIso: new Date().toISOString(),
      };
    }

    // The RiderCode comes from the import tab — never invented.
    // P2-13 — a rider missing from the import tab (or an unreadable /
    // not-yet-synced import) used to surface as a 500 with nothing
    // persisted. It is a 400 now, and the reason is saved on the
    // candidate (col 50) so it stays visible.
    const fullName = String(row[1] ?? '').trim();
    const phone = String(row[2] ?? '').trim();
    let found;
    try {
      found = await findActivatedRiderCode({ name: fullName, phone });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'تعذر قراءة تاب الاستيراد';
      await store.updateCandidateCells(candidateId, {
        50: buildNotActivatedReason('import_not_found', msg),
      });
      return NextResponse.json({ success: false, error: msg }, { status: 400 });
    }
    const built = buildActivationRecord({
      candidateId,
      lectureDateIso,
      activationDateIso,
      riderCode: found.riderCode,
      exception,
      mohamedUserId: getMohamedUserId(),
    });
    if (!built.ok) {
      // P2-13 — same persistence for a validation failure (Friday
      // lecture, activation date ≠ lecture + 1, invalid import code).
      await store.updateCandidateCells(candidateId, {
        50: buildNotActivatedReason('validation', built.error),
      });
      return NextResponse.json({ success: false, error: built.error }, { status: 400 });
    }
    const nowIso = new Date().toISOString();
    const confirmed = confirmActivationAgainstImport(built.record, {
      confirmedByUserId: String(auth.decoded.code ?? ''),
      confirmedAtIso: nowIso,
      riderCode: found.riderCode,
      importSheetRow: found.sheetRow,
      importSheetTitle: found.sheetTitle,
    });
    await store.updateCandidateCells(candidateId, {
      10: ACTIVATION_STATUS_VALUE,
      11: activationDateIso,
      30: 'مؤكد',
      40: confirmed.riderCode,
      // P2-13 — a successful activation clears any stale not-activated
      // reason left by an earlier failed attempt.
      50: '',
    });
    await store.appendFunnelEvent(
      buildFunnelEvent({
        candidateId,
        type: 'activated',
        actorUserId: String(auth.decoded.code ?? ''),
        actorRole: String(auth.decoded.role ?? ''),
        governorate,
        note: `تفعيل ${activationDateIso} — كود ${confirmed.riderCode} من تاب الاستيراد (صف ${found.sheetRow})`,
        createdAtIso: nowIso,
      })
    );
    // Notify the governorate's recruitment manager: rider ready for pickup.
    const managers = await store.listManagers();
    const target = resolveIntakeNotificationTarget(managers, governorate);
    await store.appendNotificationRow(
      buildNotificationRow({
        targetRole: 'recruitment_manager',
        targetUserCode: target ?? '',
        message: `تم تفعيل الطيار ${fullName} (كود ${confirmed.riderCode}) — بانتظار التوزيع ثم الاستلام في ${governorate}`,
        createdAtIso: nowIso,
      })
    );
    // P1-7: the rider is now pending-distribution (activated, no
    // supervisor yet) — notify Mohamed (admin) so he decides the
    // supervisor; the decision itself is recorded by the distribution
    // route (candidate cols 36/37/38 + funnel event).
    await store.appendNotificationRow(
      buildPendingDistributionNotificationRow({
        candidateName: fullName,
        riderCode: confirmed.riderCode,
        governorate,
        mohamedUserId: getMohamedUserId(),
        createdAtIso: nowIso,
      })
    );
    return NextResponse.json({
      success: true,
      data: {
        candidateId,
        riderCode: confirmed.riderCode,
        activationDateIso,
        status: confirmed.status,
        importSheetRow: confirmed.importSheetRow,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
