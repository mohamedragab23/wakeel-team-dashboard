/**
 * Recruitment V2 — funnel dashboard engine (pure, Phase 4).
 *
 * Mohamed's question (plan §1.7): for every advertising girl and every ad,
 * how many applicants came in, how many the girl replied to, how many were
 * entered, how many came to register, how many attended the lecture, how
 * many actually started working.
 *
 * HONEST DEFINITIONS — every metric is derived from fields that actually
 * exist in the system, and the gaps are reported as NOT RECORDED instead of
 * invented numbers:
 *
 * - `entered` — distinct candidates whose row has `sourceGirl` (col 52)
 *   set. A candidate entered directly by a manager has no sourceGirl and
 *   is counted separately as `directEntry`.
 * - `contacted` / `notContacted` — DISTINCT candidates with a
 *   `manager_contact` funnel event (payload.contacted true / false).
 *   Counting distinct candidates, not events: a candidate contacted twice
 *   still counts once. (The raw event counts live in `eventTotals`, which
 *   reuses Phase 1 `funnelCounts`.)
 * - `awaitingContact` — candidates with a girl intake (sourceGirl set) and
 *   NO `manager_contact` event at all. This is the flag list: applicants
 *   who entered the system and the recruitment manager has not followed
 *   up with yet. NOTE: it does NOT measure whether the girl replied to
 *   someone on WhatsApp — that conversation happens BEFORE the intake and
 *   is not recorded anywhere (see `notRecorded`).
 * - `papersComplete` — computed LIVE from the candidate's stored docs
 *   (`buildChecklistFromDocs` + `papersComplete`). The `papersStatus`
 *   column (col 56) is NOT used: it is set to 'incomplete' at intake and
 *   no code ever updates it, so it would report 0 forever.
 * - `lecturesAttended` — candidate row `lectureAttendance` (col 8) =
 *   'حضر'.
 * - `activated` — candidate row `activationStatus` (col 10) =
 *   'مفعل - تم القبول'.
 * - `working` — activated AND `equipmentStatus` (col 12) = 'تم الاستلام'
 *   AND `finalAssignedSupervisorCode` (col 36) non-empty (plan §4.3.6:
 *   activated + equipment received + supervisor assigned).
 * - `appointmentsDone` — NOT MEASURABLE and reported as null: the
 *   `appointmentStatus` column (col 55) is never written by any code and
 *   `appointment_done` funnel events are never appended. The office-
 *   appointment step has no write path in the system yet (plan §3.3) —
 *   "came to register" cannot be counted until the manager records the
 *   appointment outcome on the system.
 * - `messagesReceived` / `girlReplies` (plan §4.3 steps 1–2: how many
 *   messaged, how many the girl replied to) — NOT RECORDED: WhatsApp is
 *   not readable by the system, and the daily manual counter (plan §5.1)
 *   was never chosen/built. The dashboard says so explicitly instead of
 *   pretending the intake count is the reply count.
 *
 * Date filter: candidates are filtered by `appliedDate` (col 4); events by
 * the date part of `createdAtIso` — and only for applicants in the filtered
 * cohort (an event's girl/ad/governorate fall back to its candidate's row,
 * since most events carry no attribution of their own).
 *
 * Scoping (Mohamed §6.7 + Phase 2): admin sees everything; a recruitment
 * manager sees only his governorate(s) (pipe-list aware); a girl sees
 * only her own numbers (forced `sourceGirl === her user id`). Scope
 * violations throw with a clear Arabic error (fail closed).
 */

import { buildChecklistFromDocs, type CandidateDoc } from './documents';
import {
  funnelCounts,
  type FunnelCounts,
  type FunnelEvent,
} from './funnel';
import { papersComplete } from './papers';
import {
  canManagerAccessCandidate,
  normalizeGovernorate,
  splitManagerGovernorates,
} from './roles';

/** Candidate-row column indexes (0-based) — see CANDIDATE_HEADERS order in lib/recruitment/types.ts. */
const COL = {
  id: 0,
  fullName: 1,
  phone: 2,
  appliedDate: 4,
  lectureAttendance: 8,
  activationStatus: 10,
  equipmentStatus: 12,
  vehicleType: 22,
  governorate: 24,
  vehiclePlan: 57,
  finalAssignedSupervisorCode: 36,
  sourceGirl: 52,
  sourceAdId: 53,
} as const;

export type FunnelDashboardFilter = {
  girlUserId?: string;
  adId?: string;
  governorate?: string;
  /** Inclusive, YYYY-MM-DD. */
  fromIso?: string;
  /** Inclusive, YYYY-MM-DD. */
  toIso?: string;
};

export type FunnelScope =
  | { role: 'admin' }
  | { role: 'recruitment_manager'; governorate: string }
  | { role: 'advertising_girl'; userId: string };

export type FunnelStageCounts = {
  entered: number;
  directEntry: number;
  contacted: number;
  notContacted: number;
  awaitingContact: number;
  papersComplete: number;
  lecturesAttended: number;
  activated: number;
  working: number;
  /** Not measurable — the appointment step has no write path (see header). */
  appointmentsDone: null;
};

export type FunnelBreakdownRow = FunnelStageCounts & {
  key: string;
  label: string;
};

export type AwaitingContactRow = {
  candidateId: string;
  fullName: string;
  phone: string;
  girlUserId: string;
  girlName: string;
  adId: string;
  adTitle: string;
  governorate: string;
  appliedDate: string;
  intakeAtIso: string;
};

export type NotRecordedMetric = {
  key: string;
  labelAr: string;
  reasonAr: string;
};

export type FunnelDashboard = {
  totals: FunnelStageCounts;
  /** Raw event counts (Phase 1 funnelCounts) — events, not people. */
  eventTotals: FunnelCounts;
  byGirl: FunnelBreakdownRow[];
  byAd: FunnelBreakdownRow[];
  byGovernorate: FunnelBreakdownRow[];
  awaitingContact: AwaitingContactRow[];
  notRecorded: NotRecordedMetric[];
  /** Arabic definition per metric key (shown under the dashboard). */
  definitions: Record<string, string>;
  /** Candidates excluded from a date-filtered view (no appliedDate). */
  excludedUndated: number;
  /** Events excluded because their applicant is outside the filtered cohort. */
  excludedOrphanEvents: number;
  scope: { role: string; girlUserId?: string; governorate?: string };
  filter: FunnelDashboardFilter;
};

export type DashboardAd = {
  adId: string;
  title: string;
  girlUserId: string;
  girlName: string;
};

export const NOT_RECORDED: NotRecordedMetric[] = [
  {
    key: 'messages_received',
    labelAr: 'عدد اللي بعتوا (رسائل واتساب/سوشيال)',
    reasonAr:
      'غير مسجل في السيستم — واتساب البنات مش متاح للقراءة، ومفيش عدّاد يومي مبني (خطة §5.1).',
  },
  {
    key: 'girl_replies',
    labelAr: 'عدد اللي ردت عليهم البنت',
    reasonAr:
      'غير مسجل في السيستم — الرد بيحصل على واتساب قبل إدخال المتقدم، والسيستم بيشوف المتقدم بس من لحظة إدخاله.',
  },
  {
    key: 'appointments_done',
    labelAr: 'عدد اللي جم سجلوا فعلاً (ميعاد المكتب تم)',
    reasonAr:
      'غير مسجل في السيستم — عمود appointmentStatus مش بيتكتب من أي كود، وخطوة تسجيل نتيجة الميعاد لسه مش مبنية.',
  },
];

export const FUNNEL_DEFINITIONS: Record<string, string> = {
  entered:
    'متقدمين دخلوا السيستم عن طريق بنت إعلانات (عمود sourceGirl في صف المرشح).',
  directEntry:
    'متقدمين دخلوا مباشرة من غير بنت إعلانات (مفيش sourceGirl) — مش محسوبين على أي بنت.',
  contacted:
    'متقدمين مميزين سجل مسئول التعيينات إنه تواصل معاهم (حدث manager_contact بـ contacted=true).',
  notContacted:
    'متقدمين سجل مسئول التعيينات إنه لم يتواصل معاهم (حدث manager_contact بـ contacted=false).',
  awaitingContact:
    'متقدمين دخلوا ولسه مسئول التعيينات متواصلش معاهم خالص (مفيش أي حدث manager_contact) — دي قايمة التنبيه.',
  papersComplete:
    'متقدمين ورقهم كامل حسب المستندات المرفوعة فعلاً (محسوب لحظياً من تاب المستندات — مش من عمود papersStatus اللي مش بيتحدث).',
  lecturesAttended: 'متقدمين حضور المحاضرة = حضر (عمود lectureAttendance).',
  activated: 'متقدمين حالة التفعيل = مفعل - تم القبول (عمود activationStatus).',
  working:
    'متقدمين اتفعلوا + استلموا المعدات + اتعين لهم مشرف (تفعيل + equipmentStatus تم الاستلام + finalAssignedSupervisorCode).',
  appointmentsDone:
    'غير قابل للقياس حالياً — نتيجة ميعاد المكتب مش بتتسجل في السيستم.',
};

type CandidateView = {
  candidateId: string;
  fullName: string;
  phone: string;
  appliedDate: string;
  governorate: string;
  sourceGirl: string;
  sourceAdId: string;
  lectureAttendance: string;
  activationStatus: string;
  equipmentStatus: string;
  finalAssignedSupervisorCode: string;
  papersDone: boolean;
};

function emptyCounts(): FunnelStageCounts {
  return {
    entered: 0,
    directEntry: 0,
    contacted: 0,
    notContacted: 0,
    awaitingContact: 0,
    papersComplete: 0,
    lecturesAttended: 0,
    activated: 0,
    working: 0,
    appointmentsDone: null,
  };
}

function cell(row: readonly string[], i: number): string {
  return String(row[i] ?? '').trim();
}

function dayOf(iso: string): string {
  return String(iso ?? '').slice(0, 10);
}

function inDateRange(day: string, fromIso?: string, toIso?: string): boolean {
  if (fromIso && day < fromIso) return false;
  if (toIso && day > toIso) return false;
  return true;
}

/**
 * Build the funnel dashboard. Throws (Arabic message) on an invalid scope
 * or a filter that escapes the caller's scope — fail closed.
 */
export function buildFunnelDashboard(input: {
  candidateRows: readonly (readonly string[])[];
  events: readonly FunnelEvent[];
  ads: readonly DashboardAd[];
  docsByCandidate: ReadonlyMap<string, readonly CandidateDoc[]>;
  scope: FunnelScope;
  filter?: FunnelDashboardFilter;
}): FunnelDashboard {
  const scope = input.scope;
  const filter: FunnelDashboardFilter = {
    girlUserId: String(input.filter?.girlUserId ?? '').trim() || undefined,
    adId: String(input.filter?.adId ?? '').trim() || undefined,
    governorate: String(input.filter?.governorate ?? '').trim() || undefined,
    fromIso: String(input.filter?.fromIso ?? '').trim() || undefined,
    toIso: String(input.filter?.toIso ?? '').trim() || undefined,
  };

  // --- scope validation (fail closed) ---
  if (scope.role === 'recruitment_manager') {
    const govs = splitManagerGovernorates(scope.governorate);
    if (govs.length === 0) {
      throw new Error('المحافظة غير مسجلة لحسابك في شيت Admins (عمود dataZone) — اطلب من الأدمن تسجيلها');
    }
    if (filter.governorate && !govs.includes(normalizeGovernorate(filter.governorate))) {
      throw new Error('الفلتر ده خارج محافظاتك — بتشوف محافظاتك بس');
    }
  }
  if (scope.role === 'advertising_girl') {
    const me = String(scope.userId ?? '').trim();
    if (!me) throw new Error('معرّف بنت الإعلانات مطلوب');
    if (filter.girlUserId && filter.girlUserId !== me) {
      throw new Error('بتشوفي أرقامك انتي بس');
    }
    filter.girlUserId = me;
  }

  const girlNameById = new Map<string, string>();
  const adTitleById = new Map<string, string>();
  for (const ad of input.ads) {
    if (ad.girlUserId && ad.girlName && !girlNameById.has(ad.girlUserId)) {
      girlNameById.set(ad.girlUserId, ad.girlName);
    }
    if (ad.adId && ad.title) adTitleById.set(ad.adId, ad.title);
  }

  // --- candidates (distinct people; date filter by appliedDate) ---
  const hasDateFilter = Boolean(filter.fromIso || filter.toIso);
  let excludedUndated = 0;
  const candidates: CandidateView[] = [];
  for (const row of input.candidateRows) {
    const candidateId = cell(row, COL.id);
    if (!candidateId) continue;
    const governorate = cell(row, COL.governorate);
    const sourceGirl = cell(row, COL.sourceGirl);
    const sourceAdId = cell(row, COL.sourceAdId);
    const appliedDate = cell(row, COL.appliedDate);
    // Scope first: a girl sees only her own intakes; a manager only his governorates.
    if (scope.role === 'advertising_girl' && sourceGirl !== scope.userId) continue;
    if (
      scope.role === 'recruitment_manager' &&
      !canManagerAccessCandidate(scope.governorate, governorate)
    ) {
      continue;
    }
    // Explicit filters.
    if (filter.girlUserId && sourceGirl !== filter.girlUserId) continue;
    if (filter.adId && sourceAdId !== filter.adId) continue;
    if (filter.governorate && normalizeGovernorate(governorate) !== normalizeGovernorate(filter.governorate)) continue;
    if (hasDateFilter) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(appliedDate)) {
        excludedUndated += 1;
        continue;
      }
      if (!inDateRange(appliedDate, filter.fromIso, filter.toIso)) continue;
    }
    const docs = input.docsByCandidate.get(candidateId) ?? [];
    candidates.push({
      candidateId,
      fullName: cell(row, COL.fullName),
      phone: cell(row, COL.phone),
      appliedDate,
      governorate,
      sourceGirl,
      sourceAdId,
      lectureAttendance: cell(row, COL.lectureAttendance),
      activationStatus: cell(row, COL.activationStatus),
      equipmentStatus: cell(row, COL.equipmentStatus),
      finalAssignedSupervisorCode: cell(row, COL.finalAssignedSupervisorCode),
      papersDone: papersComplete(
        buildChecklistFromDocs(docs),
        cell(row, COL.vehicleType),
        cell(row, COL.vehiclePlan)
      ),
    });
  }

  // --- events: attributed to the filtered applicant cohort ---
  // Most events carry no girl/ad/governorate of their own (only the
  // girl_intake event does) — attribution falls back to the candidate's
  // row, which is also what enforces the caller's scope on events. An
  // event whose candidate is outside the filtered cohort (e.g. applied
  // before the date window) is excluded and counted, never silently
  // dropped: the dashboard is about one applicant cohort, and the event
  // totals count events in the window FOR that cohort.
  const byId = new Map(candidates.map((c) => [c.candidateId, c]));
  let excludedOrphanEvents = 0;
  const events = input.events.filter((e) => {
    const cand = byId.get(e.candidateId);
    if (!cand) {
      excludedOrphanEvents += 1;
      return false;
    }
    const girl = e.girlUserId ?? cand.sourceGirl;
    const ad = e.adId ?? cand.sourceAdId;
    const gov = e.governorate ?? cand.governorate;
    if (filter.girlUserId && girl !== filter.girlUserId) return false;
    if (filter.adId && ad !== filter.adId) return false;
    if (filter.governorate && normalizeGovernorate(gov) !== normalizeGovernorate(filter.governorate)) return false;
    if (hasDateFilter && !inDateRange(dayOf(e.createdAtIso), filter.fromIso, filter.toIso)) return false;
    return true;
  });

  // Distinct-candidate contact state (from events).
  const contactedIds = new Set<string>();
  const notContactedIds = new Set<string>();
  const hasAnyContactEvent = new Set<string>();
  const intakeAtByCandidate = new Map<string, string>();
  for (const e of events) {
    if (e.type === 'manager_contact') {
      hasAnyContactEvent.add(e.candidateId);
      if (e.payload?.contacted) contactedIds.add(e.candidateId);
      else notContactedIds.add(e.candidateId);
    }
    if (e.type === 'girl_intake' && !intakeAtByCandidate.has(e.candidateId)) {
      intakeAtByCandidate.set(e.candidateId, e.createdAtIso);
    }
  }
  // A candidate counts as "contacted" if ANY contact event says contacted=true;
  // a "not contacted" record for the same candidate does not cancel a successful contact.
  for (const id of contactedIds) notContactedIds.delete(id);

  // --- stage counting (distinct candidates) ---
  function countStage(list: readonly CandidateView[]): FunnelStageCounts {
    const c = emptyCounts();
    for (const cand of list) {
      if (cand.sourceGirl) c.entered += 1;
      else c.directEntry += 1;
      if (contactedIds.has(cand.candidateId)) c.contacted += 1;
      if (notContactedIds.has(cand.candidateId)) c.notContacted += 1;
      if (cand.sourceGirl && !hasAnyContactEvent.has(cand.candidateId)) c.awaitingContact += 1;
      if (cand.papersDone) c.papersComplete += 1;
      if (cand.lectureAttendance === 'حضر') c.lecturesAttended += 1;
      if (cand.activationStatus === 'مفعل - تم القبول') {
        c.activated += 1;
        if (
          cand.equipmentStatus === 'تم الاستلام' &&
          cand.finalAssignedSupervisorCode !== ''
        ) {
          c.working += 1;
        }
      }
    }
    return c;
  }

  const totals = countStage(candidates);

  function groupBy(
    keyOf: (c: CandidateView) => string,
    labelOf: (key: string) => string
  ): FunnelBreakdownRow[] {
    const groups = new Map<string, CandidateView[]>();
    for (const cand of candidates) {
      const key = keyOf(cand);
      if (!key) continue;
      const list = groups.get(key) ?? [];
      list.push(cand);
      groups.set(key, list);
    }
    return [...groups.entries()]
      .map(([key, list]) => ({ key, label: labelOf(key), ...countStage(list) }))
      .sort((a, b) => b.entered - a.entered || a.label.localeCompare(b.label, 'ar'));
  }

  const byGirl = groupBy(
    (c) => c.sourceGirl,
    (key) => girlNameById.get(key) ?? key
  );
  const byAd = groupBy(
    (c) => c.sourceAdId,
    (key) => adTitleById.get(key) ?? key
  );
  const byGovernorate = groupBy(
    (c) => normalizeGovernorate(c.governorate),
    (key) => {
      const first = candidates.find((c) => normalizeGovernorate(c.governorate) === key);
      return first?.governorate || key;
    }
  );

  // --- awaiting-contact flag list (oldest first) ---
  const awaitingContact: AwaitingContactRow[] = candidates
    .filter((c) => c.sourceGirl && !hasAnyContactEvent.has(c.candidateId))
    .map((c) => ({
      candidateId: c.candidateId,
      fullName: c.fullName,
      phone: c.phone,
      girlUserId: c.sourceGirl,
      girlName: girlNameById.get(c.sourceGirl) ?? c.sourceGirl,
      adId: c.sourceAdId,
      adTitle: adTitleById.get(c.sourceAdId) ?? c.sourceAdId,
      governorate: c.governorate,
      appliedDate: c.appliedDate,
      intakeAtIso: intakeAtByCandidate.get(c.candidateId) ?? '',
    }))
    .sort((a, b) => (a.appliedDate || '9999').localeCompare(b.appliedDate || '9999'));

  return {
    totals,
    eventTotals: funnelCounts(events),
    byGirl,
    byAd,
    byGovernorate,
    awaitingContact,
    notRecorded: NOT_RECORDED,
    definitions: FUNNEL_DEFINITIONS,
    excludedUndated,
    excludedOrphanEvents,
    scope: {
      role: scope.role,
      girlUserId: scope.role === 'advertising_girl' ? scope.userId : undefined,
      governorate: scope.role === 'recruitment_manager' ? scope.governorate : undefined,
    },
    filter,
  };
}
