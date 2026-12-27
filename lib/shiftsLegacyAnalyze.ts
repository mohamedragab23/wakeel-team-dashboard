import { getShiftsSheetData } from '@/lib/googleSheets';
import { calculateReviewHours, reviewDates } from '@/lib/shiftHoursReview';
import {
  buildEmployeesFromAllSheet,
  computeCityPivotForDate,
  filterEmployeesForViewer,
  filterEmployeesWakeel3Cities,
  joinShiftsWithEmployees,
  listAvailableDates,
  parseCsvToObjects,
  parseXlsxToObjects,
  pickDatesUsed,
  preprocessShiftsLikeLegacy,
  sanitizeShiftObjectsLikeLegacy,
} from '@/lib/shiftAutomationLegacy';

type Viewer = { role: 'supervisor' | 'admin'; name: string; code?: string };

export type AnalyzeLegacyShiftsInput = {
  viewer: Viewer;
  /** When set (e.g. admin scoped by zone), only employees whose supervisors value is in this set */
  allowedSupervisorNames?: Set<string> | null;
  files: Array<{ name: string; bytes: ArrayBuffer }>;
  rangeStart: string; // YYYY-MM-DD
  rangeEnd: string; // YYYY-MM-DD
  selectedDates: string[]; // YYYY-MM-DD
};

function norm(v: any): string {
  return String(v ?? '').trim();
}

function uniqStrings(xs: string[]): string[] {
  return Array.from(new Set(xs.map((x) => norm(x)).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

function detectFileKind(name: string): 'csv' | 'xlsx' | 'unknown' {
  const n = norm(name).toLowerCase();
  if (n.endsWith('.csv')) return 'csv';
  if (n.endsWith('.xlsx') || n.endsWith('.xls')) return 'xlsx';
  return 'unknown';
}

export function collectReviewOnlyWakeelEmployees(
  files: Array<{ name: string }>,
  parsed: Array<{ headers: string[]; rows: Record<string, any>[] }>,
  existingIds: Iterable<string>
): Array<{ employee_id: string; supervisors: string; city: string }> {
  const found: Array<{ employee_id: string; supervisors: string; city: string }> = [];
  const known = new Set(existingIds);
  for (let i = 0; i < parsed.length; i++) {
    const city = files[i]?.name.match(/(?:^|[_\-])(?:eg[_\-])?(Alexandria|Mansoura|Cairo)(?:[_\- .]|$)/i)?.[1];
    if (!city) continue;
    const file = parsed[i];
    const idColumn = file.headers.find((h) => h.trim().toLowerCase() === 'employee id');
    const nameColumn = file.headers.find((h) => h.trim().toLowerCase() === 'employee name');
    if (!idColumn || !nameColumn) continue;
    for (const row of file.rows) {
      if (!/WAA?KEEL/i.test(norm(row[nameColumn]))) continue;
      const id = norm(row[idColumn]).replace(/\.0+$/, '');
      if (!id || known.has(id)) continue;
      known.add(id);
      found.push({ employee_id: id, supervisors: '', city });
    }
  }
  return found;
}

export async function analyzeLegacyShifts(input: AnalyzeLegacyShiftsInput) {
  // Try multiple tab names for employee data
  const TAB_CANDIDATES = ['all', 'المناديب', 'الموظفين', 'employees'];
  let shiftsAllMatrix: any[][] = [];
  const lookupSignal = AbortSignal.timeout(10_000);
  
  for (const tabName of TAB_CANDIDATES) {
    shiftsAllMatrix = await getShiftsSheetData(tabName, false, lookupSignal);
    if (shiftsAllMatrix?.length) break;
    if (lookupSignal.aborted) throw new Error('قراءة شيت الموظفين استغرقت وقتًا طويلًا. جرّب التحليل مرة تانية.');
  }
  
  if (!shiftsAllMatrix?.length) {
    throw new Error('تعذر قراءة بيانات الموظفين. تأكد من وجود تبويب اسمه: ' + TAB_CANDIDATES.join(' أو '));
  }

  // HQ source: shifts sheet tab "all"
  let employees = buildEmployeesFromAllSheet(shiftsAllMatrix);
  employees = filterEmployeesWakeel3Cities(employees);
  employees = filterEmployeesForViewer(employees, input.viewer, {
    allowedSupervisorNames: input.allowedSupervisorNames ?? null,
  });

  if (!employees.length) {
    return {
      availableDates: [],
      datesUsed: [],
      metrics: { totalEmployees: 0, booked: 0, notBooked: 0 },
      metricsByDate: {},
      reports: {
        pivotByDate: {},
        pivotCombined: [],
        assignedRowsByDate: {},
        unassignedRowsByDate: {},
        supervisorOptions: [],
        supervisorSummaryByDate: {} as Record<string, Array<{ supervisor: string; total: number; booked: number; notBooked: number; pct: number; totalBookedHours: number }>>,
        reviewHoursByDate: {} as Record<string,ReturnType<typeof calculateReviewHours>>,
      },
    };
  }

  // Parse shift files
  const allShiftObjects: Array<{ headers: string[]; rows: Record<string, any>[] }> = [];
  for (const f of input.files || []) {
    const kind = detectFileKind(f.name);
    if (kind === 'csv') {
      const text = new TextDecoder('utf-8').decode(new Uint8Array(f.bytes));
      allShiftObjects.push(parseCsvToObjects(text));
    } else if (kind === 'xlsx') {
      allShiftObjects.push(parseXlsxToObjects(f.bytes));
    } else {
      // Try as CSV best-effort
      const text = new TextDecoder('utf-8').decode(new Uint8Array(f.bytes));
      allShiftObjects.push(parseCsvToObjects(text));
    }
  }

  const shiftRows = preprocessShiftsLikeLegacy(
    allShiftObjects.flatMap((obj) => sanitizeShiftObjectsLikeLegacy(obj))
  );

  // Review may contain Wakeel riders who worked on the selected date but are
  // missing from today's HQ sheet. Keep the legacy HQ booking denominator as
  // it is; include these riders only in the actual Review hours and flag them
  // as having no current supervisor. The export filename identifies its city.
  const reviewOnlyEmployees: Array<{ employee_id: string; supervisors: string; city: string }> = [];
  if (input.viewer.role === 'admin' && !input.allowedSupervisorNames?.size) {
    reviewOnlyEmployees.push(...collectReviewOnlyWakeelEmployees(input.files, allShiftObjects, employees.map((e) => norm(e.employee_id))));
  }

  const availableDates = Array.from(new Set([...listAvailableDates(shiftRows),...reviewDates(allShiftObjects)])).sort();
  const datesUsed = pickDatesUsed({
    availableDates,
    selectedDates: input.selectedDates || [],
    rangeStart: norm(input.rangeStart),
    rangeEnd: norm(input.rangeEnd),
  });

  const employeeById = new Map(employees.map((e) => [norm(e.employee_id), e]));
  const supervisorOptions = uniqStrings(employees.map((e) => norm(e.supervisors)));

  const assignedRowsByDate: Record<string, any[]> = {};
  const unassignedRowsByDate: Record<string, any[]> = {};
  const pivotByDate: Record<string, Array<{ city: string; HQ: number; assigned: number; unassigned: number; pct: number }>> = {};
  const metricsByDate: Record<string, { totalEmployees: number; booked: number; notBooked: number }> = {};
  const supervisorSummaryByDate: Record<
    string,
    Array<{ supervisor: string; total: number; booked: number; notBooked: number; pct: number; totalBookedHours: number }>
  > = {};
  const reviewHoursByDate:Record<string,ReturnType<typeof calculateReviewHours>> = {};

  const totalEmployees = employees.length;

  for (const d of datesUsed) {
    reviewHoursByDate[d] = calculateReviewHours(allShiftObjects, d, [...employees, ...reviewOnlyEmployees]);
    const shiftsForDate = shiftRows.filter((r) => norm(r.planned_start_date) === d);
    const joined = joinShiftsWithEmployees(shiftsForDate, employees);
    const assignedSet = new Set(joined.map((r) => norm(r.employee_id)).filter(Boolean));

    const unassigned = employees
      .filter((e) => !assignedSet.has(norm(e.employee_id)))
      .map((e) => ({ ...e }));

    assignedRowsByDate[d] = joined;
    unassignedRowsByDate[d] = unassigned;

    const booked = joined.length;
    const notBooked = unassigned.length;
    metricsByDate[d] = { totalEmployees, booked, notBooked };

    pivotByDate[d] = computeCityPivotForDate(employees, joined);

    // Supervisor summary (per day)
    const supSummary: Array<{
      supervisor: string;
      total: number;
      booked: number;
      notBooked: number;
      pct: number;
      totalBookedHours: number;
    }> = [];

    for (const sup of supervisorOptions) {
      const empIdsForSup = employees
        .filter((e) => norm(e.supervisors) === sup)
        .map((e) => norm(e.employee_id))
        .filter(Boolean);
      const idSet = new Set(empIdsForSup);

      const bookedRows = joined.filter((r) => idSet.has(norm(r.employee_id)));
      const bookedCount = bookedRows.length;
      const total = empIdsForSup.length;
      const notBookedCount = Math.max(0, total - bookedCount);
      const pct = total > 0 ? (bookedCount / total) * 100 : 0;
      const totalBookedHours = reviewHoursByDate[d].rows.filter(r=>idSet.has(r.employee_id)).reduce((sum,r)=>sum+r.booked_hours+r.no_show_hours,0);

      supSummary.push({
        supervisor: sup,
        total,
        booked: bookedCount,
        notBooked: notBookedCount,
        pct: Math.round(pct * 10) / 10,
        totalBookedHours: Math.round(totalBookedHours * 100) / 100,
      });
    }

    supervisorSummaryByDate[d] = supSummary.sort((a, b) => a.supervisor.localeCompare(b.supervisor));
  }

  // Combined metrics (matches UI need for "all" view; keep simple)
  const combinedBooked = datesUsed.reduce((s, d) => s + (metricsByDate[d]?.booked || 0), 0);
  const combinedNotBooked = datesUsed.reduce((s, d) => s + (metricsByDate[d]?.notBooked || 0), 0);

  const metrics = { totalEmployees, booked: combinedBooked, notBooked: combinedNotBooked };

  const pivotCombined = datesUsed.map((d) => ({
    date: d,
    ...(metricsByDate[d] || {}),
  }));

  // Ensure we don't accidentally leak employees not in HQ list
  for (const d of datesUsed) {
    assignedRowsByDate[d] = (assignedRowsByDate[d] || []).filter((r: any) => employeeById.has(norm(r.employee_id)));
    unassignedRowsByDate[d] = (unassignedRowsByDate[d] || []).filter((r: any) => employeeById.has(norm(r.employee_id)));
  }

  return {
    availableDates,
    datesUsed,
    metrics,
    metricsByDate,
    reports: {
      pivotByDate,
      pivotCombined,
      assignedRowsByDate,
      unassignedRowsByDate,
      supervisorOptions,
      supervisorSummaryByDate,
      reviewHoursByDate,
    },
  };
}

