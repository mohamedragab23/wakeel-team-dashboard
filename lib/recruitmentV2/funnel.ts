/**
 * Recruitment V2 — funnel events + manager notifications (pure, Phase 1).
 *
 * Decisions from Mohamed (plan §6):
 * - §6.1: advertising girls get dashboard accounts and enter the applicants
 *   they talk to on WhatsApp / social pages. Each intake sends a
 *   NOTIFICATION to the recruitment manager, who then records whether he
 *   contacted the applicant and what the contact outcome was.
 * - §6.10: the "متابعة التعيينات" WhatsApp post is replaced by an in-system
 *   "ready for pickup" list + notification (built in a later phase; the
 *   notification mechanism modelled here is the same store).
 *
 * Events are append-only (frozen entries; appending returns a NEW log).
 * The notification row matches the existing إشعارات_التعيين tab columns
 * exactly: id | targetRole | targetUserCode | message | read | createdAt.
 * Nothing is written to any Sheet here — the store wiring is a later phase.
 */

export const FUNNEL_EVENT_TYPES = [
  'girl_intake',
  'manager_notified',
  'manager_contact',
  'appointment_set',
  'appointment_done',
  'papers_complete',
  'lecture_registered',
  'lecture_attended',
  'lecture_absent',
  'activated',
  'pickup_contact',
  'equipment_received',
  'supervisor_assigned',
  'supervisor_received',
] as const;

export type FunnelEventType = (typeof FUNNEL_EVENT_TYPES)[number];

export type FunnelEvent = {
  eventId: string;
  candidateId: string;
  type: FunnelEventType;
  actorUserId: string;
  actorRole: string;
  girlUserId?: string;
  adId?: string;
  governorate?: string;
  /** Manager-contact outcome: whether contact happened + what was said. */
  payload?: { contacted?: boolean; outcome?: string };
  note?: string;
  createdAtIso: string;
};

export type FunnelLog = readonly FunnelEvent[];

let eventCounter = 0;

function nextEventId(): string {
  eventCounter += 1;
  return `fev_${Date.now().toString(36)}_${eventCounter}`;
}

/**
 * Append one event. Returns a NEW log; the input log is untouched.
 * Idempotent on eventId: re-appending the same event returns the log unchanged.
 */
export function appendFunnelEvent(
  log: FunnelLog,
  event: FunnelEvent
): FunnelLog {
  if (log.some((e) => e.eventId === event.eventId)) return log;
  return [...log, Object.freeze({ ...event })];
}

/**
 * Build a generic Phase 3 funnel event (lecture_registered,
 * lecture_attended, lecture_absent, activated, pickup_contact,
 * equipment_received, supervisor_assigned). The event is the audit
 * record for the step; the candidate row carries the current state.
 */
export function buildFunnelEvent(input: {
  eventId?: string;
  candidateId: string;
  type: FunnelEventType;
  actorUserId: string;
  actorRole: string;
  governorate?: string;
  note?: string;
  payload?: { contacted?: boolean; outcome?: string };
  createdAtIso?: string;
}): FunnelEvent {
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) throw new Error('معرّف المرشح مطلوب لتسجيل الحدث');
  const actorUserId = String(input.actorUserId ?? '').trim();
  if (!actorUserId) throw new Error('معرّف من سجّل الحدث مطلوب');
  return {
    eventId: input.eventId ?? nextEventId(),
    candidateId,
    type: input.type,
    actorUserId,
    actorRole: String(input.actorRole ?? '').trim(),
    governorate: input.governorate,
    payload: input.payload,
    note: input.note,
    createdAtIso: input.createdAtIso ?? new Date().toISOString(),
  };
}

/** Build a girl-intake event (advertising girl enters an applicant). */
export function buildGirlIntakeEvent(input: {
  eventId?: string;
  candidateId: string;
  girlUserId: string;
  adId?: string;
  governorate?: string;
  createdAtIso?: string;
}): FunnelEvent {
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) throw new Error('معرّف المرشح مطلوب لتسجيل دخول بنت الإعلانات');
  const girlUserId = String(input.girlUserId ?? '').trim();
  if (!girlUserId) throw new Error('معرّف بنت الإعلانات مطلوب');
  return {
    eventId: input.eventId ?? nextEventId(),
    candidateId,
    type: 'girl_intake',
    actorUserId: girlUserId,
    actorRole: 'advertising_girl',
    girlUserId,
    adId: input.adId,
    governorate: input.governorate,
    createdAtIso: input.createdAtIso ?? new Date().toISOString(),
  };
}

export type IntakeNotificationRow = [
  id: string,
  targetRole: string,
  targetUserCode: string,
  message: string,
  read: string,
  createdAt: string,
];

/**
 * Build the إشعارات_التعيين row for a girl intake. Target role is always
 * `recruitment_manager`; targetUserCode is the governorate manager's user id
 * when known, otherwise '' (broadcast to all recruitment managers).
 */
export function buildIntakeNotificationRow(input: {
  notificationId?: string;
  candidateId: string;
  candidateName: string;
  girlName: string;
  adTitle?: string;
  governorate?: string;
  managerUserCode?: string | null;
  createdAtIso?: string;
}): IntakeNotificationRow {
  const candidateName = String(input.candidateName ?? '').trim();
  if (!candidateName) throw new Error('اسم المرشح مطلوب للإشعار');
  const girlName = String(input.girlName ?? '').trim();
  if (!girlName) throw new Error('اسم بنت الإعلانات مطلوب للإشعار');
  const parts = [`متقدم جديد من بنت الإعلانات ${girlName}: ${candidateName}`];
  if (input.adTitle?.trim()) parts.push(`الإعلان: ${input.adTitle.trim()}`);
  if (input.governorate?.trim()) parts.push(`المحافظة: ${input.governorate.trim()}`);
  parts.push('يرجى التواصل وتسجيل نتيجة التواصل');
  return [
    input.notificationId ?? `n_${Date.now().toString(36)}_${eventCounter + 1}`,
    'recruitment_manager',
    String(input.managerUserCode ?? '').trim(),
    parts.join(' — '),
    'false',
    input.createdAtIso ?? new Date().toISOString(),
  ];
}

/**
 * Build the إشعارات_التعيين row for a rider who just became
 * pending-distribution (P1-7): he was activated but has no supervisor
 * yet, so Mohamed (admin) must decide which supervisor he goes to.
 * Target role is always `admin`; targetUserCode is Mohamed's user id
 * (getMohamedUserId) so the notice lands on his account, not on every
 * admin. Mirrors the activation notification to the recruitment manager
 * (same 6 columns, same store.appendNotificationRow call).
 */
export function buildPendingDistributionNotificationRow(input: {
  notificationId?: string;
  candidateName: string;
  riderCode: string;
  governorate?: string;
  mohamedUserId: string;
  createdAtIso?: string;
}): IntakeNotificationRow {
  const candidateName = String(input.candidateName ?? '').trim();
  if (!candidateName) throw new Error('اسم الطيار مطلوب للإشعار');
  const riderCode = String(input.riderCode ?? '').trim();
  if (!riderCode) throw new Error('كود الطيار مطلوب للإشعار');
  const mohamedUserId = String(input.mohamedUserId ?? '').trim();
  if (!mohamedUserId) throw new Error('معرّف محمد (الأدمن) مطلوب للإشعار');
  const parts = [`طيار بانتظار التوزيع: ${candidateName} (كود ${riderCode})`];
  if (input.governorate?.trim()) parts.push(`المحافظة: ${input.governorate.trim()}`);
  parts.push('تم تفعيله ولم يُوزَّع على مشرف بعد — حدّد المشرف من شاشة التوزيع');
  return buildNotificationRow({
    notificationId: input.notificationId,
    targetRole: 'admin',
    targetUserCode: mohamedUserId,
    message: parts.join(' — '),
    createdAtIso: input.createdAtIso,
  });
}

/**
 * P2 follow-up — a reactivated rider becomes pending-distribution only
 * when his equipment is RE-ISSUED (reactivation equipment route), so the
 * activation-time admin notification does not cover him. Notify Mohamed
 * exactly once: on the transition to re-issued (`equipmentReissued` true
 * while `wasEquipmentReissued` was false), and only while the rider
 * still has no supervisor (`distributedSupervisorCode` empty — already
 * distributed means he is not pending-distribution any more).
 */
export function shouldNotifyReactivationPendingDistribution(input: {
  equipmentReissued: boolean;
  wasEquipmentReissued: boolean;
  distributedSupervisorCode: string;
}): boolean {
  if (!input.equipmentReissued) return false;
  if (input.wasEquipmentReissued) return false;
  return !String(input.distributedSupervisorCode ?? '').trim();
}

/**
 * Build a generic إشعارات_التعيين row (same 6 columns as the intake
 * notification): id | targetRole | targetUserCode | message | read |
 * createdAt. Used by Phase 3 (activation → ready-for-pickup notice).
 * targetUserCode '' means broadcast to everyone with that role.
 */
export function buildNotificationRow(input: {
  notificationId?: string;
  targetRole: string;
  targetUserCode?: string;
  message: string;
  createdAtIso?: string;
}): IntakeNotificationRow {
  const message = String(input.message ?? '').trim();
  if (!message) throw new Error('نص الإشعار مطلوب');
  const targetRole = String(input.targetRole ?? '').trim();
  if (!targetRole) throw new Error('الدور المستهدف للإشعار مطلوب');
  return [
    input.notificationId ?? `n_${Date.now().toString(36)}_${eventCounter + 1}`,
    targetRole,
    String(input.targetUserCode ?? '').trim(),
    message,
    'false',
    input.createdAtIso ?? new Date().toISOString(),
  ];
}

export type ManagerContactResult =
  | { ok: true; log: FunnelLog; event: FunnelEvent }
  | { ok: false; error: string };

/**
 * Record the recruitment manager's contact outcome (Mohamed §6.1):
 * whether he contacted the applicant and what the outcome was.
 * The outcome text is ALWAYS required — even when he did not contact them
 * (then it records why not).
 */
export function recordManagerContact(
  log: FunnelLog,
  input: {
    eventId?: string;
    candidateId: string;
    managerUserId: string;
    contacted: boolean;
    outcome: string;
    createdAtIso?: string;
  }
): ManagerContactResult {
  const outcome = String(input.outcome ?? '').trim();
  if (!outcome) {
    return { ok: false, error: 'نتيجة التواصل مطلوبة (اكتب رد المتقدم حتى لو لم يتم التواصل)' };
  }
  const candidateId = String(input.candidateId ?? '').trim();
  if (!candidateId) return { ok: false, error: 'معرّف المرشح مطلوب' };
  const managerUserId = String(input.managerUserId ?? '').trim();
  if (!managerUserId) return { ok: false, error: 'معرّف مسئول التعيينات مطلوب' };
  const event: FunnelEvent = {
    eventId: input.eventId ?? nextEventId(),
    candidateId,
    type: 'manager_contact',
    actorUserId: managerUserId,
    actorRole: 'recruitment_manager',
    payload: { contacted: input.contacted, outcome },
    createdAtIso: input.createdAtIso ?? new Date().toISOString(),
  };
  return { ok: true, log: appendFunnelEvent(log, event), event };
}

export type FunnelCounts = {
  intake: number;
  contacted: number;
  notContacted: number;
  appointmentsDone: number;
  papersComplete: number;
  lecturesAttended: number;
  activated: number;
  working: number;
};

export type FunnelFilter = {
  girlUserId?: string;
  adId?: string;
  governorate?: string;
  fromIso?: string;
  toIso?: string;
};

/** Count funnel stages, optionally filtered by girl / ad / governorate / date range. */
export function funnelCounts(log: FunnelLog, filter: FunnelFilter = {}): FunnelCounts {
  const counts: FunnelCounts = {
    intake: 0,
    contacted: 0,
    notContacted: 0,
    appointmentsDone: 0,
    papersComplete: 0,
    lecturesAttended: 0,
    activated: 0,
    working: 0,
  };
  const dayOf = (e: FunnelEvent): string => String(e.createdAtIso ?? '').slice(0, 10);
  for (const e of log) {
    if (filter.girlUserId && e.girlUserId !== filter.girlUserId) continue;
    if (filter.adId && e.adId !== filter.adId) continue;
    if (filter.governorate && e.governorate !== filter.governorate) continue;
    if (filter.fromIso && dayOf(e) < filter.fromIso) continue;
    if (filter.toIso && dayOf(e) > filter.toIso) continue;
    switch (e.type) {
      case 'girl_intake':
        counts.intake += 1;
        break;
      case 'manager_contact':
        if (e.payload?.contacted) counts.contacted += 1;
        else counts.notContacted += 1;
        break;
      case 'appointment_done':
        counts.appointmentsDone += 1;
        break;
      case 'papers_complete':
        counts.papersComplete += 1;
        break;
      case 'lecture_attended':
        counts.lecturesAttended += 1;
        break;
      case 'activated':
        counts.activated += 1;
        break;
      case 'supervisor_assigned':
        counts.working += 1;
        break;
      default:
        break;
    }
  }
  return counts;
}

/** All events for one candidate, in log order. */
export function eventsForCandidate(log: FunnelLog, candidateId: string): FunnelEvent[] {
  return log.filter((e) => e.candidateId === candidateId);
}
