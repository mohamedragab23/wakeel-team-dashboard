/**
 * Recruitment V2 — candidate documents API (Phase 2).
 *
 * GET ?candidateId=: the candidate's uploaded documents + the papers
 * checklist status (complete / which papers are missing, with Arabic
 * labels). Manager: his governorate's candidates only. Admin: all.
 *
 * POST (multipart): upload one paper photo into the CONFIRMED Drive folder
 * «مستندات المرشحين» (ID 1gI49sZuhpNnqrV_DHveffgpx8pC3Vk9u) — never to
 * Sheets, never base64. A Drive 403 surfaces a clear message that the
 * folder must be shared with the dashboard's service account as Editor.
 * Papers must be complete before lecture registration except with a
 * Mohamed exception (Phase 1 engine rule — enforced at lecture time,
 * not here). Receipts: exactly the 10,000 EGP amanah receipt (Mohamed
 * 2026-11-30 20:43 — same receipt signed twice, 20,000 total); any other
 * amount is rejected at upload.
 *
 * Role: recruitment_manager (scoped) or admin.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import {
  buildChecklistFromDocs,
  uploadDocumentPhoto,
  type CandidateDoc,
} from '@/lib/recruitmentV2/documents';
import {
  missingPapers,
  papersComplete,
  PAPER_TYPE_LABELS_AR,
  PAPER_TYPES,
  type PaperType,
} from '@/lib/recruitmentV2/papers';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import { RECEIPT_AMANAH_AMOUNT_EGP } from '@/lib/recruitmentV2/config';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';
import { RecruitmentV2Error } from '@/lib/recruitmentV2/errors';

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

const GOVERNORATE_COL = 24;

async function assertCandidateInScope(
  store: ReturnType<typeof getRecruitmentV2Store>,
  decoded: Decoded,
  candidateId: string
): Promise<{ ok: true } | { ok: false; response: NextResponse }> {
  const rows = await store.listCandidateRows();
  const row = rows.find((r) => String(r[0] ?? '').trim() === candidateId);
  if (!row) {
    return { ok: false, response: NextResponse.json({ success: false, error: 'المرشح غير موجود' }, { status: 404 }) };
  }
  if (decoded.role === 'recruitment_manager') {
    const gov = String(decoded.dataZone ?? '').trim();
    // Pipe-list aware (Phase 3 fix): a general manager (dataZone
    // 'الإسكندرية|القاهرة|المنصورة') must see every governorate he covers.
    if (!gov || !canManagerAccessCandidate(gov, String(row[GOVERNORATE_COL] ?? ''))) {
      return { ok: false, response: NextResponse.json({ success: false, error: 'هذا المرشح مش من محافظتك' }, { status: 403 }) };
    }
  }
  return { ok: true };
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
    const scope = await assertCandidateInScope(store, auth.decoded, candidateId);
    if (!scope.ok) return scope.response;
    const rows = await store.listCandidateRows();
    const row = rows.find((r) => String(r[0] ?? '').trim() === candidateId);
    const docs = await store.listDocs(candidateId);
    const checklist = buildChecklistFromDocs(docs);
    const missing = missingPapers(checklist);
    return NextResponse.json({
      success: true,
      data: {
        candidateId,
        candidate: row
          ? { fullName: String(row[1] ?? ''), phone: String(row[2] ?? ''), governorate: String(row[24] ?? '') }
          : null,
        docs,
        papersComplete: papersComplete(checklist),
        missing,
        missingLabelsAr: missing.map((m) => PAPER_TYPE_LABELS_AR[m]),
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
    const form = await request.formData();
    const candidateId = String(form.get('candidateId') ?? '').trim();
    const docType = String(form.get('docType') ?? '').trim() as PaperType;
    if (!candidateId) throw new RecruitmentV2Error('معرّف المرشح مطلوب');
    if (!(PAPER_TYPES as readonly string[]).includes(docType)) {
      throw new RecruitmentV2Error('نوع المستند غير صحيح');
    }
    const store = getRecruitmentV2Store();
    const scope = await assertCandidateInScope(store, auth.decoded, candidateId);
    if (!scope.ok) return scope.response;

    const photo = form.get('photo');
    if (!photo || typeof photo === 'string') {
      throw new RecruitmentV2Error('صورة المستند مطلوبة');
    }
    const buffer = Buffer.from(await (photo as File).arrayBuffer());
    const mimeType = String((photo as File).type ?? '');
    const originalName = String((photo as File).name ?? '');

    let amountEgp: number | null = null;
    let dateIso = '';
    let familyContactsCount: number | null = null;
    if (docType === 'receipt') {
      const rawAmount = String(form.get('amountEgp') ?? '').trim();
      amountEgp = rawAmount === '' ? NaN : Number(rawAmount);
      if (!Number.isFinite(amountEgp) || amountEgp !== RECEIPT_AMANAH_AMOUNT_EGP) {
        throw new RecruitmentV2Error(
          `إيصال الأمانة لازم يكون ${RECEIPT_AMANAH_AMOUNT_EGP} جنيه بالظبط (نفس الإيصال بيتوقع مرتين — 20,000 جنيه إجمالي)`
        );
      }
      dateIso = String(form.get('dateIso') ?? '').trim();
      if (!dateIso) throw new RecruitmentV2Error('تاريخ الإيصال مطلوب');
    }
    if (docType === 'insurance_declaration') {
      const rawCount = String(form.get('familyContactsCount') ?? '').trim();
      familyContactsCount = rawCount === '' ? null : Number(rawCount);
      if (familyContactsCount != null && (!Number.isFinite(familyContactsCount) || familyContactsCount < 0)) {
        throw new RecruitmentV2Error('عدد جهات اتصال الأهل غير صحيح');
      }
    }

    const uploaded = await uploadDocumentPhoto({
      buffer,
      mimeType,
      originalName,
      candidateId,
      docType,
    });
    const doc: CandidateDoc = {
      docId: `doc_${randomUUID()}`,
      candidateId,
      docType,
      driveFileId: uploaded.fileId,
      driveFileName: uploaded.fileName,
      uploadedBy: String(auth.decoded.code ?? ''),
      uploadedAt: new Date().toISOString(),
      amountEgp,
      dateIso,
      familyContactsCount,
    };
    await store.appendDoc(doc);

    const docs = await store.listDocs(candidateId);
    const checklist = buildChecklistFromDocs(docs);
    const missing = missingPapers(checklist);
    return NextResponse.json({
      success: true,
      data: {
        doc,
        papersComplete: papersComplete(checklist),
        missing,
        missingLabelsAr: missing.map((m) => PAPER_TYPE_LABELS_AR[m]),
      },
    });
  } catch (e) {
    if (e instanceof RecruitmentV2Error) {
      const isForbidden = /403/.test(e.message);
      return NextResponse.json({ success: false, error: e.message }, { status: isForbidden ? 503 : 400 });
    }
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
