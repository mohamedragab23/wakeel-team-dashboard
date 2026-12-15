/**
 * خدمة CRUD وإحصائيات مرشحي التعيين (Google Sheets)
 */
import {
  appendToSheet,
  getSheetData,
  getSheetDataOrThrow,
  updateSheetRow,
  deleteSheetRow,
  ensureSheetExists,
  ensureHeaderRow,
} from '@/lib/googleSheets';
import type {
  Candidate,
  CandidateFilters,
  CandidateInput,
  OutreachLead,
  OutreachLeadInput,
  RecruitmentStats,
} from './types';
import { isRecruitmentV2Enabled } from '@/lib/srs014Flags';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import {
  CANDIDATE_HEADERS,
  OFFICE_MANAGER_ASSIGNMENT_OPTION,
  SHEET_ACTIVITY_LOG,
  SHEET_CANDIDATES,
  SHEET_NOTIFICATIONS,
  SHEET_OUTREACH_LEADS,
  OUTREACH_LEAD_HEADERS,
  defaultCandidateFields,
} from './types';
import {
  candidateToRow,
  isCandidateHeaderRow,
  rowToCandidate,
} from './recruitmentSheetParser';
import { logCandidateChanges } from './recruitmentActivityLog';
import { notifyNewCandidate } from './recruitmentNotifications';
import { normalizeIdentityPhone, normalizeNationalId, phonesMatchForDuplicate } from './phaseB';
import { CANDIDATE_V2_HEADERS } from '@/lib/recruitmentV2/store';
import { nameMatchesQuery, phoneMatchesQuery } from '@/lib/recruitmentV2/searchNormalize';

function randomCandidateId(): string {
  return `c_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

function randomOutreachId(): string {
  return `o_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

function rowToOutreachLead(row: unknown[], sheetRow1Based: number): OutreachLead | null {
  const id = String(row[0] ?? '').trim();
  if (!id) return null;
  return {
    id,
    sheetRow: sheetRow1Based,
    fullName: String(row[1] ?? '').trim(),
    phone: String(row[2] ?? '').trim(),
    vehicleType: String(row[3] ?? '').trim() === 'عجلة' ? 'عجلة' : 'موتوسيكل',
    workedBefore: String(row[4] ?? '').trim() === 'نعم' ? 'نعم' : 'لا',
    governorate: String(row[5] ?? '').trim(),
    zone: String(row[6] ?? '').trim(),
    jobAd: String(row[7] ?? '').trim(),
    hiringDecision:
      String(row[8] ?? '').trim() === 'هيشتغل' || String(row[8] ?? '').trim() === 'لن يشتغل'
        ? (String(row[8] ?? '').trim() as OutreachLead['hiringDecision'])
        : 'قيد المراجعة',
    notHiredReason: String(row[9] ?? '').trim(),
    lecturePlannedDate: String(row[10] ?? '').trim(),
    notes: String(row[11] ?? '').trim(),
    assignedSupervisorCode: String(row[12] ?? '').trim(),
    createdBy: String(row[13] ?? '').trim(),
    createdAt: String(row[14] ?? '').trim(),
    convertedToCandidateId: String(row[15] ?? '').trim(),
    convertedAt: String(row[16] ?? '').trim(),
  };
}

function outreachLeadToRow(lead: OutreachLead): string[] {
  return [
    lead.id,
    lead.fullName,
    lead.phone,
    lead.vehicleType,
    lead.workedBefore,
    lead.governorate,
    lead.zone,
    lead.jobAd,
    lead.hiringDecision,
    lead.notHiredReason,
    lead.lecturePlannedDate,
    lead.notes,
    lead.assignedSupervisorCode,
    lead.createdBy,
    lead.createdAt,
    lead.convertedToCandidateId,
    lead.convertedAt,
  ];
}

function parseDate(s: string): Date | null {
  if (!s?.trim()) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function computeAssignmentState(
  next: Candidate,
  prev?: Candidate
): Pick<Candidate, 'assignmentStatus' | 'finalAssignedSupervisorCode' | 'assignedAt'> {
  const today = new Date().toISOString().slice(0, 10);
  const result = {
    assignmentStatus: next.assignmentStatus || 'غير محدد',
    finalAssignedSupervisorCode: next.finalAssignedSupervisorCode || '',
    assignedAt: next.assignedAt || '',
  } as Pick<Candidate, 'assignmentStatus' | 'finalAssignedSupervisorCode' | 'assignedAt'>;

  const chosen = String(next.assignedSupervisorCode || '').trim();
  const activationDone =
    next.activationConfirmed === 'مؤكد' || next.activationStatus === 'مفعل - تم القبول';
  const fullyDone = activationDone && next.equipmentStatus === 'تم الاستلام';

  if (chosen === OFFICE_MANAGER_ASSIGNMENT_OPTION) {
    if (result.finalAssignedSupervisorCode) {
      result.assignmentStatus = 'تم التعيين';
      if (!result.assignedAt) result.assignedAt = today;
    } else if (activationDone) {
      result.assignmentStatus = 'مؤجل لمدير المكتب';
    } else {
      result.assignmentStatus = 'غير محدد';
    }
    return result;
  }

  if (chosen) {
    // Phase B (V2 ON): never auto-promote preferred supervisor → Ops assignment.
    // Only explicit Admin `finalAssignedSupervisorCode` completes assignment.
    if (isRecruitmentV2Enabled()) {
      if (result.finalAssignedSupervisorCode) {
        result.assignmentStatus = 'تم التعيين';
        if (!result.assignedAt) result.assignedAt = today;
      } else if (activationDone) {
        result.assignmentStatus = 'جاهز للتعيين';
      } else {
        result.assignmentStatus = 'غير محدد';
      }
      return result;
    }
    if (fullyDone) {
      result.finalAssignedSupervisorCode = chosen;
      result.assignmentStatus = 'تم التعيين';
      if (!result.assignedAt) result.assignedAt = today;
    } else if (activationDone) {
      result.assignmentStatus = 'جاهز للتعيين';
    } else {
      result.assignmentStatus = 'غير محدد';
    }
    return result;
  }

  if (result.finalAssignedSupervisorCode) {
    result.assignmentStatus = 'تم التعيين';
    if (!result.assignedAt) result.assignedAt = today;
  } else {
    result.assignmentStatus = 'غير محدد';
    result.assignedAt = '';
  }
  return result;
}

function inDateRange(value: string, from?: string, to?: string): boolean {
  const d = parseDate(value);
  if (!d) return !from && !to;
  if (from) {
    const f = parseDate(from);
    if (f && d < f) return false;
  }
  if (to) {
    const t = parseDate(to);
    if (t) {
      const end = new Date(t);
      end.setHours(23, 59, 59, 999);
      if (d > end) return false;
    }
  }
  return true;
}

/** Wide enough for Phase B headers (52+) — default A:Z truncates after zone (col 26). */
const CANDIDATES_SHEET_RANGE = `${SHEET_CANDIDATES}!A:BZ`;

/** تحميل كل المرشحين من الشيت */
export async function loadAllCandidates(useCache = true): Promise<Candidate[]> {
  let data: unknown[][] = [];
  try {
    data = await getSheetData(SHEET_CANDIDATES, useCache, CANDIDATES_SHEET_RANGE);
  } catch {
    return [];
  }

  const list: Candidate[] = [];
  let start = 0;
  if (data.length > 0 && isCandidateHeaderRow(data[0])) start = 1;

  for (let i = start; i < data.length; i++) {
    const c = rowToCandidate(data[i], i + 1);
    if (c) list.push(c);
  }
  return list;
}

/** فلترة وبحث */
export function filterCandidates(candidates: Candidate[], filters: CandidateFilters): Candidate[] {
  let out = [...candidates];
  const q = filters.q?.trim();
  if (q) {
    // Walkthrough 2026-12-01: the old raw `.includes(q)` never matched a
    // phone typed with its leading zero (stored without it — Sheets strips
    // it) and was not Arabic-insensitive for names. Shared helpers from
    // lib/recruitmentV2/searchNormalize.ts fix both.
    out = out.filter(
      (c) =>
        nameMatchesQuery(c.fullName, q) ||
        phoneMatchesQuery(c.phone, q) ||
        nameMatchesQuery(c.jobAd, q)
    );
  }
  if (filters.contactStatus) {
    out = out.filter((c) => c.contactStatus === filters.contactStatus);
  }
  if (filters.lectureAttendance) {
    out = out.filter((c) => c.lectureAttendance === filters.lectureAttendance);
  }
  if (filters.activationStatus) {
    out = out.filter((c) => c.activationStatus === filters.activationStatus);
  }
  if (filters.equipmentStatus) {
    out = out.filter((c) => c.equipmentStatus === filters.equipmentStatus);
  }
  if (filters.assignmentStatus) {
    out = out.filter((c) => c.assignmentStatus === filters.assignmentStatus);
  }
  if (filters.finalAssignedSupervisorCode) {
    out = out.filter((c) => c.finalAssignedSupervisorCode === filters.finalAssignedSupervisorCode);
  }
  if (filters.zone) {
    out = out.filter((c) => c.zone === filters.zone);
  }
  if (filters.governorate) {
    out = out.filter((c) => c.governorate === filters.governorate);
  }
  if (filters.hiringDecision) {
    out = out.filter((c) => c.hiringDecision === filters.hiringDecision);
  }
  if (filters.pipelineStatus) {
    out = out.filter((c) => c.pipelineStatus === filters.pipelineStatus);
  }
  if (filters.appliedDateFrom || filters.appliedDateTo) {
    out = out.filter((c) =>
      inDateRange(c.appliedDate, filters.appliedDateFrom, filters.appliedDateTo)
    );
  }
  if (filters.dateFrom || filters.dateTo) {
    out = out.filter(
      (c) =>
        inDateRange(c.contactDate, filters.dateFrom, filters.dateTo) ||
        inDateRange(c.updatedAt, filters.dateFrom, filters.dateTo)
    );
  }
  return out;
}

export async function listCandidates(
  filters: CandidateFilters = {},
  options?: { limit?: number; offset?: number }
): Promise<Candidate[]> {
  const all = await loadAllCandidates();
  const filtered = filterCandidates(all, filters);
  const offset = Math.max(0, options?.offset ?? 0);
  const limit = options?.limit;
  if (limit != null && limit > 0) {
    return filtered.slice(offset, offset + limit);
  }
  return filtered;
}

export async function getCandidateById(id: string): Promise<Candidate | null> {
  const all = await loadAllCandidates(false);
  return all.find((c) => c.id === id) ?? null;
}

/**
 * Additive duplicate guard — never merges. Checks active pipeline for phone/NID;
 * rider code uniqueness across all candidates that already have a code.
 */
export async function findIdentityDuplicate(opts: {
  phone?: string;
  nationalId?: string;
  riderCode?: string;
  excludeId?: string;
}): Promise<string | null> {
  const phoneDigits = opts.phone ? normalizeIdentityPhone(opts.phone) : '';
  const nid = opts.nationalId ? normalizeNationalId(opts.nationalId) : '';
  const riderRaw = String(opts.riderCode ?? '').trim();
  const rider = riderRaw ? normalizeRiderCodeForPerformance(riderRaw) : '';
  if (!phoneDigits && !nid && !rider) return null;

  const all = await loadAllCandidates(false);
  for (const c of all) {
    if (opts.excludeId && c.id === opts.excludeId) continue;
    const active = c.pipelineStatus === 'active' && !c.isLegacy;

    if (phoneDigits.length >= 8 && active && phonesMatchForDuplicate(opts.phone || '', c.phone)) {
      return 'يوجد مرشح نشط مسجّل مسبقاً بنفس رقم الهاتف الأساسي';
    }
    if (
      nid.length >= 10 &&
      active &&
      normalizeNationalId(c.nationalId) === nid
    ) {
      return 'يوجد مرشح نشط مسجّل مسبقاً بنفس الرقم القومي';
    }
    if (rider && c.riderCode && normalizeRiderCodeForPerformance(c.riderCode) === rider) {
      return 'كود المندوب مستخدم بالفعل لمرشح آخر';
    }
  }
  return null;
}

/**
 * Ensure the candidates tab + its header row. The header is the 52
 * legacy CANDIDATE_HEADERS plus the append-only V2 headers
 * (sourceGirl … vehiclePlan, cols 53–58) — ensureHeaderRow rewrites
 * row 1 when it does not match, so the first ensure run after a V2
 * column is added appends its header to the production sheet (no
 * hand-editing of the sheet). Runs on legacy candidate writes and via
 * `npm run ensure-recruitment-sheets`; the V2 intake append itself
 * does not call this.
 */
export async function ensureCandidatesSheet(): Promise<void> {
  const headers = [...CANDIDATE_HEADERS, ...CANDIDATE_V2_HEADERS];
  await ensureSheetExists(SHEET_CANDIDATES, headers);
  await ensureHeaderRow(SHEET_CANDIDATES, headers);
}

export async function ensureOutreachLeadsSheet(): Promise<void> {
  await ensureSheetExists(SHEET_OUTREACH_LEADS, [...OUTREACH_LEAD_HEADERS]);
}

export async function listOutreachLeads(): Promise<OutreachLead[]> {
  await ensureOutreachLeadsSheet();
  const rows = await getSheetData(SHEET_OUTREACH_LEADS, false);
  const start = rows.length > 0 && String(rows[0][0] ?? '').trim().toLowerCase() === 'id' ? 1 : 0;
  const out: OutreachLead[] = [];
  for (let i = start; i < rows.length; i++) {
    const lead = rowToOutreachLead(rows[i], i + 1);
    if (lead) out.push(lead);
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createOutreachLead(
  input: OutreachLeadInput,
  actor: { code: string; name: string }
): Promise<OutreachLead> {
  await ensureOutreachLeadsSheet();
  const lead: OutreachLead = {
    id: randomOutreachId(),
    fullName: input.fullName.trim(),
    phone: input.phone.trim(),
    vehicleType: input.vehicleType,
    workedBefore: input.workedBefore,
    governorate: String(input.governorate ?? '').trim(),
    zone: String(input.zone ?? '').trim(),
    jobAd: String(input.jobAd ?? 'عرض توظيف').trim(),
    hiringDecision: input.hiringDecision ?? 'قيد المراجعة',
    notHiredReason: String(input.notHiredReason ?? '').trim(),
    lecturePlannedDate: String(input.lecturePlannedDate ?? '').trim(),
    notes: String(input.notes ?? '').trim(),
    assignedSupervisorCode: input.assignedSupervisorCode.trim(),
    createdBy: actor.code,
    createdAt: new Date().toISOString().slice(0, 10),
    convertedToCandidateId: '',
    convertedAt: '',
  };
  await appendToSheet(SHEET_OUTREACH_LEADS, [outreachLeadToRow(lead)], false);
  return lead;
}

export async function updateOutreachLead(
  id: string,
  patch: Partial<OutreachLead>
): Promise<OutreachLead | null> {
  const leads = await listOutreachLeads();
  const current = leads.find((x) => x.id === id);
  if (!current?.sheetRow) return null;
  const updated: OutreachLead = {
    ...current,
    ...patch,
    id: current.id,
    sheetRow: current.sheetRow,
    createdBy: current.createdBy,
    createdAt: current.createdAt,
  };
  await updateSheetRow(SHEET_OUTREACH_LEADS, current.sheetRow, outreachLeadToRow(updated));
  return updated;
}

export async function convertOutreachLeadToCandidate(
  id: string,
  actor: { code: string; name: string }
): Promise<Candidate | null> {
  const leads = await listOutreachLeads();
  const lead = leads.find((x) => x.id === id);
  if (!lead) return null;
  const candidate = await createCandidate(
    {
      fullName: lead.fullName,
      phone: lead.phone,
      jobAd: lead.jobAd || 'عرض توظيف',
      vehicleType: lead.vehicleType,
      workedBefore: lead.workedBefore,
      governorate: lead.governorate,
      zone: lead.zone,
      hiringDecision: lead.hiringDecision,
      notHiredReason: lead.notHiredReason,
      lecturePlannedDate: lead.lecturePlannedDate,
      notes: lead.notes,
      assignedSupervisorCode: lead.assignedSupervisorCode,
      dataSource: 'outreach',
    },
    actor.code,
    actor.name
  );
  if (lead.sheetRow) {
    await updateSheetRow(
      SHEET_OUTREACH_LEADS,
      lead.sheetRow,
      outreachLeadToRow({
        ...lead,
        convertedToCandidateId: candidate.id,
        convertedAt: new Date().toISOString().slice(0, 10),
      })
    );
  }
  return candidate;
}

/** إنشاء مرشح */
export async function createCandidate(
  input: CandidateInput,
  createdBy: string,
  createdByName: string,
  options?: { skipNotification?: boolean; isLegacy?: boolean }
): Promise<Candidate> {
  await ensureCandidatesSheet();
  const dup = await findIdentityDuplicate({
    phone: input.phone,
    nationalId: input.nationalId,
  });
  if (dup) throw new Error(dup);

  const id = randomCandidateId();
  const fields = defaultCandidateFields(
    { ...input, isLegacy: options?.isLegacy ?? input.isLegacy },
    createdBy
  );
  if (options?.isLegacy) {
    fields.pipelineStatus = 'archived';
    fields.previousEndDate = fields.previousEndDate || new Date().toISOString().slice(0, 10);
  }
  const candidate: Candidate = { id, ...fields };

  await appendToSheet(SHEET_CANDIDATES, [candidateToRow(candidate)], false);

  if (isRecruitmentV2Enabled()) {
    try {
      const { appendAuditLog } = await import('@/lib/auditLog');
      void appendAuditLog({
        domain: 'recruitment',
        action: 'candidate_created',
        entityType: 'candidate',
        entityCode: id,
        actorCode: createdBy,
        actorName: createdByName,
        after: {
          fullName: candidate.fullName,
          phone: candidate.phone,
          zone: candidate.zone,
          vehicleType: candidate.vehicleType,
          workedBefore: candidate.workedBefore,
        },
      });
    } catch (e) {
      console.warn('[recruitment] create audit failed', e);
    }
  }

  if (!options?.skipNotification) {
    try {
      await notifyNewCandidate(candidate.fullName, candidate.jobAd);
    } catch (e) {
      console.warn('[recruitment] notify failed', e);
    }
  }

  return candidate;
}

/** تحديث مرشح */
export async function updateCandidate(
  id: string,
  patch: Partial<Candidate>,
  actor: { code: string; name: string },
  options?: { logActivity?: boolean }
): Promise<Candidate | null> {
  const existing = await getCandidateById(id);
  if (!existing?.sheetRow) return null;

  const updated: Candidate = {
    ...existing,
    ...patch,
    id: existing.id,
    sheetRow: existing.sheetRow,
    updatedAt: new Date().toISOString().slice(0, 10),
    createdAt: existing.createdAt,
    createdBy: existing.createdBy,
  };

  const phoneChanged =
    patch.phone !== undefined && String(patch.phone).trim() !== String(existing.phone || '').trim();
  const nidChanged =
    patch.nationalId !== undefined &&
    String(patch.nationalId).trim() !== String(existing.nationalId || '').trim();
  const riderChanged =
    patch.riderCode !== undefined &&
    String(patch.riderCode).trim() !== String(existing.riderCode || '').trim();
  if (phoneChanged || nidChanged || riderChanged) {
    const dup = await findIdentityDuplicate({
      phone: phoneChanged ? updated.phone : undefined,
      nationalId: nidChanged ? updated.nationalId : undefined,
      riderCode: riderChanged ? updated.riderCode : undefined,
      excludeId: existing.id,
    });
    if (dup) throw new Error(dup);
  }

  const assignmentPatch = computeAssignmentState(updated, existing);
  updated.assignmentStatus = assignmentPatch.assignmentStatus;
  updated.finalAssignedSupervisorCode = assignmentPatch.finalAssignedSupervisorCode;
  updated.assignedAt = assignmentPatch.assignedAt;

  // أرشفة تلقائية عند الرفض
  if (updated.activationStatus === 'مرفوض' && updated.pipelineStatus === 'active') {
    updated.pipelineStatus = 'archived';
    updated.previousEndDate = updated.previousEndDate || new Date().toISOString().slice(0, 10);
  }

  await updateSheetRow(SHEET_CANDIDATES, existing.sheetRow, candidateToRow(updated));

  if (options?.logActivity !== false) {
    try {
      await logCandidateChanges(existing, updated, actor.code, actor.name);
    } catch (e) {
      console.warn('[recruitment] activity log failed', e);
    }
  }

  if (isRecruitmentV2Enabled()) {
    try {
      const { appendAuditLog } = await import('@/lib/auditLog');
      if (
        existing.finalAssignedSupervisorCode.trim() !==
        updated.finalAssignedSupervisorCode.trim()
      ) {
        void appendAuditLog({
          domain: 'recruitment',
          action: existing.finalAssignedSupervisorCode
            ? 'ops_supervisor_reassigned'
            : 'ops_supervisor_assigned',
          entityType: 'candidate',
          entityCode: id,
          actorCode: actor.code,
          actorName: actor.name,
          before: { finalAssignedSupervisorCode: existing.finalAssignedSupervisorCode },
          after: { finalAssignedSupervisorCode: updated.finalAssignedSupervisorCode },
        });
      }
      if (existing.activationStatus !== updated.activationStatus) {
        void appendAuditLog({
          domain: 'recruitment',
          action:
            updated.activationStatus === 'مفعل - تم القبول'
              ? 'activation_confirmed'
              : updated.activationStatus === 'مرفوض'
                ? 'activation_rejected'
                : 'candidate_updated',
          entityType: 'candidate',
          entityCode: id,
          actorCode: actor.code,
          actorName: actor.name,
          before: {
            activationStatus: existing.activationStatus,
            riderCode: existing.riderCode ? '[set]' : '',
          },
          after: {
            activationStatus: updated.activationStatus,
            riderCode: updated.riderCode ? '[set]' : '',
            activationNotActivatedReason: updated.activationNotActivatedReason
              ? '[set]'
              : '',
          },
        });
      }
      if (
        existing.lectureAttendance !== updated.lectureAttendance ||
        existing.lecturePlannedDate !== updated.lecturePlannedDate
      ) {
        let action = 'candidate_updated';
        if (updated.lectureAttendance === 'حضر' && existing.lectureAttendance !== 'حضر') {
          action = 'attendance_confirmed';
        } else if (
          (updated.lectureAttendance === 'لم يحضر' || updated.lectureAttendance === 'غائب') &&
          existing.lectureAttendance === 'حضر'
        ) {
          action = 'absence_recorded';
        } else if (
          (updated.lectureAttendance === 'لم يحضر' || updated.lectureAttendance === 'غائب') &&
          existing.lectureAttendance !== updated.lectureAttendance
        ) {
          action = 'absence_recorded';
        } else if (
          updated.lecturePlannedDate &&
          updated.lecturePlannedDate !== existing.lecturePlannedDate
        ) {
          action =
            existing.lecturePlannedDate && existing.lectureAttendance !== 'حضر'
              ? 'lecture_rescheduled'
              : 'lecture_scheduled';
        }
        void appendAuditLog({
          domain: 'recruitment',
          action,
          entityType: 'candidate',
          entityCode: id,
          actorCode: actor.code,
          actorName: actor.name,
          before: {
            lecturePlannedDate: existing.lecturePlannedDate,
            lectureAttendance: existing.lectureAttendance,
          },
          after: {
            lecturePlannedDate: updated.lecturePlannedDate,
            lectureAttendance: updated.lectureAttendance,
            lectureAbsenceReason: updated.lectureAbsenceReason ? '[set]' : '',
          },
        });
      }
      if (existing.riderCode !== updated.riderCode && updated.riderCode) {
        void appendAuditLog({
          domain: 'recruitment',
          action: 'rider_code_assigned',
          entityType: 'candidate',
          entityCode: id,
          actorCode: actor.code,
          actorName: actor.name,
          before: { riderCode: existing.riderCode ? '[set]' : '' },
          after: { riderCode: '[set]' },
        });
      }
    } catch (e) {
      console.warn('[recruitment] update audit failed', e);
    }
  }

  return updated;
}

/** حذف مرشح */
export async function deleteCandidate(id: string): Promise<boolean> {
  const existing = await getCandidateById(id);
  if (!existing?.sheetRow) return false;
  return deleteSheetRow(SHEET_CANDIDATES, existing.sheetRow);
}

/** أرشفة يدوية */
export async function archiveCandidate(
  id: string,
  actor: { code: string; name: string }
): Promise<Candidate | null> {
  const today = new Date().toISOString().slice(0, 10);
  return updateCandidate(
    id,
    { pipelineStatus: 'archived', previousEndDate: today },
    actor
  );
}

/** إعادة تفعيل من الأرشيف */
export async function reactivateCandidate(
  id: string,
  actor: { code: string; name: string }
): Promise<Candidate | null> {
  return updateCandidate(
    id,
    {
      pipelineStatus: 'active',
      contactStatus: 'لم يتم التواصل',
      activationStatus: 'غير مفعل',
      contactDate: '',
      activationDate: '',
      previousEndDate: '',
      isLegacy: false,
    },
    actor
  );
}

/** تسجيل اهتمام مرشح قديم */
export async function logInterest(
  id: string,
  actor: { code: string; name: string }
): Promise<Candidate | null> {
  const today = new Date().toISOString().slice(0, 10);
  return updateCandidate(id, { interestLoggedAt: today }, actor);
}

/** تسجيل نتيجة تواصل */
export async function logContact(
  id: string,
  payload: {
    contactStatus: Candidate['contactStatus'];
    contactDate?: string;
    assignedManager?: string;
    contactReply?: string;
    hiringDecision?: Candidate['hiringDecision'];
    notHiredReason?: string;
    lecturePlannedDate?: string;
    notes?: string;
  },
  actor: { code: string; name: string }
): Promise<Candidate | null> {
  const today = new Date().toISOString().slice(0, 10);
  const existing = await getCandidateById(id);
  if (!existing) return null;
  const notesParts: string[] = [];
  if (payload.contactReply?.trim()) {
    notesParts.push(`رد التواصل: ${payload.contactReply.trim()}`);
  }
  if (payload.notes?.trim()) {
    notesParts.push(payload.notes.trim());
  }
  const mergedNotes = notesParts.length
    ? [existing.notes?.trim(), ...notesParts].filter(Boolean).join(' | ')
    : undefined;

  return updateCandidate(
    id,
    {
      contactStatus: payload.contactStatus,
      contactDate: payload.contactDate || today,
      assignedManager: payload.assignedManager || actor.name,
      ...(payload.hiringDecision != null ? { hiringDecision: payload.hiringDecision } : {}),
      ...(payload.notHiredReason != null ? { notHiredReason: payload.notHiredReason } : {}),
      ...(payload.lecturePlannedDate != null ? { lecturePlannedDate: payload.lecturePlannedDate } : {}),
      ...(mergedNotes != null ? { notes: mergedNotes } : {}),
    },
    actor
  );
}

/** استيراد جماعي */
export async function bulkImportCandidates(
  rows: CandidateInput[],
  createdBy: string,
  createdByName: string,
  isLegacy: boolean
): Promise<{ created: number; errors: string[] }> {
  await ensureCandidatesSheet();
  const errors: string[] = [];
  let created = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.fullName?.trim() || !row.phone?.trim()) {
      errors.push(`صف ${i + 1}: الاسم والهاتف مطلوبان`);
      continue;
    }
    try {
      await createCandidate(
        { ...row, jobAd: row.jobAd || 'غير محدد' },
        createdBy,
        createdByName,
        { skipNotification: i > 0, isLegacy }
      );
      created++;
    } catch (e: unknown) {
      errors.push(`صف ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (created > 0) {
    try {
      const { notifyNewCandidate: notify } = await import('./recruitmentNotifications');
      await notify(`استيراد جماعي: ${created} مرشح`, isLegacy ? 'مرشحين قدامى' : 'مرشحين جدد');
    } catch {
      /* ignore */
    }
  }

  return { created, errors };
}

/** إحصائيات اللوحة */
export async function getRecruitmentStats(): Promise<RecruitmentStats> {
  const all = await loadAllCandidates();
  const active = all.filter((c) => c.pipelineStatus === 'active');

  const now = new Date();
  const weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 7);

  const newThisWeek = active.filter((c) => {
    const d = parseDate(c.appliedDate);
    return d && d >= weekAgo;
  }).length;

  const contacted = active.filter(
    (c) => c.contactStatus === 'تم التواصل' || c.contactStatus === 'تم الرد'
  ).length;
  const notContacted = active.filter((c) => c.contactStatus === 'لم يتم التواصل').length;
  const attendedLecture = active.filter((c) => c.lectureAttendance === 'حضر').length;
  const equipmentReceived = active.filter((c) => c.equipmentStatus === 'تم الاستلام').length;

  return {
    newThisWeek,
    contacted,
    notContacted,
    attendedLecture,
    equipmentReceived,
    totalActive: active.length,
  };
}

function normCode(v: unknown): string {
  return String(v ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase();
}

export function selectResetCandidates(candidates: unknown[][], matches: (owner: unknown) => boolean) {
  const protectedIds = new Set<string>();
  const candidateRows: number[] = [];
  for (const [index, row] of candidates.entries()) {
    if (isCandidateHeaderRow(row)) continue;
    const candidate = rowToCandidate(row, index + 1);
    if (!candidate) continue;
    if (candidate.workedBefore === 'نعم' || candidate.riderCode || candidate.activationDate || candidate.activationConfirmed === 'مؤكد' ||
        candidate.activationStatus === 'مفعل - تم القبول') {
      protectedIds.add(candidate.id);
    } else if (matches(candidate.createdBy)) {
      candidateRows.push(index);
    }
  }
  return { candidateRows, protectedIds };
}

export async function resetRecruitmentManagerData(options: {
  managerCode: string;
  clearAll: boolean;
  actorCode: string;
  actorName: string;
}) {
  const code = normCode(options.managerCode);
  if (!options.clearAll && !code) throw new Error('كود مسؤول التعيينات مطلوب');
  const matches = (owner: unknown) => options.clearAll || normCode(String(owner ?? '')) === code;
  const names = [SHEET_CANDIDATES, SHEET_OUTREACH_LEADS, SHEET_ACTIVITY_LOG, SHEET_NOTIFICATIONS];
  const [candidates, leads, activity, notifications] = await Promise.all(
    names.map(name => getSheetDataOrThrow(name, false, name === SHEET_CANDIDATES ? CANDIDATES_SHEET_RANGE : undefined))
  );
  const { candidateRows, protectedIds } = selectResetCandidates(candidates, matches);
  const selections = [
    candidateRows,
    leads.flatMap((row, i) => {
      if (String(row[0]).toLowerCase() === 'id') return [];
      const lead = rowToOutreachLead(row, i + 1);
      return lead && matches(lead.createdBy) ? [i] : [];
    }),
    activity.flatMap((row, i) => i && matches(row[4]) && !protectedIds.has(String(row[0])) ? [i] : []),
    notifications.flatMap((row, i) => i && matches(row[2]) ? [i] : []),
  ];
  const result = {
    candidatesDeleted: candidateRows.length, outreachDeleted: selections[1].length,
    activityDeleted: selections[2].length, notificationsDeleted: selections[3].length,
  };
  const { AUDIT_LOG_SHEET_NAME, AUDIT_LOG_HEADERS } = await import('@/lib/auditLog');
  await ensureSheetExists(AUDIT_LOG_SHEET_NAME, AUDIT_LOG_HEADERS);
  const { getMainSpreadsheetId, getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
  const sheets = await getSheetsClientFor('main');
  const spreadsheetId = getMainSpreadsheetId();
  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties(sheetId,title)' });
  const sheetIdFor = (name: string) => {
    const id = meta.data.sheets?.find((sheet: { properties?: { title?: string } }) => sheet.properties?.title === name)?.properties?.sheetId;
    if (id == null) throw new Error('تعذر تحديد ورقة البيانات');
    return id;
  };
  const deletes = selections.flatMap((indices, n) => indices.reverse().map(index => ({
    deleteDimension: { range: { sheetId: sheetIdFor(names[n]), dimension: 'ROWS', startIndex: index, endIndex: index + 1 } },
  })));
  const audit = [crypto.randomUUID(), 'recruitment', 'reset', 'manager', options.clearAll ? '*' : code,
    options.actorCode, options.actorName, '', JSON.stringify(result), new Date().toISOString()];
  await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [
    ...deletes, { appendCells: { sheetId: sheetIdFor(AUDIT_LOG_SHEET_NAME), fields: 'userEnteredValue',
      rows: [{ values: audit.map(stringValue => ({ userEnteredValue: { stringValue } })) }] } },
  ] } });
  const { invalidateAfterSheetWrite } = await import('@/lib/cacheInvalidation');
  await Promise.all([...names, AUDIT_LOG_SHEET_NAME].map(name => invalidateAfterSheetWrite(name)));
  return result;
}

export async function ensureAllRecruitmentSheets(): Promise<string[]> {
  const { ensureActivityLogSheet } = await import('./recruitmentActivityLog');
  const { ensureNotificationsSheet } = await import('./recruitmentNotifications');
  const { ensureContactsSheet } = await import('./contactsStore');
  await ensureCandidatesSheet();
  await ensureOutreachLeadsSheet();
  await ensureActivityLogSheet();
  await ensureNotificationsSheet();
  await ensureContactsSheet();
  return [
    SHEET_CANDIDATES,
    SHEET_OUTREACH_LEADS,
    'سجل_نشاط_المرشحين',
    'إشعارات_التعيين',
    'جهات_اتصال_المرشحين',
  ];
}
