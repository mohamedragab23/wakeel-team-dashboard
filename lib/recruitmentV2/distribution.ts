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

/**
 * Mohamed's distribution decision, as a stored record (P1-7).
 *
 * The decision (which supervisor Mohamed chose + when) must live in the
 * sheet, not only on WhatsApp. It is stored on the existing assignment
 * record — candidate cols 36 (finalAssignedSupervisorCode) + 37
 * (assignedAt) hold the supervisor + the time, and col 38
 * (assignmentNote) holds `note` below, which names the decider
 * (Mohamed), the supervisor, the time, and who executed the decision
 * in the dashboard. The funnel 'supervisor_assigned' event carries the
 * same note. No new sheet column is needed.
 *
 * Honesty rule: `decidedByUserId` is always Mohamed's user id — the
 * process (Mohamed 2026-11-30 22:21) is that Mohamed decides and the
 * manager executes. `decidedDirectlyByMohamed` distinguishes the two
 * cases the dashboard can actually verify: Mohamed clicked it himself
 * (admin, his own code) vs. the manager executed a decision Mohamed
 * gave him (e.g. on WhatsApp) — the note says which one it was.
 */
export type DistributionDecision = {
  supervisorCode: string;
  supervisorName: string;
  /** Mohamed's user id — the decider, per the agreed process. */
  decidedByUserId: string;
  decidedAtIso: string;
  /** Who executed the decision in the dashboard (manager or Mohamed). */
  executedByUserId: string;
  executedByName: string;
  decidedDirectlyByMohamed: boolean;
  /** Arabic note stored in col 38 (assignmentNote) + the funnel event. */
  note: string;
};

export function buildDistributionDecision(input: {
  riderName?: string;
  riderCode?: string;
  supervisorCode: string;
  supervisorName?: string;
  decidedByUserId: string;
  decidedAtIso?: string;
  executedByUserId: string;
  executedByName?: string;
  decidedDirectlyByMohamed: boolean;
}): DistributionDecision {
  const supervisorCode = String(input.supervisorCode ?? '').trim();
  if (!supervisorCode) throw new Error('كود المشرف مطلوب لتسجيل قرار التوزيع');
  const decidedByUserId = String(input.decidedByUserId ?? '').trim();
  if (!decidedByUserId) throw new Error('معرّف من قرر التوزيع (محمد) مطلوب');
  const executedByUserId = String(input.executedByUserId ?? '').trim();
  if (!executedByUserId) throw new Error('معرّف من نفّذ التوزيع مطلوب');
  const decidedAtIso = String(input.decidedAtIso ?? new Date().toISOString()).trim();
  if (!decidedAtIso) throw new Error('تاريخ قرار التوزيع مطلوب');
  const supervisorName = String(input.supervisorName ?? '').trim();
  const riderName = String(input.riderName ?? '').trim();
  const riderCode = String(input.riderCode ?? '').trim();
  const riderLabel = riderName || riderCode
    ? `${riderName ? riderName : ''}${riderName && riderCode ? ' ' : ''}${riderCode ? `(كود ${riderCode})` : ''}`
    : 'الطيار';
  const supervisorLabel = supervisorName
    ? `${supervisorName} (${supervisorCode})`
    : supervisorCode;
  const executedByName = String(input.executedByName ?? '').trim();
  const executorLabel = executedByName
    ? `${executedByName} (${executedByUserId})`
    : executedByUserId;
  const note = input.decidedDirectlyByMohamed
    ? `قرار محمد: وزّع ${riderLabel} على المشرف ${supervisorLabel} بتاريخ ${decidedAtIso} — قرر محمد بنفسه من الداشبورد`
    : `قرار محمد: وزّع ${riderLabel} على المشرف ${supervisorLabel} بتاريخ ${decidedAtIso} — القرار من محمد، ونفّذه مسئول التعيينات ${executorLabel} من الداشبورد`;
  return {
    supervisorCode,
    supervisorName,
    decidedByUserId,
    decidedAtIso,
    executedByUserId,
    executedByName,
    decidedDirectlyByMohamed: input.decidedDirectlyByMohamed,
    note,
  };
}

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
