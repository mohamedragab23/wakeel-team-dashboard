/**
 * Recruitment V2 — candidate documents API (Phase 2).
 *
 * GET ?candidateId=: the candidate's uploaded documents + the papers
 * checklist status (complete / which papers are missing, with Arabic
 * labels). Manager: his governorate's candidates only. Admin: all.
 * GET ?search=: P2-14 — find candidates by name/phone (scoped the same
 * way) and return id + name + phone + governorate matches; the page
 * then loads the chosen candidate's docs by candidateId.
 *
 * POST (multipart): upload one paper photo into the documents folder
 * «مستندات المرشحين» (default ID 1gI49sZuhpNnqrV_DHveffgpx8pC3Vk9u,
 * overridable with RECRUITMENT_DOCUMENTS_FOLDER_ID — see
 * lib/recruitmentV2/config.ts) — never to Sheets, never base64. A Drive
 * 403 surfaces a clear message that the folder must be shared with the
 * dashboard's service account as Editor.
 * Papers must be complete before lecture registration except with a
 * Mohamed exception (Phase 1 engine rule — enforced at lecture time,
 * not here). Receipts: exactly the 10,000 EGP amanah receipt (Mohamed
 * 2026-11-30 20:43 — same receipt signed twice, 20,000 total); any other
 * amount is rejected at upload.
 *
 * Role: recruitment_manager (scoped) or admin. POST additionally accepts
 * an advertising_girl — but ONLY for candidates she entered herself
 * (sourceGirl = her code, col 52): the intake form uploads the girl's
 * photos through this same endpoint after creating the candidate, so
 * the papers checklist shows girl-uploaded docs as already present and
 * the manager uploads only the still-missing papers at the office.
 * GET stays manager/admin only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess, assertAdvertisingGirlApiAccess } from '@/lib/recruitment/recruitmentAuth';
import {
  buildChecklistFromDocs,
  confirmDocPersisted,
  searchCandidatesForDocuments,
  uploadDocumentPhoto,
  type CandidateDoc,
} from '@/lib/recruitmentV2/documents';
import {
  missingPaperLabels,
  missingPapers,
  papersComplete,
  PAPER_TYPES,
  isLicenseRequired,
  type PaperType,
} from '@/lib/recruitmentV2/papers';
import { computeAndWritePapersStatus } from '@/lib/recruitmentV2/papersStatus';
import { listByCandidate } from '@/lib/recruitment/contactsStore';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import { RECEIPT_AMANAH_AMOUNT_EGP } from '@/lib/recruitmentV2/config';
import { CANDIDATE_V2_COLS, getRecruitmentV2Store } from '@/lib/recruitmentV2/store';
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
const VEHICLE_COL = 22;
const VEHICLE_PLAN_COL = CANDIDATE_V2_COLS.vehiclePlan;

/**
 * POST auth: manager/admin as before, plus an advertising girl uploading
 * for a candidate she entered herself. GET keeps requireManagerOrAdmin.
 */
async function requireUploadAccess(request: NextRequest): Promise<
  | { ok: true; decoded: Decoded }
  | { ok: false; response: NextResponse }
> {
  const token = extractBearerToken(request);
  if (!token) {
    return { ok: false, response: NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 }) };
  }
  const decoded = verifyToken(token) as Decoded | null;
  if (decoded?.role === 'advertising_girl') {
    const denied = await assertAdvertisingGirlApiAccess(decoded);
    if (denied) return { ok: false, response: denied };
    return { ok: true, decoded: decoded as Decoded };
  }
  const denied = await assertRecruitmentApiAccess(decoded);
  if (denied) return { ok: false, response: denied };
  const role = decoded?.role ?? '';
  if (role !== 'admin' && role !== 'recruitment_manager') {
    return { ok: false, response: NextResponse.json({ success: false, error: 'مسئول التعيينات أو الأدمن فقط' }, { status: 403 }) };
  }
  return { ok: true, decoded: decoded as Decoded };
}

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
  if (decoded.role === 'advertising_girl') {
    // A girl uploads only for candidates she entered herself (the
    // intake form uploads right after creating the candidate).
    const sourceGirl = String(row[CANDIDATE_V2_COLS.sourceGirl] ?? '').trim();
    if (!decoded.code || sourceGirl !== String(decoded.code).trim()) {
      return { ok: false, response: NextResponse.json({ success: false, error: 'المتقدم ده مش من إدخالاتك — ارفعي صور المتقدمين اللي سجلتيهم بس' }, { status: 403 }) };
    }
  }
  return { ok: true };
}

export async function GET(request: NextRequest) {
  const auth = await requireManagerOrAdmin(request);
  if (!auth.ok) return auth.response;
  try {
    // P2-14: search by name/phone — returns scoped matches (id + name +
    // phone + governorate); the page then loads a candidate's docs by id.
    // A manager only ever sees his governorate's candidates (same scope
    // rule as the candidateId lookup below); admin sees all.
    const search = String(request.nextUrl.searchParams.get('search') ?? '').trim();
    if (search) {
      const store = getRecruitmentV2Store();
      const rows = await store.listCandidateRows();
      const isManager = auth.decoded.role === 'recruitment_manager';
      const gov = String(auth.decoded.dataZone ?? '').trim();
      const matches = searchCandidatesForDocuments(rows, search, (g) =>
        isManager ? Boolean(gov) && canManagerAccessCandidate(gov, g) : true
      ).slice(0, 20);
      return NextResponse.json({ success: true, data: { matches } });
    }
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
    // Fix 6 — live family-contacts count (contacts tab) wins over the
    // count stored on the insurance doc, but ONLY when > 0: old rows
    // with a stored count and no contacts-tab rows keep working.
    // A contacts-tab read failure falls back to the stored count
    // instead of failing the whole documents lookup.
    let liveFamilyContactsCount: number | undefined;
    try {
      const contacts = await listByCandidate(candidateId);
      if (contacts.length > 0) liveFamilyContactsCount = contacts.length;
    } catch (e) {
      console.warn(
        '[documents GET] تعذر قراءة جهات اتصال الأهل — استخدام العدد المسجل على الإقرار',
        e
      );
    }
    const checklist = buildChecklistFromDocs(docs, liveFamilyContactsCount);
    const vehicleType = String(row?.[VEHICLE_COL] ?? '');
    const vehiclePlan = String(row?.[VEHICLE_PLAN_COL] ?? '');
    const missing = missingPapers(checklist, vehicleType, vehiclePlan);
    return NextResponse.json({
      success: true,
      data: {
        candidateId,
        candidate: row
          ? { fullName: String(row[1] ?? ''), phone: String(row[2] ?? ''), governorate: String(row[24] ?? ''), vehicleType, vehiclePlan }
          : null,
        docs,
        papersComplete: papersComplete(checklist, vehicleType, vehiclePlan),
        missing,
        missingLabelsAr: missingPaperLabels(checklist, vehicleType, vehiclePlan),
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireUploadAccess(request);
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

    // License is required only for motorcycle riders — refuse a license
    // upload for bicycle and rent/installments riders instead of storing
    // a doc the gate will ignore (vehiclePlan decides when recorded,
    // vehicleType is the legacy fallback).
    const rows = await store.listCandidateRows();
    const candidateRow = rows.find((r) => String(r[0] ?? '').trim() === candidateId);
    const vehicleType = String(candidateRow?.[VEHICLE_COL] ?? '');
    const vehiclePlan = String(candidateRow?.[VEHICLE_PLAN_COL] ?? '');
    if (
      (docType === 'license_front' || docType === 'license_back') &&
      !isLicenseRequired(vehiclePlan, vehicleType)
    ) {
      throw new RecruitmentV2Error('الرخصة مطلوبة للموتوسيكل بس — المرشح ده مش هيشتغل بموتوسيكل ملكه دلوقتي فمش محتاج رخصة');
    }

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

    // Fix 4 — false upload success (walkthrough 2026-12-01): the first
    // social-media upload reported success but the sheet row never
    // landed. Re-read and confirm the new docId is present before
    // returning success; otherwise 500 with a clear Arabic error.
    // The re-read list is also the fresh docs list returned below
    // (Fix 9), so the client updates without a reload.
    const confirmation = await confirmDocPersisted(store, candidateId, doc.docId);
    if (!confirmation.persisted) {
      return NextResponse.json(
        {
          success: false,
          error: 'تم رفع الصورة على Drive لكن لم يُحفظ سجل المستند في الشيت — أعد المحاولة',
        },
        { status: 500 }
      );
    }
    const docs = confirmation.docs;
    // Fix 6 — live family-contacts count for the checklist (same rule
    // as GET: only when > 0, otherwise the stored count on the doc).
    let liveFamilyContactsCount: number | undefined;
    try {
      const contacts = await listByCandidate(candidateId);
      if (contacts.length > 0) liveFamilyContactsCount = contacts.length;
    } catch {
      // Fall back to the count stored on the insurance doc.
    }
    const checklist = buildChecklistFromDocs(docs, liveFamilyContactsCount);
    const missing = missingPapers(checklist, vehicleType, vehiclePlan);
    // Fix 5(a) — write papersStatus (col 56) after a confirmed upload.
    // A failure here must NOT fail the upload: the doc IS saved. The
    // client is told via papersStatusWriteFailed (and the lectures
    // register recomputes the status anyway).
    let papersStatusWriteFailed = false;
    try {
      await computeAndWritePapersStatus(store, candidateId, liveFamilyContactsCount);
    } catch (e) {
      papersStatusWriteFailed = true;
      console.warn('[documents POST] تعذر كتابة papersStatus للمرشح', candidateId, e);
    }
    return NextResponse.json({
      success: true,
      data: {
        doc,
        docs,
        papersComplete: papersComplete(checklist, vehicleType, vehiclePlan),
        missing,
        missingLabelsAr: missingPaperLabels(checklist, vehicleType, vehiclePlan),
        papersStatusWriteFailed,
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
