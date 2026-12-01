/**
 * SRS-014 Phase B — Recruitment V2 validation and security-fee updates.
 */
import { appendAuditLog } from '@/lib/auditLog';
import { isRecruitmentV2Enabled } from '@/lib/srs014Flags';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { buildChecklistFromDocs } from '@/lib/recruitmentV2/documents';
import { missingPapers, papersComplete, PAPER_TYPE_LABELS_AR } from '@/lib/recruitmentV2/papers';
import { getRecruitmentV2Store, CANDIDATE_V2_COLS, type RecruitmentV2Store } from '@/lib/recruitmentV2/store';
import {
  findActivatedRiderCode,
  type TalabatSheetsClient,
} from '@/lib/recruitmentV2/talabatActivated';
import { assertMinContacts } from './contactsStore';
import {
  normalizeSecurityFeeInput,
  validateActivationPatch,
  validateEquipmentHandoverPatch,
  validateLectureAttendancePatch,
  validateRiderCodeForActivation,
} from './phaseB';
import { getCandidateById, updateCandidate } from './recruitmentService';
import type { Candidate } from './types';

const ACTIVATED = 'مفعل - تم القبول' as const;

/** Injectable sources for validateRecruitmentV2Activation (tests pass fakes; production uses the live store/client). */
export type RecruitmentV2ActivationDeps = {
  store?: RecruitmentV2Store;
  importClient?: TalabatSheetsClient;
};

/** Validate Phase B rules when V2 flag is ON (activation, lecture, rider code, contacts). */
export async function validateRecruitmentV2Activation(
  candidateId: string,
  existing: Candidate,
  patch: Partial<Candidate>,
  deps: RecruitmentV2ActivationDeps = {}
): Promise<string | null> {
  if (!isRecruitmentV2Enabled()) return null;

  const lectureErr = validateLectureAttendancePatch(existing, patch);
  if (lectureErr) return lectureErr;

  const activationErr = validateActivationPatch(existing, patch);
  if (activationErr) return activationErr;

  const equipmentErr = validateEquipmentHandoverPatch(existing, patch);
  if (equipmentErr) return equipmentErr;

  const nextStatus = patch.activationStatus ?? existing.activationStatus;
  const nextConfirmed = patch.activationConfirmed ?? existing.activationConfirmed;
  const becomingActivated =
    nextStatus === ACTIVATED && existing.activationStatus !== ACTIVATED;
  const becomingConfirmedActivated =
    nextConfirmed === 'مؤكد' && existing.activationConfirmed !== 'مؤكد';
  const nextActivated = nextStatus === ACTIVATED || nextConfirmed === 'مؤكد';
  // A rider-code rewrite on an already-activated candidate is also an
  // activation-relevant write: the new code must come from the import tab.
  const codeChanged =
    patch.riderCode !== undefined &&
    String(patch.riderCode ?? '').trim() !== String(existing.riderCode ?? '').trim();
  const needsActivationChecks = becomingActivated || becomingConfirmedActivated;
  const needsImportCheck = needsActivationChecks || (codeChanged && nextActivated);

  if (!needsActivationChecks && !needsImportCheck) return null;

  const riderCode = (patch.riderCode ?? existing.riderCode).trim();
  const codeErr = validateRiderCodeForActivation(riderCode);
  if (codeErr) return codeErr;

  if (needsActivationChecks) {
    // Normalize rider code into the patch for persistence
    patch.riderCode = normalizeRiderCodeForPerformance(riderCode);

    const exceptionApproved =
      patch.contactsExceptionApproved ?? existing.contactsExceptionApproved;
    try {
      await assertMinContacts(candidateId, exceptionApproved);
    } catch (e: unknown) {
      return e instanceof Error ? e.message : String(e);
    }

    // P0-2 (d) — papers gate: papers must be complete at activation. A
    // Mohamed exception is granted at lecture registration (V2 lectures
    // page) and the activation itself goes through the V2 activation
    // route; the legacy PUT has no exception channel, so incomplete
    // papers here fail closed with a pointer to the V2 lectures page.
    const store = deps.store ?? getRecruitmentV2Store();
    const docs = await store.listDocs(candidateId);
    const checklist = buildChecklistFromDocs(docs);
    // Vehicle branching (P1-6 + vehicle plan): the intake vehiclePlan
    // (col 57) decides when recorded — rent/installments riders need no
    // license; vehicleType is the legacy fallback for rows without a plan.
    const candidateRows = await store.listCandidateRows();
    const candidateRow = candidateRows.find(
      (r) => String(r[0] ?? '').trim() === candidateId
    );
    const vehiclePlan = String(candidateRow?.[CANDIDATE_V2_COLS.vehiclePlan] ?? '');
    if (!papersComplete(checklist, existing.vehicleType, vehiclePlan)) {
      const missing = missingPapers(checklist, existing.vehicleType, vehiclePlan)
        .map((t) => PAPER_TYPE_LABELS_AR[t])
        .join('، ');
      return (
        `الورق غير مكتمل (${missing}) — التفعيل يتم من صفحة المحاضرات (V2) ` +
        `بعد اكتمال الورق أو استثناء مبرر من محمد`
      );
    }
  }

  if (needsImportCheck) {
    // P0-2 (e) — the rider code must be the one read from the imported
    // Talabat tab «الطيارين_المفعلين_طلبات» for this rider (name/phone).
    // A hand-written code that does not match the import is never
    // accepted; a rider absent from the import tab cannot be activated
    // from the legacy PUT at all — activation goes through the V2
    // lectures page, which reads the code from the import tab itself.
    if (!riderCode) {
      return (
        'كود المندوب غير مسجل — التفعيل يتم من صفحة المحاضرات (V2) حيث ' +
        'يُقرأ الكود تلقائياً من تاب «الطيارين_المفعلين_طلبات»'
      );
    }
    let found;
    try {
      found = await findActivatedRiderCode(
        { name: existing.fullName, phone: existing.phone },
        deps.importClient
      );
    } catch (e: unknown) {
      return e instanceof Error ? e.message : String(e);
    }
    if (
      normalizeRiderCodeForPerformance(riderCode) !==
      normalizeRiderCodeForPerformance(found.riderCode)
    ) {
      return (
        `كود المندوب (${riderCode}) لا يطابق الكود المقروء من تاب الاستيراد ` +
        `«الطيارين_المفعلين_طلبات» (${found.riderCode}) — الكود لا يُكتب يدوياً، ` +
        `والتفعيل يتم من صفحة المحاضرات (V2)`
      );
    }
  }

  return null;
}

/**
 * When V2 ON, recruitment managers must not set Ops supervisor assignment fields.
 * Returns an error message or null.
 */
export function assertOpsAssignmentPermission(
  actorRole: string,
  patch: Partial<Candidate>,
  existing: Candidate
): string | null {
  if (!isRecruitmentV2Enabled()) return null;
  if (actorRole === 'admin') return null;

  const touchingFinal =
    patch.finalAssignedSupervisorCode !== undefined &&
    String(patch.finalAssignedSupervisorCode).trim() !==
      String(existing.finalAssignedSupervisorCode || '').trim();
  const touchingAssignedAt =
    patch.assignedAt !== undefined &&
    String(patch.assignedAt).trim() !== String(existing.assignedAt || '').trim();
  const touchingStatus =
    patch.assignmentStatus !== undefined &&
    patch.assignmentStatus !== existing.assignmentStatus &&
    (patch.assignmentStatus === 'تم التعيين' || existing.assignmentStatus === 'تم التعيين');
  const touchingPreferredOps =
    patch.assignedSupervisorCode !== undefined &&
    String(patch.assignedSupervisorCode).trim() !==
      String(existing.assignedSupervisorCode || '').trim();

  if (touchingFinal || touchingAssignedAt || touchingStatus || touchingPreferredOps) {
    return 'تعيين مشرف العمليات متاح للأدمن فقط';
  }
  return null;
}

/** Managers cannot approve contacts exception. */
export function assertContactsExceptionPermission(
  actorRole: string,
  patch: Partial<Candidate>,
  existing: Candidate
): string | null {
  if (!isRecruitmentV2Enabled()) return null;
  if (actorRole === 'admin') return null;

  if (
    patch.contactsExceptionApproved === true &&
    !existing.contactsExceptionApproved
  ) {
    return 'اعتماد استثناء جهات الاتصال متاح للأدمن فقط';
  }
  if (
    patch.contactsExceptionApproved !== undefined ||
    patch.contactsExceptionBy !== undefined ||
    patch.contactsExceptionReason !== undefined ||
    patch.contactsExceptionAt !== undefined
  ) {
    return 'اعتماد استثناء جهات الاتصال متاح للأدمن فقط';
  }
  return null;
}

export async function updateSecurityInquiryPayment(
  candidateId: string,
  rawValue: unknown,
  actor: { code: string; name: string; role: string }
): Promise<Candidate> {
  const value = normalizeSecurityFeeInput(rawValue);
  if (!value) {
    throw new Error('حالة رسوم الاستعلام يجب أن تكون PAID أو UNPAID/NOT_PAID');
  }

  const existing = await getCandidateById(candidateId);
  if (!existing) throw new Error('المرشح غير موجود');

  const current = existing.securityInquiryPayment;
  const frozen = current === 'PAID' || current === 'NOT_PAID';

  if (frozen) {
    if (value === current) return existing;
    if (actor.role !== 'admin') {
      throw new Error('لا يمكن تغيير حالة رسوم الاستعلام الأمني بعد تثبيتها');
    }
  }

  const updated = await updateCandidate(
    candidateId,
    { securityInquiryPayment: value },
    actor,
    { logActivity: true }
  );
  if (!updated) throw new Error('فشل تحديث المرشح');

  void appendAuditLog({
    domain: 'recruitment',
    action: frozen ? 'security_inquiry_payment_correction' : 'security_fee_status_changed',
    entityType: 'candidate',
    entityCode: candidateId,
    actorCode: actor.code,
    actorName: actor.name,
    before: { securityInquiryPayment: current || '' },
    after: { securityInquiryPayment: value },
  }).catch((err) => console.error('[recruitmentV2] audit log failed', err));

  return updated;
}
