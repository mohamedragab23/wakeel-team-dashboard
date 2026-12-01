/**
 * Recruitment V2 — lecture API (Phase 3).
 *
 * GET ?candidateId=: the candidate's lecture state + papers checklist
 * (complete / missing, Arabic labels) — manager (his governorate) or admin.
 *
 * POST { action: 'register' | 'attend', candidateId, lectureDateIso,
 *        exceptionReason?, attended?, absenceReason? }:
 * - register: papers must be complete before the lecture except with a
 *   Mohamed exception (Phase 1 papers gate — exception only from Mohamed:
 *   admin whose code is the Mohamed user id). No Friday lecture.
 * - attend: the manager confirms attendance manually (Mohamed §6.4);
 *   absence requires a written reason.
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
  registerLecture,
} from '@/lib/recruitmentV2/lectures';
import {
  missingPapers,
  papersComplete,
  PAPER_TYPE_LABELS_AR,
} from '@/lib/recruitmentV2/papers';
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
    const checklist = buildChecklistFromDocs(docs);
    const missing = missingPapers(checklist);
    return NextResponse.json({
      success: true,
      data: {
        candidateId,
        candidate: {
          fullName: String(row[1] ?? ''),
          phone: String(row[2] ?? ''),
          governorate: String(row[24] ?? ''),
        },
        lecturePlannedDate: String(row[28] ?? ''),
        lectureDate: String(row[9] ?? ''),
        lectureAttendance: String(row[8] ?? ''),
        lectureConfirmed: String(row[29] ?? ''),
        lectureAbsenceReason: String(row[49] ?? ''),
        papersComplete: papersComplete(checklist),
        missing,
        missingLabels: missing.map((t) => PAPER_TYPE_LABELS_AR[t]),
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
    if (action !== 'register' && action !== 'attend') {
      return NextResponse.json({ success: false, error: 'الإجراء غير معروف (register أو attend)' }, { status: 400 });
    }
    const store = getRecruitmentV2Store();
    const row = await loadCandidateRow(store, candidateId);
    if (!row) {
      return NextResponse.json({ success: false, error: 'المرشح غير موجود' }, { status: 404 });
    }
    const denied = assertInScope(auth.decoded, row);
    if (denied) return denied;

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
      const result = registerLecture({
        candidateId,
        lectureDateIso,
        checklist,
        exception,
        mohamedUserId: getMohamedUserId(),
      });
      if (!result.ok) {
        return NextResponse.json({ success: false, error: result.error }, { status: 400 });
      }
      await store.updateCandidateCells(candidateId, {
        28: lectureDateIso,
        9: lectureDateIso,
      });
      await store.appendFunnelEvent(
        buildFunnelEvent({
          candidateId,
          type: 'lecture_registered',
          actorUserId: actorCode,
          actorRole: String(auth.decoded.role ?? ''),
          governorate,
          note: result.lecture.exceptionApplied
            ? `محاضرة ${lectureDateIso} — باستثناء من محمد: ${exceptionReason}`
            : `محاضرة ${lectureDateIso}`,
          createdAtIso: nowIso,
        })
      );
      return NextResponse.json({ success: true, data: result.lecture });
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
