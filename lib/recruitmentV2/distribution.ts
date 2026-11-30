/**
 * Recruitment V2 — distribution validation (pure, Phase 3 + 22:21 fix).
 *
 * Mohamed's answer 2026-11-30 22:21: the recruitment manager asks Mohamed
 * (as manager) which supervisor the new rider goes to; Mohamed decides;
 * the manager picks the supervisor's name from the dashboard — then the
 * assignment is created and added automatically to the sheet.
 *
 * So distribution is NO LONGER admin-only: a recruitment manager may
 * distribute riders in HIS governorate(s) (pipe-list aware, same rule as
 * the contact/activation routes — WA-020 general sees all 3 governorates,
 * WA-023 Seif sees الإسكندرية only). Admin (Mohamed) may distribute
 * anyone. Girls can never distribute (the route rejects their role).
 *
 * The rider must be activated, and the supervisor must exist in the
 * supervisors list (read from the المشرفين sheet) — never a free-text
 * code. Re-assigning the same supervisor is a no-op success (idempotent).
 * The المناديب row itself is built by riders.ts and written by the route
 * via the store — not validated here.
 */

import { ACTIVATION_STATUS_VALUE } from './config';
import { canManagerAccessCandidate } from './roles';

export type DistributionCandidateInput = {
  candidateId: string;
  riderCode: string;
  fullName: string;
  activationStatus: string;
  finalAssignedSupervisorCode: string;
  /** Candidate's governorate (Arabic) — the manager-scope check. */
  governorate: string;
};

export type SupervisorInput = {
  code: string;
  name: string;
};

export type ValidateDistributionResult =
  | { ok: true; alreadyAssigned: boolean }
  | { ok: false; error: string; forbidden?: boolean };

export function validateDistribution(input: {
  actorRole: string;
  /** The manager's dataZone (pipe-separated governorates); ignored for admin. */
  actorGovernorate?: string;
  candidate: DistributionCandidateInput | null;
  supervisorCode: string;
  supervisors: readonly SupervisorInput[];
}): ValidateDistributionResult {
  const actorRole = String(input.actorRole ?? '').trim();
  if (actorRole !== 'admin' && actorRole !== 'recruitment_manager') {
    return {
      ok: false,
      error: 'التوزيع متاح لمسئول التعيينات أو الأدمن فقط',
      forbidden: true,
    };
  }
  if (!input.candidate) {
    return { ok: false, error: 'المرشح غير موجود' };
  }
  if (actorRole === 'recruitment_manager') {
    const gov = String(input.actorGovernorate ?? '').trim();
    if (
      !gov ||
      !canManagerAccessCandidate(gov, String(input.candidate.governorate ?? ''))
    ) {
      return {
        ok: false,
        error: 'هذا المرشح مش من محافظتك — التوزيع للمحافظات بتاعتك بس',
        forbidden: true,
      };
    }
  }
  if (
    String(input.candidate.activationStatus ?? '').trim() !== ACTIVATION_STATUS_VALUE
  ) {
    return {
      ok: false,
      error: 'التوزيع للمفعّلين فقط — هذا المرشح لم يُفعَّل بعد',
    };
  }
  const supervisorCode = String(input.supervisorCode ?? '').trim();
  if (!supervisorCode) {
    return { ok: false, error: 'كود المشرف مطلوب' };
  }
  const supervisor = input.supervisors.find(
    (s) => String(s.code ?? '').trim() === supervisorCode
  );
  if (!supervisor) {
    return {
      ok: false,
      error: `المشرف «${supervisorCode}» غير موجود في ورقة المشرفين — اختر مشرفاً من القائمة`,
    };
  }
  if (
    String(input.candidate.finalAssignedSupervisorCode ?? '').trim() ===
    supervisorCode
  ) {
    return { ok: true, alreadyAssigned: true };
  }
  return { ok: true, alreadyAssigned: false };
}
