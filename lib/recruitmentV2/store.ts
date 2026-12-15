/**
 * Recruitment V2 — Sheets store (Phase 2).
 *
 * All V2 recruitment data lives in the SAME production sheet (Mohamed's
 * rule): the 3 new V2 tabs + the 6 append-only columns at the end of
 * مرشحين_التعيين (cols 53–58, BA:BF). Nothing here touches any existing
 * tab, column, or row — appends only, plus targeted cell updates on the
 * candidate row itself (contact/appointment/papers status).
 *
 * The store is fail-closed on reads: a Sheets failure throws instead of
 * returning an empty list as if nothing existed (the old silent-[] bug).
 * The in-memory implementation backs the tests.
 */

import { getRecruitmentV2SpreadsheetId } from './config';
import { RecruitmentV2Error } from './errors';
import {
  docToRow,
  docFromRow,
  type CandidateDoc,
} from './documents';
import {
  type FunnelEvent,
} from './funnel';
import {
  findManagerForGovernorate,
  type ManagerProfile,
} from './roles';
import {
  RIDERS_TAB_TITLE,
  RIDER_UPDATE_COLS,
  assertRidersHeader,
  findRiderRowIndex,
} from './riders';
import {
  candidateToRow,
  rowToCandidate,
} from '@/lib/recruitment/recruitmentSheetParser';
import {
  SHEET_CANDIDATES,
  SHEET_NOTIFICATIONS,
  type Candidate,
} from '@/lib/recruitment/types';

export const V2_TAB_ADS = 'إعلانات_التوظيف_V2';
export const V2_TAB_FUNNEL_EVENTS = 'أحداث_الفانل_V2';
export const V2_TAB_DOCS = 'مستندات_المرشحين_V2';
/** Phase 3 — confirmed reactivations (one row per reactivation). */
export const V2_TAB_REACTIVATIONS = 'إعادة_تفعيل_V2';

export const V2_REACTIVATION_HEADERS = [
  'reactivationId',
  'riderCode',
  'fullName',
  'phone',
  'governorate',
  'zone',
  'status',
  'reactivatedAtIso',
  'confirmedByUserId',
  'equipmentReissued',
  'equipmentNote',
  'createdAtIso',
  // Lecture repeat — Mohamed's decision 2026-12-01 00:03 ("اه بيعيد
  // المحاضرة"): a reactivated rider repeats the lecture before he can
  // be activated/distributed. Papers are NOT re-required (already
  // submitted at first hiring).
  'lectureDateIso',
  'lectureAttendance',
  'lectureAbsenceReason',
  'activationDateIso',
  'activationConfirmed',
  // Distribution — Mohamed's decision 2026-12-01 00:47: the recruitment
  // manager picks the supervisor for a reactivated rider too (after
  // pickup is done). Recorded on the record itself: who was assigned,
  // by whom, and when. Append-only, at the end.
  'distributedSupervisorCode',
  'distributedByUserId',
  'distributedAtIso',
] as const;

/** Status of a confirmed reactivation record. */
export const REACTIVATION_RECORD_STATUS = 'مُعاد تفعيله';

export type ReactivationRecord = {
  reactivationId: string;
  riderCode: string;
  fullName: string;
  phone: string;
  governorate: string;
  zone: string;
  status: string;
  reactivatedAtIso: string;
  confirmedByUserId: string;
  equipmentReissued: boolean;
  equipmentNote: string;
  createdAtIso: string;
  /** Repeated-lecture fields (Mohamed 2026-12-01): '' until set. */
  lectureDateIso: string;
  /** '' | 'حاضر' | 'غائب' */
  lectureAttendance: string;
  lectureAbsenceReason: string;
  activationDateIso: string;
  activationConfirmed: boolean;
  /** Distribution (Mohamed 2026-12-01 00:47): '' until distributed. */
  distributedSupervisorCode: string;
  distributedByUserId: string;
  distributedAtIso: string;
};

export function reactivationToRow(r: ReactivationRecord): unknown[] {
  return [
    r.reactivationId,
    r.riderCode,
    r.fullName,
    r.phone,
    r.governorate,
    r.zone,
    r.status,
    r.reactivatedAtIso,
    r.confirmedByUserId,
    r.equipmentReissued ? 'yes' : 'no',
    r.equipmentNote,
    r.createdAtIso,
    r.lectureDateIso ?? '',
    r.lectureAttendance ?? '',
    r.lectureAbsenceReason ?? '',
    r.activationDateIso ?? '',
    r.activationConfirmed ? 'yes' : 'no',
    r.distributedSupervisorCode ?? '',
    r.distributedByUserId ?? '',
    r.distributedAtIso ?? '',
  ];
}

export function reactivationFromRow(row: unknown[]): ReactivationRecord | null {
  const reactivationId = String(row[0] ?? '').trim();
  if (!reactivationId) return null;
  return {
    reactivationId,
    riderCode: String(row[1] ?? '').trim(),
    fullName: String(row[2] ?? '').trim(),
    phone: String(row[3] ?? '').trim(),
    governorate: String(row[4] ?? '').trim(),
    zone: String(row[5] ?? '').trim(),
    status: String(row[6] ?? '').trim(),
    reactivatedAtIso: String(row[7] ?? '').trim(),
    confirmedByUserId: String(row[8] ?? '').trim(),
    equipmentReissued: String(row[9] ?? '').trim().toLowerCase() === 'yes',
    equipmentNote: String(row[10] ?? '').trim(),
    createdAtIso: String(row[11] ?? '').trim(),
    lectureDateIso: String(row[12] ?? '').trim(),
    lectureAttendance: String(row[13] ?? '').trim(),
    lectureAbsenceReason: String(row[14] ?? '').trim(),
    activationDateIso: String(row[15] ?? '').trim(),
    activationConfirmed: String(row[16] ?? '').trim().toLowerCase() === 'yes',
    distributedSupervisorCode: String(row[17] ?? '').trim(),
    distributedByUserId: String(row[18] ?? '').trim(),
    distributedAtIso: String(row[19] ?? '').trim(),
  };
}

export const V2_AD_HEADERS = [
  'adId',
  'title',
  'facebookPage',
  'whatsappNumber',
  'girlName',
  'girlUserId',
  'active',
  'createdAt',
  'createdBy',
] as const;

export const V2_FUNNEL_EVENT_HEADERS = [
  'eventId',
  'candidateId',
  'girlUserId',
  'adId',
  'governorate',
  'eventType',
  'contacted',
  'outcome',
  'note',
  'actorUserId',
  'actorRole',
  'createdAtIso',
] as const;

/** Column indexes (0-based) of the 6 append-only V2 columns on مرشحين_التعيين. */
export const CANDIDATE_V2_COLS = {
  sourceGirl: 52,
  sourceAdId: 53,
  appointmentDate: 54,
  appointmentStatus: 55,
  papersStatus: 56,
  /**
   * Vehicle plan (2026-12-01): what the rider will work with —
   * 'موتوسيكل' | 'عجلة' | 'معهوش وعايز يأجر' | 'معهوش وعايز يقسّط'
   * (see vehiclePlan.ts). Append-only, at the end — never insert
   * mid-row. The header is applied by ensureCandidatesSheet()
   * (lib/recruitment/recruitmentService.ts), which writes the legacy
   * CANDIDATE_HEADERS + these V2 headers as the sheet's header row.
   */
  vehiclePlan: 57,
} as const;

export const CANDIDATE_V2_HEADERS = [
  'sourceGirl',
  'sourceAdId',
  'appointmentDate',
  'appointmentStatus',
  'papersStatus',
  'vehiclePlan',
] as const;

export type Ad = {
  adId: string;
  title: string;
  facebookPage: string;
  whatsappNumber: string;
  girlName: string;
  girlUserId: string;
  active: boolean;
  createdAt: string;
  createdBy: string;
};

export function adToRow(ad: Ad): unknown[] {
  return [
    ad.adId,
    ad.title,
    ad.facebookPage,
    ad.whatsappNumber,
    ad.girlName,
    ad.girlUserId,
    ad.active ? 'true' : 'false',
    ad.createdAt,
    ad.createdBy,
  ];
}

export function adFromRow(row: unknown[]): Ad | null {
  const adId = String(row[0] ?? '').trim();
  if (!adId) return null;
  return {
    adId,
    title: String(row[1] ?? '').trim(),
    facebookPage: String(row[2] ?? '').trim(),
    whatsappNumber: String(row[3] ?? '').trim(),
    girlName: String(row[4] ?? '').trim(),
    girlUserId: String(row[5] ?? '').trim(),
    active: String(row[6] ?? '').toLowerCase() !== 'false',
    createdAt: String(row[7] ?? '').trim(),
    createdBy: String(row[8] ?? '').trim(),
  };
}

export function funnelEventToRow(e: FunnelEvent): unknown[] {
  return [
    e.eventId,
    e.candidateId,
    e.girlUserId ?? '',
    e.adId ?? '',
    e.governorate ?? '',
    e.type,
    e.payload?.contacted == null ? '' : e.payload.contacted ? 'true' : 'false',
    e.payload?.outcome ?? '',
    e.note ?? '',
    e.actorUserId,
    e.actorRole,
    e.createdAtIso,
  ];
}

export function funnelEventFromRow(row: unknown[]): FunnelEvent | null {
  const eventId = String(row[0] ?? '').trim();
  const candidateId = String(row[1] ?? '').trim();
  if (!eventId || !candidateId) return null;
  const contactedRaw = String(row[6] ?? '').trim().toLowerCase();
  return {
    eventId,
    candidateId,
    girlUserId: String(row[2] ?? '').trim() || undefined,
    adId: String(row[3] ?? '').trim() || undefined,
    governorate: String(row[4] ?? '').trim() || undefined,
    type: String(row[5] ?? '').trim() as FunnelEvent['type'],
    payload:
      contactedRaw === '' && !String(row[7] ?? '').trim()
        ? undefined
        : { contacted: contactedRaw === 'true', outcome: String(row[7] ?? '').trim() },
    note: String(row[8] ?? '').trim() || undefined,
    actorUserId: String(row[9] ?? '').trim(),
    actorRole: String(row[10] ?? '').trim(),
    createdAtIso: String(row[11] ?? '').trim(),
  };
}

/** A candidate row as stored (52 legacy cols + the 6 V2 cols). */
export function candidateRow58(candidate: Candidate, v2: {
  sourceGirl?: string;
  sourceAdId?: string;
  appointmentDate?: string;
  appointmentStatus?: string;
  papersStatus?: string;
  vehiclePlan?: string;
}): string[] {
  return [
    ...candidateToRow(candidate),
    v2.sourceGirl ?? '',
    v2.sourceAdId ?? '',
    v2.appointmentDate ?? '',
    v2.appointmentStatus ?? '',
    v2.papersStatus ?? '',
    v2.vehiclePlan ?? '',
  ];
}

export type RecruitmentV2Store = {
  listAds(filter?: { girlUserId?: string }): Promise<Ad[]>;
  appendAd(ad: Ad): Promise<void>;
  listFunnelEvents(candidateId?: string): Promise<FunnelEvent[]>;
  appendFunnelEvent(event: FunnelEvent): Promise<void>;
  listDocs(candidateId: string): Promise<CandidateDoc[]>;
  /** All docs in the tab (Phase 4 funnel: papers-complete per candidate). */
  listAllDocs(): Promise<CandidateDoc[]>;
  appendDoc(doc: CandidateDoc): Promise<void>;
  listCandidates(): Promise<Candidate[]>;
  /** Raw 58-column candidate rows (header skipped) — includes the 6 V2 cols the legacy parser does not read. */
  listCandidateRows(): Promise<string[][]>;
  /** Append a full 58-column candidate row (intake). */
  appendCandidateRow(row58: string[]): Promise<void>;
  /** Patch cells of one candidate row by 0-based column index. */
  updateCandidateCells(candidateId: string, cells: Record<number, string>): Promise<void>;
  /** Append one notification row to إشعارات_التعيين (targetRole recruitment_manager). */
  appendNotificationRow(row: unknown[]): Promise<void>;
  hasNotification(notificationId: string): Promise<boolean>;
  listManagers(): Promise<ManagerProfile[]>;
  listReactivations(): Promise<ReactivationRecord[]>;
  appendReactivation(record: ReactivationRecord): Promise<void>;
  /** Patch cells of one reactivation row by 0-based column index. */
  updateReactivationCells(reactivationId: string, cells: Record<number, string>): Promise<void>;
  /**
   * Create the المناديب row for a distributed rider, or update the
   * existing one (never duplicate). The update path overwrites only the
   * supervisor columns + status; the create path appends the full
   * 10-column row built by riders.ts. Returns whether it was created
   * and the 1-based sheet row. Fail-closed on unreadable tab/headers.
   */
  upsertRiderRow(row: string[]): Promise<{ created: boolean; sheetRow: number }>;
};

/** In-memory store for tests. */
export class InMemoryRecruitmentV2Store implements RecruitmentV2Store {
  ads: Ad[] = [];
  events: FunnelEvent[] = [];
  docs: CandidateDoc[] = [];
  candidateRows: string[][] = [];
  notifications: unknown[][] = [];
  managers: ManagerProfile[] = [];
  reactivations: ReactivationRecord[] = [];
  /** المناديب data rows (header excluded) — distribution upserts. */
  riderRows: string[][] = [];

  async listAds(filter?: { girlUserId?: string }): Promise<Ad[]> {
    return this.ads.filter((a) => !filter?.girlUserId || a.girlUserId === filter.girlUserId);
  }
  async appendAd(ad: Ad): Promise<void> {
    this.ads.push(ad);
  }
  async listFunnelEvents(candidateId?: string): Promise<FunnelEvent[]> {
    return this.events.filter((e) => !candidateId || e.candidateId === candidateId);
  }
  async appendFunnelEvent(event: FunnelEvent): Promise<void> {
    if (!this.events.some((e) => e.eventId === event.eventId)) this.events.push(event);
  }
  async listDocs(candidateId: string): Promise<CandidateDoc[]> {
    return this.docs.filter((d) => d.candidateId === candidateId);
  }
  async listAllDocs(): Promise<CandidateDoc[]> {
    return this.docs.map((d) => ({ ...d }));
  }
  async appendDoc(doc: CandidateDoc): Promise<void> {
    this.docs.push(doc);
  }
  async appendNotificationRow(row: unknown[]): Promise<void> {
    this.notifications.push([...row]);
  }
  async hasNotification(notificationId: string): Promise<boolean> {
    return this.notifications.some((row) => String(row[0] ?? '') === notificationId);
  }
  async listCandidates(): Promise<Candidate[]> {
    return this.candidateRows
      .map((r, i) => rowToCandidate(r, i + 2))
      .filter((c): c is Candidate => c !== null);
  }
  async listCandidateRows(): Promise<string[][]> {
    return this.candidateRows.map((r) => [...r]);
  }
  async appendCandidateRow(row58: string[]): Promise<void> {
    this.candidateRows.push([...row58]);
  }
  async updateCandidateCells(candidateId: string, cells: Record<number, string>): Promise<void> {
    const idx = this.candidateRows.findIndex((r) => String(r[0] ?? '').trim() === candidateId);
    if (idx < 0) throw new RecruitmentV2Error(`المرشح ${candidateId} غير موجود`);
    const row = [...this.candidateRows[idx]];
    for (const [col, value] of Object.entries(cells)) row[Number(col)] = value;
    this.candidateRows[idx] = row;
  }
  async listManagers(): Promise<ManagerProfile[]> {
    return [...this.managers];
  }
  async listReactivations(): Promise<ReactivationRecord[]> {
    return this.reactivations.map((r) => ({ ...r }));
  }
  async appendReactivation(record: ReactivationRecord): Promise<void> {
    if (!this.reactivations.some((r) => r.reactivationId === record.reactivationId)) {
      this.reactivations.push({ ...record });
    }
  }
  async updateReactivationCells(reactivationId: string, cells: Record<number, string>): Promise<void> {
    const rec = this.reactivations.find((r) => r.reactivationId === reactivationId);
    if (!rec) throw new RecruitmentV2Error(`إعادة التفعيل ${reactivationId} غير موجودة`);
    const row = reactivationToRow(rec).map((c) => String(c ?? ''));
    for (const [col, value] of Object.entries(cells)) row[Number(col)] = value;
    const updated = reactivationFromRow(row);
    if (!updated) throw new RecruitmentV2Error('تعذر تحديث سجل إعادة التفعيل');
    Object.assign(rec, updated);
  }
  async upsertRiderRow(row: string[]): Promise<{ created: boolean; sheetRow: number }> {
    const idx = findRiderRowIndex(this.riderRows, String(row[0] ?? ''));
    if (idx >= 0) {
      // Exists → update supervisor + status only; never duplicate, and
      // never clobber name/phone/region/join-date/contract columns.
      const existing = [...this.riderRows[idx]];
      while (existing.length < 10) existing.push('');
      existing[RIDER_UPDATE_COLS.supervisorCode] = row[RIDER_UPDATE_COLS.supervisorCode];
      existing[RIDER_UPDATE_COLS.supervisorName] = row[RIDER_UPDATE_COLS.supervisorName];
      existing[RIDER_UPDATE_COLS.status] = row[RIDER_UPDATE_COLS.status];
      this.riderRows[idx] = existing;
      return { created: false, sheetRow: idx + 2 };
    }
    this.riderRows.push([...row]);
    return { created: true, sheetRow: this.riderRows.length + 1 };
  }
}

/** Sheets-backed store. Writes ONLY to the configured (production) spreadsheet. */
export class SheetsRecruitmentV2Store implements RecruitmentV2Store {
  constructor(private readonly spreadsheetId: string = getRecruitmentV2SpreadsheetId()) {
    if (!spreadsheetId) {
      throw new RecruitmentV2Error('Recruitment V2 spreadsheet id is required');
    }
  }

  private async readValues(range: string): Promise<unknown[][]> {
    const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
    const sheets = await getSheetsClientFor('main');
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range,
    });
    return (res.data.values ?? []) as unknown[][];
  }

  private async appendValues(range: string, values: unknown[][]): Promise<void> {
    const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
    const sheets = await getSheetsClientFor('main');
    await sheets.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range,
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values },
    });
  }

  private async readTab<T>(tab: string, fromRow: (row: unknown[]) => T | null): Promise<T[]> {
    const rows = await this.readValues(`${tab}!A:ZZ`);
    if (!rows.length) return [];
    const out: T[] = [];
    for (let i = 1; i < rows.length; i++) {
      const parsed = fromRow(rows[i] || []);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  async listAds(filter?: { girlUserId?: string }): Promise<Ad[]> {
    const all = await this.readTab(V2_TAB_ADS, adFromRow);
    return all.filter((a) => !filter?.girlUserId || a.girlUserId === filter.girlUserId);
  }
  async appendAd(ad: Ad): Promise<void> {
    await this.appendValues(`${V2_TAB_ADS}!A:ZZ`, [adToRow(ad)]);
  }
  async listFunnelEvents(candidateId?: string): Promise<FunnelEvent[]> {
    const all = await this.readTab(V2_TAB_FUNNEL_EVENTS, funnelEventFromRow);
    return all.filter((e) => !candidateId || e.candidateId === candidateId);
  }
  async appendFunnelEvent(event: FunnelEvent): Promise<void> {
    await this.appendValues(`${V2_TAB_FUNNEL_EVENTS}!A:ZZ`, [funnelEventToRow(event)]);
  }
  async listDocs(candidateId: string): Promise<CandidateDoc[]> {
    const all = await this.readTab(V2_TAB_DOCS, docFromRow);
    return all.filter((d) => d.candidateId === candidateId);
  }
  async listAllDocs(): Promise<CandidateDoc[]> {
    return this.readTab(V2_TAB_DOCS, docFromRow);
  }
  async appendDoc(doc: CandidateDoc): Promise<void> {
    await this.appendValues(`${V2_TAB_DOCS}!A:ZZ`, [docToRow(doc)]);
  }
  async appendNotificationRow(row: unknown[]): Promise<void> {
    await this.appendValues(`${SHEET_NOTIFICATIONS}!A:ZZ`, [row]);
  }
  async hasNotification(notificationId: string): Promise<boolean> {
    const rows = await this.readValues(`${SHEET_NOTIFICATIONS}!A:A`);
    return rows.some((row) => String(row[0] ?? '').trim() === notificationId);
  }
  async listReactivations(): Promise<ReactivationRecord[]> {
    return this.readTab(V2_TAB_REACTIVATIONS, reactivationFromRow);
  }
  async appendReactivation(record: ReactivationRecord): Promise<void> {
    await this.appendValues(`${V2_TAB_REACTIVATIONS}!A:ZZ`, [reactivationToRow(record)]);
  }
  async updateReactivationCells(reactivationId: string, cells: Record<number, string>): Promise<void> {
    const rows = await this.readValues(`${V2_TAB_REACTIVATIONS}!A:ZZ`);
    let sheetRow = -1;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i]?.[0] ?? '').trim() === reactivationId) {
        sheetRow = i + 1;
        break;
      }
    }
    if (sheetRow < 0) {
      throw new RecruitmentV2Error(`إعادة التفعيل ${reactivationId} غير موجودة`);
    }
    const row = [...(rows[sheetRow - 1] || [])];
    while (row.length < V2_REACTIVATION_HEADERS.length) row.push('');
    for (const [col, value] of Object.entries(cells)) row[Number(col)] = value;
    const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
    const sheets = await getSheetsClientFor('main');
    await sheets.spreadsheets.values.update({
      spreadsheetId: this.spreadsheetId,
      range: `${V2_TAB_REACTIVATIONS}!A${sheetRow}:T${sheetRow}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [row] },
    });
  }
  async upsertRiderRow(row: string[]): Promise<{ created: boolean; sheetRow: number }> {
    const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
    let values: unknown[][];
    try {
      const sheets = await getSheetsClientFor('main');
      const res = await sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: `${RIDERS_TAB_TITLE}!A:J`,
      });
      values = (res.data.values ?? []) as unknown[][];
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new RecruitmentV2Error(
        `تعذر قراءة ورقة المناديب — ${msg}. لم يُكتب صف المناديب.`
      );
    }
    if (!values.length) {
      throw new RecruitmentV2Error(
        'ورقة المناديب غير موجودة في شيت الإنتاج — لم يُكتب صف المناديب.'
      );
    }
    // Fail closed when the tab is not the real riders sheet.
    assertRidersHeader(values[0] || []);
    const dataRows = values.slice(1);
    const idx = findRiderRowIndex(dataRows, String(row[0] ?? ''));
    const sheets = await getSheetsClientFor('main');
    if (idx >= 0) {
      // Exists → update supervisor + status only (never duplicate, never
      // clobber the other columns).
      const sheetRow = idx + 2;
      try {
        await sheets.spreadsheets.values.update({
          spreadsheetId: this.spreadsheetId,
          range: `${RIDERS_TAB_TITLE}!D${sheetRow}:E${sheetRow}`,
          valueInputOption: 'USER_ENTERED',
          requestBody: {
            values: [[row[RIDER_UPDATE_COLS.supervisorCode], row[RIDER_UPDATE_COLS.supervisorName]]],
          },
        });
        await sheets.spreadsheets.values.update({
          spreadsheetId: this.spreadsheetId,
          range: `${RIDERS_TAB_TITLE}!H${sheetRow}:H${sheetRow}`,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [[row[RIDER_UPDATE_COLS.status]]] },
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new RecruitmentV2Error(
          `تعذر تحديث صف المناديب للكود ${String(row[0] ?? '')} — ${msg}.`
        );
      }
      await (await import('@/lib/cacheInvalidation')).invalidateRiderWorkflowCaches({
        oldSupervisorCode: String(dataRows[idx]?.[3] ?? ''), newSupervisorCode: row[3]
      });
      return { created: false, sheetRow };
    }
    try {
      await this.appendValues(`${RIDERS_TAB_TITLE}!A:J`, [row]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new RecruitmentV2Error(
        `تعذر إضافة صف المناديب للكود ${String(row[0] ?? '')} — ${msg}.`
      );
    }
    await (await import('@/lib/cacheInvalidation')).invalidateRiderWorkflowCaches({newSupervisorCode: row[3]});
    return { created: true, sheetRow: values.length + 1 };
  }
  async listCandidates(): Promise<Candidate[]> {
    const rows = await this.readValues(`${SHEET_CANDIDATES}!A:BE`);
    const out: Candidate[] = [];
    for (let i = 1; i < rows.length; i++) {
      const parsed = rowToCandidate(rows[i] || [], i + 1);
      if (parsed) out.push(parsed);
    }
    return out;
  }
  async listCandidateRows(): Promise<string[][]> {
    const rows = await this.readValues(`${SHEET_CANDIDATES}!A:BF`);
    return rows.slice(1).map((r) => (r as unknown[]).map((c) => String(c ?? '')));
  }
  async appendCandidateRow(row58: string[]): Promise<void> {
    await this.appendValues(`${SHEET_CANDIDATES}!A:BF`, [row58]);
  }
  async updateCandidateCells(candidateId: string, cells: Record<number, string>): Promise<void> {
    const rows = await this.readValues(`${SHEET_CANDIDATES}!A:BF`);
    let sheetRow = -1;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i]?.[0] ?? '').trim() === candidateId) {
        sheetRow = i + 1;
        break;
      }
    }
    if (sheetRow < 0) {
      throw new RecruitmentV2Error(`المرشح ${candidateId} غير موجود`);
    }
    const { candidateCellRanges } = await import('./candidateCellRanges');
    const data = candidateCellRanges(SHEET_CANDIDATES, sheetRow, cells);
    if (!data.length) return;
    const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
    const sheets = await getSheetsClientFor('main');
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      requestBody: { valueInputOption: 'USER_ENTERED', data },
    });
  }
  async listManagers(): Promise<ManagerProfile[]> {
    const { getSheetData } = await import('@/lib/googleSheets');
    const { ADMIN_SHEET_TAB_CANDIDATES, parseAdminsSheetDataMatrix } = await import(
      '@/lib/adminsSheetParser'
    );
    const { isRecruitmentManagerPermissions } = await import('./roles');
    for (const sheetName of ADMIN_SHEET_TAB_CANDIDATES) {
      const data = await getSheetData(sheetName, false, `${sheetName}!A:ZZ`);
      if (!data.length) continue;
      const { admins } = parseAdminsSheetDataMatrix(data);
      return admins
        .filter((a) => isRecruitmentManagerPermissions(a.permissions))
        .map((a) => ({ userId: a.code, governorate: String(a.dataZone ?? '').trim() }));
    }
    // Admins sheet unreadable → no managers known; notifications broadcast
    // (the funnel engine's designed fallback) instead of failing the intake.
    return [];
  }
}

export function getRecruitmentV2Store(): RecruitmentV2Store {
  return new SheetsRecruitmentV2Store();
}

/** Find the governorate manager for an intake (or null → broadcast). */
export function managerForIntake(
  managers: readonly ManagerProfile[],
  governorate: string
): ManagerProfile | null {
  return findManagerForGovernorate(managers, governorate);
}
