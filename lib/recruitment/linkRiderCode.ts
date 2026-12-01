/**
 * Safe Admin workflow: link an EXISTING Candidate to an authoritative live riderCode.
 * Never fuzzy-merges. Never invents Security / Ops / activation.
 * Never creates Liability / wallet / ledger mutations.
 */
import { getSheetData } from '@/lib/googleSheets';
import { appendAuditLog } from '@/lib/auditLog';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { findRiderInSheet } from '@/lib/riderCodeUtils';
import { validateRiderCodeForActivation } from '@/lib/recruitment/phaseB';
import {
  findIdentityDuplicate,
  getCandidateById,
  updateCandidate,
} from '@/lib/recruitment/recruitmentService';
import { canManagerAccessCandidate } from '@/lib/recruitmentV2/roles';
import type { Candidate } from '@/lib/recruitment/types';

export type LinkRiderCodeInput = {
  candidateId: string;
  riderCode: string;
  /** Must exactly equal riderCode — explicit human confirmation. */
  confirmRiderCode: string;
  /** Must be true — human asserts they verified the live rider row. */
  confirmLiveRiderExists: boolean;
  /**
   * Required only when Candidate already has a different non-empty riderCode.
   * Prevents silent overwrite.
   */
  confirmOverwriteExistingCode?: boolean;
  actor: { code: string; name: string; role: string };
  /**
   * P1-4 scoping (2026-12-01): the recruitment manager's governorate(s)
   * from his JWT dataZone (pipe-separated) — required when the actor is a
   * recruitment_manager. The manager may link codes only for candidates
   * in his own governorate(s).
   */
  actorGovernorate?: string;
  /**
   * P1-4 scoping: the candidate's sourceGirl (V2 col 52 on
   * مرشحين_التعيين) — required when the actor is an advertising_girl.
   * A girl may link codes only for entries she created herself. The
   * legacy Candidate record carries no sourceGirl, so the API route
   * reads it from the candidate row and passes it in.
   */
  candidateSourceGirl?: string;
};

/**
 * Pure scoping decision for rider-code linking (P1-4, unit-testable):
 * - admin: everything.
 * - recruitment_manager: only candidates in his governorate(s)
 *   (canManagerAccessCandidate — pipe-list aware, fail closed).
 * - advertising_girl: only her own intake entries (candidate's sourceGirl
 *   must equal her user id).
 * - anyone else: never.
 */
export function canActorLinkRiderCode(
  actor: { code: string; role: string; governorate?: string },
  candidate: { governorate: string; sourceGirl?: string }
): { allowed: boolean; error: string } {
  const role = String(actor.role ?? '').trim();
  if (role === 'admin') return { allowed: true, error: '' };
  if (role === 'recruitment_manager') {
    if (
      canManagerAccessCandidate(
        String(actor.governorate ?? ''),
        String(candidate.governorate ?? '')
      )
    ) {
      return { allowed: true, error: '' };
    }
    return {
      allowed: false,
      error: 'ربط كود المندوب متاح لمسئول التعيينات لمرشحي محافظته فقط',
    };
  }
  if (role === 'advertising_girl') {
    const girlId = String(actor.code ?? '').trim();
    const sourceGirl = String(candidate.sourceGirl ?? '').trim();
    if (girlId && sourceGirl && girlId === sourceGirl) {
      return { allowed: true, error: '' };
    }
    return {
      allowed: false,
      error: 'ربط كود المندوب متاح لفتاة الإعلانات لإدخالاتها فقط',
    };
  }
  return {
    allowed: false,
    error: 'ربط كود المندوب بمرشح موجود متاح للأدمن فقط',
  };
}

export type LinkRiderCodeResult =
  | {
      ok: true;
      candidate: Candidate;
      liveRiderNameSnapshot: string;
      previousRiderCode: string;
      financialSideEffects: {
        liabilityCreated: false;
        walletMutated: false;
        ledgerMutated: false;
        financialApply: false;
      };
    }
  | { ok: false; code: string; error: string };

export async function linkCandidateToAuthoritativeRiderCode(
  input: LinkRiderCodeInput
): Promise<LinkRiderCodeResult> {
  const role = String(input.actor.role ?? '').trim();
  // Fail closed BEFORE any Sheets read when the scoping inputs a role
  // needs are missing: a manager without a governorate and a girl without
  // the candidate's sourceGirl can never be scoped, so they are refused
  // here (this also keeps the no-Sheets unit tests working).
  if (role !== 'admin' && role !== 'recruitment_manager' && role !== 'advertising_girl') {
    return {
      ok: false,
      code: 'FORBIDDEN',
      error: 'ربط كود المندوب بمرشح موجود متاح للأدمن فقط',
    };
  }
  if (role === 'recruitment_manager' && !String(input.actorGovernorate ?? '').trim()) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      error: 'ربط كود المندوب متاح لمسئول التعيينات لمرشحي محافظته فقط',
    };
  }
  if (role === 'advertising_girl' && input.candidateSourceGirl === undefined) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      error: 'ربط كود المندوب متاح لفتاة الإعلانات لإدخالاتها فقط',
    };
  }

  const codeErr = validateRiderCodeForActivation(input.riderCode);
  if (codeErr) {
    return { ok: false, code: 'RIDER_CODE_INVALID', error: codeErr };
  }

  const normalized = normalizeRiderCodeForPerformance(input.riderCode)!;
  const confirmNorm = normalizeRiderCodeForPerformance(input.confirmRiderCode || '');
  if (!confirmNorm || confirmNorm !== normalized) {
    return {
      ok: false,
      code: 'CONFIRMATION_MISMATCH',
      error: 'تأكيد كود المندوب غير مطابق — أعد إدخال الكود للتأكيد الصريح',
    };
  }

  if (input.confirmLiveRiderExists !== true) {
    return {
      ok: false,
      code: 'LIVE_CONFIRM_REQUIRED',
      error: 'يجب تأكيد وجود المندوب في ورقة المناديب قبل الربط',
    };
  }

  const candidate = await getCandidateById(input.candidateId);
  if (!candidate) {
    return { ok: false, code: 'CANDIDATE_NOT_FOUND', error: 'المرشح غير موجود' };
  }

  // P1-4 scope check (after the candidate is loaded — the governorate is
  // on the candidate record; the girl's sourceGirl comes from the route).
  const scope = canActorLinkRiderCode(
    {
      code: input.actor.code,
      role,
      governorate: input.actorGovernorate,
    },
    {
      governorate: String(candidate.governorate ?? ''),
      sourceGirl: input.candidateSourceGirl,
    }
  );
  if (!scope.allowed) {
    return { ok: false, code: 'FORBIDDEN', error: scope.error };
  }

  const previous = String(candidate.riderCode || '').trim();
  const previousNorm = previous ? normalizeRiderCodeForPerformance(previous) : '';
  if (previousNorm && previousNorm !== normalized) {
    if (input.confirmOverwriteExistingCode !== true) {
      return {
        ok: false,
        code: 'EXISTING_CODE_CONFLICT',
        error: `المرشح مرتبط بالفعل بكود آخر (${previousNorm}). يلزم confirmOverwriteExistingCode=true`,
      };
    }
  }
  if (previousNorm === normalized) {
    return {
      ok: true,
      candidate,
      liveRiderNameSnapshot: '',
      previousRiderCode: previousNorm,
      financialSideEffects: {
        liabilityCreated: false,
        walletMutated: false,
        ledgerMutated: false,
        financialApply: false,
      },
    };
  }

  const riders = await getSheetData('المناديب', false);
  const live = findRiderInSheet(riders, normalized);
  if (!live) {
    return {
      ok: false,
      code: 'LIVE_RIDER_NOT_FOUND',
      error: 'كود المندوب غير موجود في ورقة المناديب — لا يمكن الربط',
    };
  }

    const liveName = String(live.row?.[1] ?? '');

  const dup = await findIdentityDuplicate({
    riderCode: normalized,
    excludeId: candidate.id,
  });
  if (dup) {
    return { ok: false, code: 'DUPLICATE_RIDER_CODE', error: dup };
  }

  const updated = await updateCandidate(
    candidate.id,
    { riderCode: normalized },
    { code: input.actor.code, name: input.actor.name }
  );
  if (!updated) {
    return { ok: false, code: 'UPDATE_FAILED', error: 'فشل تحديث المرشح' };
  }

  try {
    void appendAuditLog({
      domain: 'recruitment',
      action: 'rider_code_linked_to_live_rider',
      entityType: 'candidate',
      entityCode: candidate.id,
      actorCode: input.actor.code,
      actorName: input.actor.name,
      before: { riderCode: previous || '' },
      after: {
        riderCode: normalized,
        liveRiderName: liveName.slice(0, 80),
        liveSheetRow: live.sheetRowIndex,
      },
    });
  } catch {
    /* non-fatal */
  }

  return {
    ok: true,
    candidate: updated,
    liveRiderNameSnapshot: liveName,
    previousRiderCode: previousNorm || '',
    financialSideEffects: {
      liabilityCreated: false,
      walletMutated: false,
      ledgerMutated: false,
      financialApply: false,
    },
  };
}
