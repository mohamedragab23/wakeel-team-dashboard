/**
 * Recruitment V2 — lecture API (Phase 3).
 *
 * GET ?candidateId=: the candidate's lecture state + papers checklist
 * (complete / missing, Arabic labels) — manager (his governorate) or admin.
 *
 * POST { action: 'register' | 'attend' | 'will_not_attend', candidateId, lectureDateIso,
 *        exceptionReason?, attended?, absenceReason? }:
 * - register: papers must be complete before the lecture except with a
 *   Mohamed exception (Phase 1 papers gate — exception only from Mohamed:
 *   admin whose code is the Mohamed user id). No Friday lecture.
 *   2026-12-02 — reactivation routing: workedBefore candidates
 *   (col 23 = 'نعم') are REFUSED here entirely — their lecture goes
 *   through /api/recruitment-v2/reactivation (no papers gate); the
 *   lectures page routes them there.
 *   P2-10 — reschedule: calling register again with a new date replaces
 *   the registered lecture (same Friday + papers rules re-checked); the
 *   old attendance / absence record is cleared so the new lecture awaits
 *   confirmation. An already-attended lecture cannot be rescheduled.
 * - attend: the manager confirms attendance manually (Mohamed §6.4);
 *   absence requires a written reason.
 * - will_not_attend (P2-11): after an absence, the manager records that
 *   the rider will not attend at all, with a reason (stored in
 *   lectureAttendance = 'لن يحضر أبداً' + lectureAbsenceReason).
 *
 * Role: recruitment_manager (scoped) or admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import { getMohamedUserId } from '@/lib/recruitmentV2/config';
import { buildChecklistFromDocs } from '@/lib/recruitmentV2/documents';
import {
  buildFunnelEvent,
} from '@/lib/recruitmentV2/funnel';
import {
  confirmLectureAttendance,
  LECTURE_WILL_NOT_ATTEND_VALUE,
  registerLecture,
} from '@/lib/recruitmentV2/lectures';
import {
  missingPaperLabels,
  missingPapers,
  papersComplete,
} from '@/lib/recruitmentV2/papers';
import { computePapersStatusForRow } from '@/lib/recruitmentV2/papersStatus';
import { listByCandidate } from '@/lib/recruitment/contactsStore';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import { CANDIDATE_V2_COLS, getRecruitmentV2Store } from '@/lib/recruitmentV2/store';

export const dynamic = 'force-dynamic';

type Decoded = { role?: string; code?: string; name?: string; dataZone?: string };

const GOVERNORATE_COL = 24;
const VEHICLE_COL = 22;
const VEHICLE_PLAN_COL = 57;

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

async function loadCandidateRow(
  store: ReturnType<typeof getRecruitmentV2Store>,
  candidateId: string
) {
  const rows = await store.listCandidateRows();
  return rows.find((r) => String(r[0] ?? '').trim() === candidateId) ?? null;
}

function assertInScope(
  decoded: Decoded,
  row: unknown[]
): NextResponse | null {
  if (decoded.role === 'recruitment_manager') {
    const gov = String(decoded.dataZone ?? '').trim();
    // Pipe-list aware (Phase 3 fix): a general manager matches every
    // governorate in his dataZone list.
    if (!gov || !canManagerAccessCandidate(gov, String(row[GOVERNORATE_COL] ?? ''))) {
      return NextResponse.json({ success: false, error: 'هذا المرشح مش من محافظتك' }, { status: 403 });
    }
  }
  return null;
}

export async function GET(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    const candidateId = String(request.nextUrl.searchParams.get('candidateId') ?? '').trim();
    if (!candidateId) {
      return NextResponse.json({ success: false, error: 'candidateId مطلوب' }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const row = await loadCandidateRow(store, candidateId);
    if (!row) {
      return NextResponse.json({ success: false, error: 'المرشح غير موجود' }, { status: 404 });
    }
    const denied = assertInScope(auth.decoded, row);
    if (denied) return denied;
    const docs = await store.listDocs(candidateId);
    // Fix 6 — live family-contacts count (contacts tab) wins over the
    // count stored on the insurance doc, but ONLY when > 0 (old rows
    // keep working); a contacts-tab read failure falls back to the
    // stored count instead of failing the lookup.
    let liveFamilyContactsCount: number | undefined;
    try {
      const contacts = await listByCandidate(candidateId);
      if (contacts.length > 0) liveFamilyContactsCount = contacts.length;
    } catch (e) {
      console.warn(
        '[lectures GET] تعذر قراءة جهات اتصال الأهل — استخدام العدد المسجل على الإقرار',
        e
      );
    }
    const checklist = buildChecklistFromDocs(docs, liveFamilyContactsCount);
    const vehicleType = String(row[VEHICLE_COL] ?? '');
    const vehiclePlan = String(row[VEHICLE_PLAN_COL] ?? '');
    const missing = missingPapers(checklist, vehicleType, vehiclePlan);
    return NextResponse.json({
      success: true,
      data: {
        candidateId,
        candidate: {
          fullName: String(row[1] ?? ''),
          phone: String(row[2] ?? ''),
          governorate: String(row[24] ?? ''),
          vehicleType,
          vehiclePlan,
        },
        lecturePlannedDate: String(row[28] ?? ''),
        lectureDate: String(row[9] ?? ''),
        lectureAttendance: String(row[8] ?? ''),
        lectureConfirmed: String(row[29] ?? ''),
        lectureAbsenceReason: String(row[49] ?? ''),
        activationNotActivatedReason: String(row[50] ?? ''),
        papersComplete: papersComplete(checklist, vehicleType, vehiclePlan),
        missing,
        missingLabels: missingPaperLabels(checklist, vehicleType, vehiclePlan),
      },
    });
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
      candidateId?: string;
      lectureDateIso?: string;
      exceptionReason?: string;
      attended?: boolean;
      absenceReason?: string;
    };
    const action = String(body.action ?? '').trim();
    const candidateId = String(body.candidateId ?? '').trim();
    if (!candidateId) {
      return NextResponse.json({ success: false, error: 'معرّف المرشح مطلوب' }, { status: 400 });
    }
    if (action !== 'register' && action !== 'attend' && action !== 'will_not_attend') {
      return NextResponse.json({ success: false, error: 'الإجراء غير معروف (register أو attend أو will_not_attend)' }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const row = await loadCandidateRow(store, candidateId);
    if (!row) {
      return NextResponse.json({ success: false, error: 'المرشح غير موجود' }, { status: 404 });
    }
    const denied = assertInScope(auth.decoded, row);
    if (denied) return denied;

    // 2026-12-02 — reactivation routing: a workedBefore candidate
    // (col 23 = 'نعم') NEVER goes through the generic papers-gated
    // lecture flow. His lecture lives on the reactivation record and
    // is registered via /api/recruitment-v2/reactivation (no papers
    // gate — papers were completed at first hiring). Refuse here so a
    // direct API call cannot bypass the lectures page routing.
    const WORKED_BEFORE_COL = 23;
    if (String(row[WORKED_BEFORE_COL] ?? '').trim() === 'نعم') {
      return NextResponse.json(
        {
          success: false,
          error:
            'هذا الطيار اشتغل قبل كده — محاضرته بتتسجل من مسار إعادة التفعيل (صفحة إعادة التفعيل)، مش من المسار العادي — الورق مش مطلوب تاني.',
        },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const actorCode = String(auth.decoded.code ?? '');
    const governorate = String(row[GOVERNORATE_COL] ?? '');

    if (action === 'register') {
      const lectureDateIso = String(body.lectureDateIso ?? '').trim();
      // A Mohamed exception can only be granted by Mohamed himself
      // (admin whose code is the configured Mohamed user id).
      const exceptionReason = String(body.exceptionReason ?? '').trim();
      let exception = null;
      if (exceptionReason) {
        if (
          auth.decoded.role !== 'admin' ||
          actorCode !== getMohamedUserId()
        ) {
          return NextResponse.json(
            { success: false, error: 'الاستثناء من اكتمال الورق يمنحه محمد فقط' },
            { status: 403 }
          );
        }
        exception = {
          grantedByUserId: actorCode,
          reason: exceptionReason,
          grantedAtIso: nowIso,
        };
      }
      const docs = await store.listDocs(candidateId);
      const checklist = buildChecklistFromDocs(docs);
      // P2-10 — reschedule: the currently registered lecture (if any) is
      // passed so the engine marks the result; the Friday + papers rules
      // are re-checked for the new date, and an attended lecture blocks.
      const existingLectureDateIso = String(row[9] ?? '').trim();
      const alreadyAttended = String(row[8] ?? '').trim() === 'حضر';
      const result = registerLecture({
        candidateId,
        lectureDateIso,
        checklist,
        exception,
        mohamedUserId: getMohamedUserId(),
        vehicleType: String(row[VEHICLE_COL] ?? ''),
        vehiclePlan: String(row[VEHICLE_PLAN_COL] ?? ''),
        existingLectureDateIso: existingLectureDateIso || null,
        alreadyAttended,
      });
      if (!result.ok) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }
      // A reschedule replaces the old lecture: clear its attendance /
      // confirmation / absence record so the new date awaits confirmation.
      // A first registration only writes the two date cells.
      const cells: Record<number, string> = {
        28: lectureDateIso,
        9: lectureDateIso,
      };
      if (result.lecture.rescheduled) {
        cells[8] = '';
        cells[29] = 'غير مؤكد';
        cells[49] = '';
      }
      // Fix 5(b) — papersStatus (col 56) in the SAME write as the
      // lecture cells, computed from the docs already loaded above
      // (same checklist the gate just checked — no second read, no
      // second write).
      cells[CANDIDATE_V2_COLS.papersStatus] = computePapersStatusForRow(row, docs);
      await store.updateCandidateCells(candidateId, cells);
      await store.appendFunnelEvent(
        buildFunnelEvent({
          candidateId,
          type: 'lecture_registered',
          actorUserId: actorCode,
          actorRole: String(auth.decoded.role ?? ''),
          governorate,
          note: result.lecture.exceptionApplied
            ? `محاضرة ${lectureDateIso} — باستثناء من محمد: ${exceptionReason}`
            : result.lecture.rescheduled
              ? `إعادة جدولة المحاضرة من ${existingLectureDateIso} إلى ${lectureDateIso}`
              : `محاضرة ${lectureDateIso}`,
          createdAtIso: nowIso,
        })
      );
      return NextResponse.json({ success: true, data: result.lecture });
    }

    // action === 'will_not_attend' (P2-11) — after an absence, the rider
    // will not attend at all. Requires a registered lecture, no confirmed
    // attendance, and a written reason (enforced by the engine).
    if (action === 'will_not_attend') {
      const lectureDateIso = String(row[9] ?? '').trim();
      if (!lectureDateIso) {
        return NextResponse.json(
          { success: false, error: 'لا توجد محاضرة مسجلة لهذا المرشح — سجّل المحاضرة أولاً' },
          { status: 400 }
        );
      }
      if (String(row[8] ?? '').trim() === 'حضر') {
        return NextResponse.json(
          { success: false, error: 'تم تأكيد حضور المحاضرة بالفعل — لا يمكن تسجيل "لن يحضر أبداً"' },
          { status: 400 }
        );
      }
      const result = confirmLectureAttendance({
        candidateId,
        lectureDateIso,
        attended: false,
        absenceReason: body.absenceReason,
        willNotAttend: true,
      });
      if (!result.ok) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }
      await store.updateCandidateCells(candidateId, {
        9: lectureDateIso,
        8: LECTURE_WILL_NOT_ATTEND_VALUE,
        29: 'غير مؤكد',
        49: result.attendance.absenceReason ?? '',
      });
      await store.appendFunnelEvent(
        buildFunnelEvent({
          candidateId,
          type: 'lecture_absent',
          actorUserId: actorCode,
          actorRole: String(auth.decoded.role ?? ''),
          governorate,
          note: `لن يحضر المحاضرة أبداً (محاضرة ${lectureDateIso}): ${result.attendance.absenceReason ?? ''}`,
          createdAtIso: nowIso,
        })
      );
      return NextResponse.json({ success: true, data: result.attendance });
    }

    // action === 'attend'
    const lectureDateIso = String(body.lectureDateIso ?? '').trim() || String(row[9] ?? '');
    const result = confirmLectureAttendance({
      candidateId,
      lectureDateIso,
      attended: body.attended === true,
      absenceReason: body.absenceReason,
    });
    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }
    await store.updateCandidateCells(candidateId, {
      9: lectureDateIso,
      8: result.attendance.attended ? 'حضر' : 'غائب',
      29: result.attendance.attended ? 'مؤكد' : 'غير مؤكد',
      49: result.attendance.absenceReason ?? '',
    });
    await store.appendFunnelEvent(
      buildFunnelEvent({
        candidateId,
        type: result.attendance.attended ? 'lecture_attended' : 'lecture_absent',
        actorUserId: actorCode,
        actorRole: String(auth.decoded.role ?? ''),
        governorate,
        note: result.attendance.attended
          ? `حضر محاضرة ${lectureDateIso}`
          : `غاب عن محاضرة ${lectureDateIso}: ${result.attendance.absenceReason ?? ''}`,
        createdAtIso: nowIso,
      })
    );
    return NextResponse.json({ success: true, data: result.attendance });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
