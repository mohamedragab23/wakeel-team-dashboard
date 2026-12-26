'use client';

import { getStoredUser } from '@/lib/clientSession';
import { authFetch } from '@/lib/authFetch';
import { useEffect, useMemo, useState } from 'react';
import ShiftForecast from '@/components/ShiftForecast';
import Layout from '@/components/Layout';
import SupervisorTableSection from '@/components/SupervisorTableSection';
import Card from '@/components/ui-v2/Card';
import Button from '@/components/ui-v2/Button';
import Tabs, { type TabItem } from '@/components/ui-v2/Tabs';
import { v2CssVars } from '@/theme/tokens';
import { ZONE_OPTIONS, supervisorRowMatchesZoneFilter } from '@/lib/zones';
import { filterShiftsReportsBySupervisorNames, type ShiftsReportsBundle } from '@/lib/shiftsAdminZoneFilter';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis } from 'recharts';

type ShiftsTab = 'upload' | 'overview' | 'hours' | 'unassigned' | 'supervisors';

function isJsonResponse(response: Response) {
  return (response.headers.get('content-type') || '').toLowerCase().includes('json');
}

function isTemporaryUploadError(response: Response) {
  return [408, 502, 503, 504, 520, 521, 522, 523, 524].includes(response.status)
    || (response.status === 500 && !isJsonResponse(response));
}

async function readAnalysisResponse(response: Response) {
  if (response.status === 401) throw new Error('انتهت الجلسة. سجّل الدخول وجرب تاني.');
  if (response.status === 413) throw new Error('حجم الملفات أكبر من حد الرفع. جرّب رفع الملفات على دفعات أصغر.');

  if (isJsonResponse(response)) {
    try {
      return await response.json();
    } catch {
      // The server can close the connection before returning a complete response.
    }
  }

  const trace = response.headers.get('x-request-id') || response.headers.get('cf-ray');
  throw new Error(`الخادم لم يرجّع نتيجة التحليل. جرّب مرة تانية (${response.status}${trace ? `، مرجع ${trace}` : ''}).`);
}

function safeFilePart(s: string) {
  return String(s).replace(/[^\w.-]+/g, '_');
}

function shiftsRowsToSheetRows(rows: any[], keys: readonly string[]): Record<string, string>[] {
  return rows.map((r) => {
    const o: Record<string, string> = {};
    for (const k of keys) o[k] = String(r?.[k] ?? '');
    return o;
  });
}

const SHIFT_BOOKED_KEYS = [
  'employee_id',
  'employee_name',
  'city',
  'contract_name',
  'supervisors',
  'planned_start_time',
  'planned_end_time',
  'shift_hours',
  'actual_hours',
] as const;

const SHIFT_UNASSIGNED_KEYS = ['employee_id', 'employee_name', 'contract_name', 'city', 'supervisors'] as const;

const SHIFT_SUP_UNASSIGNED_KEYS = ['employee_id', 'employee_name', 'city', 'contract_name'] as const;

/** Booked riders table in «تفاصيل المشرفين» (no supervisors column). */
const SHIFT_SUP_BOOKED_KEYS = [
  'employee_id',
  'employee_name',
  'city',
  'contract_name',
  'planned_start_time',
  'planned_end_time',
  'shift_hours',
  'actual_hours',
] as const;

export default function ShiftsPage() {
  const [tab, setTab] = useState<ShiftsTab>('upload');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [pickedDates, setPickedDates] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [analyzedAt, setAnalyzedAt] = useState('');
  const [analysisSource, setAnalysisSource] = useState<'rooster'|'upload'>('upload');
  const [analyzedRoosterZone, setAnalyzedRoosterZone] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const [datesUsed, setDatesUsed] = useState<string[]>([]);
  const [metrics, setMetrics] = useState<{ totalEmployees?: number; booked?: number; notBooked?: number }>({});
  const [activeScope, setActiveScope] = useState<'all' | string>('all');
  const [metricsByDate, setMetricsByDate] = useState<Record<string, any>>({});
  const [supervisorFilter, setSupervisorFilter] = useState<string>('');
  const [reports, setReports] = useState<{
    pivotByDate?: Record<string, Array<{ city: string; HQ: number; assigned: number; unassigned: number; pct: number }>>;
    pivotCombined?: Array<Record<string, any>>;
    assignedRowsByDate?: Record<string, any[]>;
    unassignedRowsByDate?: Record<string, any[]>;
    supervisorOptions?: string[];
    reviewHoursByDate?: ShiftsReportsBundle['reviewHoursByDate'];
    supervisorSummaryByDate?: Record<string, any[]>;
  }>({});

  const [isAdmin, setIsAdmin] = useState(false);
  const [zoneFilter, setZoneFilter] = useState<string>('all');
  const [zoneMap, setZoneMap] = useState<Array<{ code?: string; name: string; region: string }>>([]);
  const [riderStatusByCode, setRiderStatusByCode] = useState<Map<string, any>>(new Map());
  const [terminationCodes, setTerminationCodes] = useState<Set<string>>(new Set());
  const [riderStatusLoad, setRiderStatusLoad] = useState<'loading' | 'ready' | 'error'>('loading');
  const [terminationLoad, setTerminationLoad] = useState<'loading' | 'ready' | 'error'>('loading');

  // --- SRS-013 Phase 1: Automatic Shift Import (additive; manual upload above is untouched) ---
  const [syncWarning,setSyncWarning] = useState(false);
  const [autoImportEnabled, setAutoImportEnabled] = useState(false);
  const [autoImportZones, setAutoImportZones] = useState<string[]>([]);
  const [autoImportMaxRangeDays, setAutoImportMaxRangeDays] = useState(31);
  const [autoImportZone, setAutoImportZone] = useState('');
  const [autoImportStart, setAutoImportStart] = useState('');
  const [autoImportEnd, setAutoImportEnd] = useState('');
  const [autoImportLoading, setAutoImportLoading] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await authFetch('/api/rooster/shifts/import');
        const j = await res.json();
        if (!j?.success) setSyncWarning(true);
        if (j?.success) {
          setAutoImportEnabled(Boolean(j.enabled));
          const zones = Array.isArray(j.zones) ? j.zones : [];
          setAutoImportZones(zones);
          if (zones.length && !autoImportZone) setAutoImportZone(zones[0]);
          if (typeof j.maxRangeDays === 'number') setAutoImportMaxRangeDays(j.maxRangeDays);
        }
      } catch {
        setSyncWarning(true);

      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      const u = getStoredUser();
      setIsAdmin(u?.role === 'admin');
    } catch {
      setIsAdmin(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    (async () => {
      try {
        const res = await authFetch('/api/admin/supervisor-zone-map');
        const j = await res.json();
        if (j.success) setZoneMap(Array.isArray(j.data) ? j.data : []); else setSyncWarning(true);
      } catch {
        setSyncWarning(true);
      }
    })();
  }, [isAdmin]);

  // Reconcile riders missing from supervisor totals against dashboard and Rooster status.
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    setRiderStatusLoad('loading');
    setTerminationLoad('loading');
    // Load each source independently. The Rooster-enriched riders endpoint can be
    // slow; it must not hold the termination list (or vice versa) behind Promise.all.
    void authFetch('/api/admin/riders', { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || !json?.success || !Array.isArray(json.data)) {
          setRiderStatusLoad('error');
          return;
        }
        setRiderStatusByCode(new Map(json.data
          .map((r: any) => [String(r.code ?? '').trim(), r])
          .filter(([code]: any[]) => code)));
        setRiderStatusLoad('ready');
      })
      .catch(() => { if (!cancelled) setRiderStatusLoad('error'); });

    void authFetch('/api/termination-requests', { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || !json?.success || !Array.isArray(json.data)) {
          setTerminationLoad('error');
          return;
        }
        setTerminationCodes(new Set(json.data
          .map((r: any) => String(r.riderCode ?? '').trim())
          .filter(Boolean)));
        setTerminationLoad('ready');
      })
      .catch(() => { if (!cancelled) setTerminationLoad('error'); });
    return () => { cancelled = true; };
  }, [isAdmin]);

  const supervisorNamesInZone = useMemo(() => {
    if (!isAdmin || zoneFilter === 'all' || !zoneMap.length) return null;
    const labels = new Set<string>();
    for (const x of zoneMap) {
      if (!supervisorRowMatchesZoneFilter(x.region, zoneFilter)) continue;
      const name = (x.name || '').trim();
      const code = (x.code || '').trim();
      if (name) labels.add(name);
      if (code) labels.add(code);
    }
    return labels;
  }, [isAdmin, zoneFilter, zoneMap]);

  const zoneFiltered = useMemo(() => {
    if (!supervisorNamesInZone) return null;
    return filterShiftsReportsBySupervisorNames(reports as ShiftsReportsBundle, datesUsed, supervisorNamesInZone);
  }, [supervisorNamesInZone, reports, datesUsed]);

  const displayMetrics = zoneFiltered?.metrics ?? metrics;
  const displayMetricsByDate = zoneFiltered?.metricsByDate ?? metricsByDate;
  const displayReports = zoneFiltered?.reports ?? reports;
  const missingSupervisor = activeScope === 'all' ? [] : (reports.reviewHoursByDate?.[activeScope]?.rows || []).filter(r=>!r.supervisor.trim());

  useEffect(() => {
    if (!zoneFiltered) return;
    const opts = zoneFiltered.reports.supervisorOptions || [];
    if (supervisorFilter && !opts.includes(supervisorFilter)) {
      setSupervisorFilter(opts[0] || '');
    }
  }, [zoneFiltered, supervisorFilter]);

  const tabs: Array<TabItem<ShiftsTab>> = [
    { value: 'upload', label: 'رفع الملفات' },
    { value: 'overview', label: 'نظرة عامة' },
    { value: 'hours', label: 'عدد ساعات الحاجزين' },
    { value: 'unassigned', label: 'غير الحاجزين' },
    { value: 'supervisors', label: 'المشرفون' },
  ];

  const pivotChartData = useMemo(() => {
    const d = activeScope !== 'all' ? activeScope : datesUsed[0];
    const rows = (d && displayReports.pivotByDate?.[d]) || [];
    return rows.map((r) => ({ city: r.city, pct: r.pct, assigned: r.assigned, HQ: r.HQ }));
  }, [datesUsed, displayReports.pivotByDate, activeScope]);

  const scopedMetrics = useMemo(() => {
    if (activeScope !== 'all' && displayMetricsByDate?.[activeScope]) return displayMetricsByDate[activeScope];
    return displayMetrics;
  }, [activeScope, displayMetricsByDate, displayMetrics]);
  const ridersWithoutSupervisor = useMemo(() => {
    if (activeScope === 'all' || zoneFilter !== 'all') return null;
    const dayMetrics = metricsByDate[activeScope];
    if (!dayMetrics) return null;
    const supervisors = reports.supervisorSummaryByDate?.[activeScope] || [];
    const assigned = reports.assignedRowsByDate?.[activeScope] || [];
    const unassigned = reports.unassignedRowsByDate?.[activeScope] || [];
    const uniqueRows = new Map<string, any>();
    for (const row of [...assigned, ...unassigned]) {
      const id = String(row.employee_id ?? '').trim();
      if (id && !String(row.supervisors ?? '').trim()) uniqueRows.set(id, row);
    }
    const hoursById = new Map((reports.reviewHoursByDate?.[activeScope]?.rows || []).map((row) => [String(row.employee_id).trim(), row]));
    const rows = [...uniqueRows.values()];
    const classified = rows.map((row) => {
      const id = String(row.employee_id).trim();
      const rider = riderStatusByCode.get(id);
      const dashboardStatus = String(rider?.status ?? '').trim().toLowerCase();
      const hasSupervisor = Boolean(String(rider?.supervisorCode ?? row.supervisor ?? '').trim());
      const inTerminationTab = terminationCodes.has(id);
      const suspended = rider?.roosterSuspended === true || rider?.hasStartingPoints === false
        || ['suspended', 'موقوف', 'موقوف مؤقت', 'موقوف مؤقتًا'].includes(dashboardStatus);
      const status = inTerminationTab || (suspended && !hasSupervisor)
        ? 'مُقال'
        : suspended && hasSupervisor
          ? 'موقوف مؤقتًا'
          : rider?.hasStartingPoints === true
            ? hasSupervisor ? 'نشط، مشرفه غير ظاهر في HQ' : 'نشط بلا مشرف'
            : 'غير محسوم';
      return { ...row, status };
    });
    return {
      total: Math.max(0, dayMetrics.totalEmployees - supervisors.reduce((sum, row) => sum + row.total, 0)),
      booked: Math.max(0, dayMetrics.booked - supervisors.reduce((sum, row) => sum + row.booked, 0)),
      actualHours: rows.reduce((sum, row) => sum + (hoursById.get(String(row.employee_id).trim())?.actual_hours || 0), 0),
      terminated: classified.filter((row) => row.status === 'مُقال').length,
      suspended: classified.filter((row) => row.status === 'موقوف مؤقتًا').length,
      active: classified.filter((row) => row.status.startsWith('نشط')).length,
      activeWithSupervisor: classified.filter((row) => row.status === 'نشط، مشرفه غير ظاهر في HQ').length,
      unresolved: classified.filter((row) => row.status === 'غير محسوم').length,
    };
  }, [activeScope, zoneFilter, metricsByDate, reports, riderStatusByCode, terminationCodes]);
  const reviewBySupervisor = (day:string, supervisor:string) => {
    const review=displayReports.reviewHoursByDate?.[day];
    if(!review?.supported)return null;
    const rows=review.rows.filter(r=>r.supervisor.trim()===supervisor.trim());
    return {
      booked:rows.filter(r=>r.sessions>0).length,
      evaluated:rows.filter(r=>r.evaluated_sessions>0).length,
      published:rows.filter(r=>r.published_sessions>0).length,
      future:rows.filter(r=>r.future_sessions>0).length,
      noShow:rows.filter(r=>r.no_show_sessions>0).length,
      noShowShifts:rows.reduce((n,r)=>n+r.no_show_sessions,0),
      actual:rows.reduce((n,r)=>n+r.actual_hours,0)
    };
  };

  /** Shared by both the manual-upload flow and the Phase-1 auto-import flow --
   *  both hit endpoints returning the identical `analyzeLegacyShifts()` shape. */
  const applyAnalyzedResult = (data: any, successMessage: string, roosterZone: string | null = null) => {
    setAnalyzedAt(new Date().toLocaleString('ar-EG',{timeZone:'Africa/Cairo'}));
    setAnalysisSource(successMessage.includes('Rooster') ? 'rooster' : 'upload');
    setAnalyzedRoosterZone(roosterZone);
    setAvailableDates(Array.isArray(data.availableDates) ? data.availableDates : []);
    setDatesUsed(Array.isArray(data.datesUsed) ? data.datesUsed : []);
    setMetrics(data.metrics || {});
    setMetricsByDate(typeof data.metricsByDate === 'object' && data.metricsByDate ? data.metricsByDate : {});
    setReports(data.reports || {});
    setSupervisorFilter('');
    setZoneFilter('all');
    setMessage({ type: 'ok', text: successMessage });
    const firstDay = Array.isArray(data.datesUsed) && data.datesUsed.length ? data.datesUsed[0] : 'all';
    setActiveScope(firstDay);
    setTab('overview');
  };

  const handleAnalyze = async () => {
    if (!selectedFiles.length) {
      setMessage({ type: 'err', text: 'اختر ملفات الشفتات أولاً' });
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const fd = new FormData();
      for (const f of selectedFiles) fd.append('files', f);

      const q = new URLSearchParams();
      if (rangeStart && rangeEnd) {
        q.set('start', rangeStart);
        q.set('end', rangeEnd);
      }
      for (const d of pickedDates) q.append('dates', d);

      const upload = () => authFetch(`/api/shifts/legacy-analyze?${q.toString()}`, { method: 'POST', body: fd });
      let res = await upload();
      // Manual analysis only reads the workbook and uploaded file. It can be retried safely.
      if (isTemporaryUploadError(res)) {
        await res.body?.cancel().catch(() => {});
        res = await upload();
      }
      const data = await readAnalysisResponse(res);
      if (!data.success) {
        setMessage({ type: 'err', text: data.error || 'فشل التحليل' });
        return;
      }
      applyAnalyzedResult(data, 'تم التحليل (مطابق للداشبورد القديم) — Wakeel + 3 مدن فقط + EVALUATED/PUBLISHED.');
    } catch (e: any) {
      setMessage({ type: 'err', text: e?.message || 'خطأ غير متوقع' });
    } finally {
      setLoading(false);
    }
  };

  const handleAutoImport = async () => {
    if (!autoImportZone || !autoImportStart || !autoImportEnd) {
      setMessage({ type: 'err', text: 'اختر الزون وتاريخ البداية والنهاية' });
      return;
    }
    setAutoImportLoading(true);
    setMessage(null);
    try {
      const res = await authFetch('/api/rooster/shifts/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zone: autoImportZone, startDate: autoImportStart, endDate: autoImportEnd }),
      });
      const data = await readAnalysisResponse(res);
      if (!data.success) {
        // `data.detail` (when present) is the raw auth-recovery failure reason
        // (e.g. "layer3:otp_email_timeout") -- shown alongside the friendly
        // Arabic message so a failure can be diagnosed straight from this
        // screen, without needing server logs.
        const text = data.detail ? `${data.error || 'فشل الاستيراد التلقائي'} — (${data.detail})` : data.error || 'فشل الاستيراد التلقائي';
        setMessage({ type: 'err', text });
        return;
      }
      applyAnalyzedResult(data, `تم الاستيراد التلقائي من Rooster (${autoImportZone}) بدون رفع ملفات — مطابق لنفس منطق التحليل.`, autoImportZone);
    } catch (e: any) {
      setMessage({ type: 'err', text: e?.message || 'خطأ غير متوقع' });
    } finally {
      setAutoImportLoading(false);
    }
  };

  return (
    <Layout>
      {syncWarning && isAdmin && <p role="alert">تعذر تحديث إعدادات استيراد الشفتات أو خريطة المناطق. أعد تحميل الصفحة.</p>}
      <div style={v2CssVars()} className="app-theme max-w-[1400px] mx-auto px-4 py-6 space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-[#EAF0FF]">الشفتات (Legacy)</h1>
            <p className="text-sm text-[rgba(234,240,255,0.72)] mt-1">
              المنطق مأخوذ 1:1 من <code>shift-automation-master</code>: فلترة <code>EVALUATED/PUBLISHED</code> + dedupe
              لكل (employee_id, date) + HQ من تبويب <code>all</code> بعد فلترة Wakeel + (الإسكندرية/المنصورة أو زونات القاهرة الكبرى حسب قائمة الزون في النظام).
            </p>
          </div>
        </div>

        <Tabs items={tabs} value={tab} onChange={setTab} className="flex flex-wrap w-full sm:w-auto" />

        {isAdmin ? (
          <Card className="p-4 space-y-2">
            <p className="text-sm text-[#EAF0FF] font-medium">فلتر زون المشرفين (عرض فقط)</p>
            <p className="text-xs text-[rgba(234,240,255,0.6)]">
              يعتمد على عمود الزون في ورقة المشرفين ويطابق اسم المشرف مع عمود supervisors في بيانات الشفتات.
            </p>
            <select
              value={zoneFilter}
              onChange={(e) => {
                setZoneFilter(e.target.value);
                setSupervisorFilter('');
              }}
              className="w-full sm:w-[320px] rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF]"
            >
              <option value="all">كل الزونات</option>
              {ZONE_OPTIONS.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </Card>
        ) : null}

        {message ? (
          <div
            className={
              message.type === 'ok'
                ? 'rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-emerald-100 text-sm'
                : 'rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-red-100 text-sm'
            }
          >
            {message.text}
          </div>
        ) : null}
        {analyzedAt && <p className="text-xs text-[rgba(234,240,255,0.72)]">وقت التحليل: {analyzedAt} بتوقيت القاهرة. «لسه هيفتح» محسوبة وقت التحليل.{analysisSource==='rooster' && ' قد تتأخر بيانات الروستر حتى 5 دقائق بسبب التخزين المؤقت.'}</p>}
        {isAdmin && missingSupervisor.length>0 && <p role="alert" className="text-sm text-amber-200">في كل المناطق المستوردة، يوجد {missingSupervisor.length} طيار لديه شفت بلا مشرف مسجل في شيت التوزيع؛ لا يدخل تحت أي مشرف. الأكواد: {missingSupervisor.slice(0,10).map(r=>r.employee_id).join('، ')}{missingSupervisor.length>10?' ...':''}</p>}

        {tab === 'upload' && autoImportEnabled && (
          <Card className="p-5 space-y-4 border border-[rgba(0,245,255,0.25)]">
            <div>
              <p className="text-sm text-[#EAF0FF] font-medium">استيراد تلقائي من Rooster (بدون رفع ملفات)</p>
              <p className="text-xs text-[rgba(234,240,255,0.6)] mt-1">
                يجيب البيانات مباشرة من Rooster ويحللها بنفس منطق الرفع اليدوي بالضبط — مفيد لو مش عايز تدخل على
                Rooster أصلاً.
              </p>
            </div>

            {activeScope !== 'all' && <ShiftForecast key={activeScope+String(zoneFilter)} review={displayReports.reviewHoursByDate?.[activeScope]} />}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm text-[#EAF0FF]">
                الزون
                <select
                  value={autoImportZone}
                  onChange={(e) => setAutoImportZone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF]"
                >
                  {autoImportZones.map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm text-[#EAF0FF]">
                تاريخ البداية
                <input
                  type="date"
                  value={autoImportStart}
                  onChange={(e) => setAutoImportStart(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF] [color-scheme:dark]"
                />
              </label>
              <label className="block text-sm text-[#EAF0FF]">
                تاريخ النهاية
                <input
                  type="date"
                  value={autoImportEnd}
                  onChange={(e) => setAutoImportEnd(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF] [color-scheme:dark]"
                />
              </label>
            </div>

            <p className="text-xs text-[rgba(234,240,255,0.5)]">أقصى مدى مسموح به: {autoImportMaxRangeDays} يوم.</p>

            <Button
              type="button"
              variant="primary"
              onClick={handleAutoImport}
              disabled={autoImportLoading || !autoImportZone || !autoImportStart || !autoImportEnd}
            >
              {autoImportLoading ? 'جاري الاستيراد من Rooster…' : 'استيراد تلقائي من Rooster'}
            </Button>
          </Card>
        )}

        {tab === 'upload' && (
          <Card className="p-5 space-y-4">
            <label className="block text-sm text-[#EAF0FF]">
              ملفات الشفتات (CSV/XLSX) — متعدد
              <input
                type="file"
                id="shifts-files"
                name="shifts-files"
                accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                multiple
                onChange={(e) => setSelectedFiles(Array.from(e.target.files || []).filter(Boolean))}
                className="mt-2 block w-full text-sm text-[rgba(234,240,255,0.85)]"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm text-[#EAF0FF]">
                تاريخ البداية
                <input
                  type="date"
                  id="shifts-start"
                  name="shifts-start"
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF] [color-scheme:dark]"
                />
              </label>
              <label className="block text-sm text-[#EAF0FF]">
                تاريخ النهاية
                <input
                  type="date"
                  id="shifts-end"
                  name="shifts-end"
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF] [color-scheme:dark]"
                />
              </label>
            </div>

            {availableDates.length ? (
              <label className="block text-sm text-[#EAF0FF]">
                اختيار تواريخ محددة (اختياري — متعدد). لو اخترت هنا، سيتم تجاهل نطاق البداية/النهاية.
                <select
                  multiple
                  id="shifts-picked-dates"
                  name="shifts-picked-dates"
                  value={pickedDates}
                  onChange={(e) => setPickedDates(Array.from(e.target.selectedOptions).map((o) => o.value))}
                  className="mt-2 w-full rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF] min-h-[120px]"
                >
                  {availableDates.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <Button type="button" variant="primary" onClick={handleAnalyze} disabled={loading || !selectedFiles.length}>
              {loading ? 'جاري التحليل…' : 'تحليل (Legacy)'}
            </Button>
          </Card>
        )}

        {tab === 'overview' && (
          <div className="space-y-4">
            {datesUsed.length ? (
              <Card className="p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <p className="text-sm text-[#EAF0FF] font-medium">اختيار يوم العرض (مثل الداشبورد القديم)</p>
                    <p className="text-xs text-[rgba(234,240,255,0.6)] mt-1">
                      الملخص يعتمد على اليوم المختار. لو اخترت "كل الأيام" هيعرض إجمالي مُجمّع.
                    </p>
                  </div>
                  <select
                    id="shifts-scope"
                    name="shifts-scope"
                    value={activeScope}
                    onChange={(e) => setActiveScope(e.target.value)}
                    className="w-full sm:w-[260px] rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF]"
                  >
                    <option value="all">كل الأيام</option>
                    {datesUsed.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </Card>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3">
              <Card className="p-4">
                <p className="text-xs text-[rgba(234,240,255,0.55)]">HQ (Wakeel — {analyzedRoosterZone || '3 مدن'})</p>
                <p className="text-2xl font-bold text-[#EAF0FF]">{scopedMetrics.totalEmployees ?? '—'}</p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-[rgba(234,240,255,0.55)]">Assigned</p>
                <p className="text-2xl font-bold text-[#EAF0FF]">{scopedMetrics.booked ?? '—'}</p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-[rgba(234,240,255,0.55)]">Unassigned</p>
                <p className="text-2xl font-bold text-[#EAF0FF]">{scopedMetrics.notBooked ?? '—'}</p>
              </Card>
            </div>

            <Card className="p-4">
              <p className="text-sm text-[#EAF0FF] font-medium">التواريخ المستخدمة</p>
              <p className="text-xs text-[rgba(234,240,255,0.65)] mt-1">{datesUsed.length ? datesUsed.join(' , ') : '—'}</p>
            </Card>

            {/* Debug removed per request */}

            {pivotChartData.length ? (
              <Card className="p-4">
                <p className="text-sm text-[#EAF0FF] font-medium">مقارنة Assigned/Unassigned بين الأيام</p>
                <div className="h-[280px] mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={datesUsed.map((d) => ({
                        date: d,
                        assigned: displayMetricsByDate?.[d]?.booked ?? 0,
                        unassigned: displayMetricsByDate?.[d]?.notBooked ?? 0 }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                      <XAxis dataKey="date" stroke="rgba(234,240,255,0.6)" />
                      <YAxis stroke="rgba(234,240,255,0.6)" />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="assigned" name="Assigned" fill="rgba(0,245,255,0.7)" />
                      <Bar dataKey="unassigned" name="Unassigned" fill="rgba(255,90,0,0.65)" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            ) : null}
          </div>
        )}

        {tab === 'hours' && (
          <div className="space-y-4">
            {!datesUsed.length ? (
              <Card className="p-6 text-sm text-[rgba(234,240,255,0.72)]">حلّل ملفات الشفتات أولاً.</Card>
            ) : (
              <>
                <Card className="p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <p className="text-sm text-[#EAF0FF] font-medium">فلترة بالمشرف (Admin فقط)</p>
                    <select
                      value={supervisorFilter}
                      onChange={(e) => setSupervisorFilter(e.target.value)}
                      className="w-full sm:w-[320px] rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF]"
                    >
                      <option value="">الكل</option>
                      {(displayReports.supervisorOptions || []).map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </Card>

                {datesUsed.map((d) => {
                  const hoursByRider = new Map((displayReports.reviewHoursByDate?.[d]?.rows || []).map(r=>[r.employee_id,r]));
                  const allRows = (displayReports.assignedRowsByDate?.[d] || []).map((r:any)=>({...r,shift_hours:hoursByRider.get(String(r.employee_id))?.booked_hours?.toFixed(2) ?? '—',actual_hours:hoursByRider.get(String(r.employee_id))?.actual_hours?.toFixed(2) ?? '—'}));
                  const rows = supervisorFilter
                    ? allRows.filter((r: any) => String(r?.supervisors || '').trim() === supervisorFilter)
                    : allRows;
                  if (!rows.length) return null;
                  return (
                    <Card key={d} className="overflow-hidden">
                    <div className="px-4 py-3 border-b border-[rgba(255,255,255,0.08)] text-sm text-[#EAF0FF] font-medium">
                      الحاجزين بتاريخ {d}
                    </div>
                    <SupervisorTableSection
                      fileNameBase={`shifts-booked-${safeFilePart(d)}`}
                      sheetName="booked"
                      exportDisabled={rows.length === 0}
                      getExportRows={() => shiftsRowsToSheetRows(rows, SHIFT_BOOKED_KEYS)}
                      className="px-3 pb-3"
                    >
                    <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                      <table className="min-w-full text-sm">
                        <thead className="sticky top-0 bg-[rgba(15,18,28,0.98)]">
                          <tr className="text-[#EAF0FF]">
                            {['employee_id', 'employee_name', 'city', 'contract_name', 'supervisors', 'planned_start_time', 'planned_end_time', 'shift_hours', 'actual_hours'].map((h) => (
                              <th key={h} className="px-3 py-2 text-right border-b border-[rgba(255,255,255,0.1)] whitespace-nowrap">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r: any, i: number) => (
                            <tr key={i} className="border-b border-[rgba(255,255,255,0.06)] hover:bg-[rgba(0,245,255,0.05)]">
                              {['employee_id', 'employee_name', 'city', 'contract_name', 'supervisors', 'planned_start_time', 'planned_end_time', 'shift_hours', 'actual_hours'].map((k) => (
                                <td key={k} className="px-3 py-2 text-[rgba(234,240,255,0.85)] whitespace-nowrap">
                                  {String(r?.[k] ?? '')}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    </SupervisorTableSection>
                  </Card>
                  );
                })}
              </>
            )}
          </div>
        )}

        {tab === 'unassigned' && (
          <div className="space-y-4">
            {!datesUsed.length ? (
              <Card className="p-6 text-sm text-[rgba(234,240,255,0.72)]">حلّل ملفات الشفتات أولاً.</Card>
            ) : (
              <>
                <Card className="p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <p className="text-sm text-[#EAF0FF] font-medium">فلترة بالمشرف (Admin فقط)</p>
                    <select
                      value={supervisorFilter}
                      onChange={(e) => setSupervisorFilter(e.target.value)}
                      className="w-full sm:w-[320px] rounded-lg border border-[rgba(255,255,255,0.12)] bg-[rgba(0,0,0,0.25)] px-3 py-2 text-sm text-[#EAF0FF]"
                    >
                      <option value="">الكل</option>
                      {(displayReports.supervisorOptions || []).map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </Card>

                {datesUsed.map((d) => {
                  const allRows = displayReports.unassignedRowsByDate?.[d] || [];
                  const rows = supervisorFilter
                    ? allRows.filter((r: any) => String(r?.supervisors || '').trim() === supervisorFilter)
                    : allRows;
                  if (!rows.length) return null;
                  return (
                    <Card key={d} className="overflow-hidden">
                    <div className="px-4 py-3 border-b border-[rgba(255,255,255,0.08)] text-sm text-[#EAF0FF] font-medium">
                      غير الحاجزين بتاريخ {d} ({rows.length})
                    </div>
                    <SupervisorTableSection
                      fileNameBase={`shifts-unassigned-${safeFilePart(d)}`}
                      sheetName="unassigned"
                      exportDisabled={rows.length === 0}
                      getExportRows={() => shiftsRowsToSheetRows(rows, SHIFT_UNASSIGNED_KEYS)}
                      className="px-3 pb-3"
                    >
                    <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                      <table className="min-w-full text-sm">
                        <thead className="sticky top-0 bg-[rgba(15,18,28,0.98)]">
                          <tr className="text-[#EAF0FF]">
                            {['employee_id', 'employee_name', 'contract_name', 'city', 'supervisors'].map((h) => (
                              <th key={h} className="px-3 py-2 text-right border-b border-[rgba(255,255,255,0.1)] whitespace-nowrap">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r: any, i: number) => (
                            <tr key={i} className="border-b border-[rgba(255,255,255,0.06)] hover:bg-[rgba(0,245,255,0.05)]">
                              {['employee_id', 'employee_name', 'contract_name', 'city', 'supervisors'].map((k) => (
                                <td key={k} className="px-3 py-2 text-[rgba(234,240,255,0.85)] whitespace-nowrap">
                                  {String(r?.[k] ?? '')}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    </SupervisorTableSection>
                  </Card>
                  );
                })}
              </>
            )}
          </div>
        )}

        {tab === 'supervisors' && (
          <div className="space-y-4">
            {!datesUsed.length ? (
              <Card className="p-6 text-sm text-[rgba(234,240,255,0.72)]">حلّل ملفات الشفتات أولاً.</Card>
            ) : (
              <>
                {activeScope === 'all' ? (
                  <Card className="p-4 text-sm text-[rgba(234,240,255,0.72)]">
                    اختر يوم من “نظرة عامة” (اختيار يوم العرض) ثم ارجع هنا لعرض تبويبات المشرفين لهذا اليوم.
                  </Card>
                ) : null}

                {/* Admin summary table (per selected day) */}
                {activeScope !== 'all' && (displayReports.supervisorSummaryByDate?.[activeScope]?.length || 0) > 0 ? (
                  <Card className="overflow-hidden">
                    <div className="px-4 py-3 border-b border-[rgba(255,255,255,0.08)] text-sm text-[#EAF0FF] font-medium">
                      ملخص حسب المشرف — {activeScope}
                    </div>
                    <p className="px-4 text-sm">الأعمدة القديمة للحاجزين مبنية على يوم بداية الشفت. أعمدة الريفيو تحسب الجزء داخل اليوم، بما فيه شفت بدأ قبل منتصف الليل.</p>
                    {ridersWithoutSupervisor && ridersWithoutSupervisor.total > 0 && (
                      <p role="alert" className="mx-4 my-3 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100">
                        {ridersWithoutSupervisor.total} طيارًا في HQ غير ظاهرين في تفصيل المشرفين. منهم {ridersWithoutSupervisor.booked} حاجز و{ridersWithoutSupervisor.actualHours.toFixed(2)} ساعة تنفيذ.{' '}
                        {riderStatusLoad === 'ready' && terminationLoad === 'ready' ? (
                          <>بعد المطابقة بالكود: {ridersWithoutSupervisor.terminated} مُقال، {ridersWithoutSupervisor.suspended} موقوف مؤقتًا، {ridersWithoutSupervisor.active} نشط ({ridersWithoutSupervisor.activeWithSupervisor} منهم لهم مشرف غير ظاهر في HQ)، و{ridersWithoutSupervisor.unresolved} يحتاج مراجعة لأن بيانات الحالة غير مكتملة.</>
                        ) : (
                          <span className="text-amber-200">
                            {riderStatusLoad === 'error' || terminationLoad === 'error'
                              ? 'تعذر تحميل مصدر حالة الطيارين أو طلبات الإقالة؛ أعد تحميل الصفحة قبل اعتماد التصنيف.'
                              : 'جاري تحميل بيانات حالة الطيارين وطلبات الإقالة؛ لن يظهر التصنيف قبل اكتمال المصدرين.'}
                          </span>
                        )}
                      </p>
                    )}
                    <SupervisorTableSection
                      fileNameBase={`shifts-supervisor-summary-${safeFilePart(activeScope)}`}
                      sheetName="summary"
                      getExportRows={() =>
                        (displayReports.supervisorSummaryByDate?.[activeScope] || []).map((r: any) => ({
                          المشرف: String(r.supervisor),
                          التاريخ: activeScope,
                          الإجمالي: String(r.total),
                          الحاجزين: String(r.booked),
                          'غير الحاجزين': String(r.notBooked),
                          'نسبة الحاجزين': `${Number(r.pct || 0).toFixed(1)}%`,
                          'إجمالي ساعات الحاجزين': Number(r.totalBookedHours || 0).toFixed(2),
                          'حاجزون في اليوم': String(reviewBySupervisor(activeScope,String(r.supervisor))?.booked ?? '—'),
                          'اشتغل Evaluated': String(reviewBySupervisor(activeScope,String(r.supervisor))?.evaluated ?? '—'),
                          'Published': String(reviewBySupervisor(activeScope,String(r.supervisor))?.published ?? '—'),
                          'لسه هيفتح': String(reviewBySupervisor(activeScope,String(r.supervisor))?.future ?? '—'),
                          'غياب طيارين': String(reviewBySupervisor(activeScope,String(r.supervisor))?.noShow ?? '—'),
                          'شفتات غياب': String(reviewBySupervisor(activeScope,String(r.supervisor))?.noShowShifts ?? '—'),
                          'ساعات منفذة': reviewBySupervisor(activeScope,String(r.supervisor))?.actual.toFixed(2) ?? '—' }))
                      }
                      exportDisabled={
                        !(displayReports.supervisorSummaryByDate?.[activeScope]?.length)
                      }
                      className="px-3 pb-3"
                    >
                    <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                      <table className="min-w-full text-sm">
                        <thead className="sticky top-0 bg-[rgba(15,18,28,0.98)]">
                          <tr className="text-[#EAF0FF]">
                            {['المشرف', 'التاريخ', 'الإجمالي', 'الحاجزين ببداية اليوم', 'غير الحاجزين ببداية اليوم', 'نسبة الحاجزين', 'ساعات الحجز داخل اليوم', 'حاجزون داخل اليوم', 'اشتغل Evaluated', 'Published', 'لسه هيفتح', 'غياب طيارين', 'شفتات غياب', 'ساعات منفذة'].map((h) => (
                              <th key={h} className="px-3 py-2 text-right border-b border-[rgba(255,255,255,0.1)] whitespace-nowrap">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {(displayReports.supervisorSummaryByDate?.[activeScope] || []).map((r: any, i: number) => (
                            <tr key={i} className="border-b border-[rgba(255,255,255,0.06)] hover:bg-[rgba(0,245,255,0.05)]">
                              <td className="px-3 py-2 text-[rgba(234,240,255,0.9)] font-medium">{String(r.supervisor)}</td>
                              <td className="px-3 py-2 text-[rgba(234,240,255,0.85)]">{activeScope}</td>
                              <td className="px-3 py-2 text-[rgba(234,240,255,0.85)]">{String(r.total)}</td>
                              <td className="px-3 py-2 text-[rgba(234,240,255,0.85)]">{String(r.booked)}</td>
                              <td className="px-3 py-2 text-[rgba(234,240,255,0.85)]">{String(r.notBooked)}</td>
                              <td className="px-3 py-2 text-[rgba(234,240,255,0.85)]">{`${Number(r.pct || 0).toFixed(1)}%`}</td>
                              <td className="px-3 py-2 text-[rgba(234,240,255,0.85)]">{Number(r.totalBookedHours || 0).toFixed(2)}</td>
                              {[reviewBySupervisor(activeScope,String(r.supervisor))?.booked,reviewBySupervisor(activeScope,String(r.supervisor))?.evaluated,reviewBySupervisor(activeScope,String(r.supervisor))?.published,reviewBySupervisor(activeScope,String(r.supervisor))?.future,reviewBySupervisor(activeScope,String(r.supervisor))?.noShow,reviewBySupervisor(activeScope,String(r.supervisor))?.noShowShifts,reviewBySupervisor(activeScope,String(r.supervisor))?.actual.toFixed(2)].map((v,j)=><td key={j} className="px-3 py-2">{v ?? '—'}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    </SupervisorTableSection>
                  </Card>
                ) : null}

                {/* Tabs per supervisor: show assigned/unassigned tables for that supervisor and active day */}
                {activeScope !== 'all' ? (
                  <Card className="p-4 space-y-3">
                    <p className="text-sm text-[#EAF0FF] font-medium">تفاصيل المشرفين — {activeScope}</p>
                    <Tabs
                      items={(displayReports.supervisorOptions || []).map((s) => ({ value: s, label: s }))}
                      value={supervisorFilter || (displayReports.supervisorOptions?.[0] || '')}
                      onChange={(v) => setSupervisorFilter(v)}
                      className="flex flex-wrap w-full sm:w-auto"
                    />

                    {(() => {
                      const sup = supervisorFilter || (displayReports.supervisorOptions?.[0] || '');
                      if (!sup) return null;
                      const assignedAll = displayReports.assignedRowsByDate?.[activeScope] || [];
                      const unassignedAll = displayReports.unassignedRowsByDate?.[activeScope] || [];
                      const supervisorHours = new Map((displayReports.reviewHoursByDate?.[activeScope]?.rows || []).map(r=>[r.employee_id,r]));
                      const review = displayReports.reviewHoursByDate?.[activeScope];
                      const supervisorReview = (review?.rows || []).filter(r=>r.supervisor.trim()===sup);
                      const nameById = new Map([...assignedAll,...unassignedAll].map((r:any)=>[String(r.employee_id),String(r.employee_name || '')]));
                      const assigned = assignedAll.filter((r: any) => String(r?.supervisors || '').trim() === sup).map((r:any)=>({...r,shift_hours:supervisorHours.get(String(r.employee_id))?.booked_hours?.toFixed(2) ?? '—',actual_hours:supervisorHours.get(String(r.employee_id))?.actual_hours?.toFixed(2) ?? '—'}));
                      const unassigned = unassignedAll.filter((r: any) => String(r?.supervisors || '').trim() === sup);
                      const total = assigned.length + unassigned.length;
                      const pct = total > 0 ? (assigned.length / total) * 100 : 0;
                      return (
                        <div className="space-y-4">
                          {review?.supported ? <div className="rounded-lg border border-white/20 p-4 text-sm space-y-2">
                            <p>حجز صالح {supervisorReview.filter(r=>r.sessions>0).length} طيار • اشتغل Evaluated {supervisorReview.filter(r=>r.evaluated_sessions>0).length} • لسه هيفتح {supervisorReview.filter(r=>r.future_sessions>0).length} • لديه Published لم يُقيَّم {supervisorReview.filter(r=>r.published_sessions>0).length}</p>
                            <p>غياب No-Show {supervisorReview.filter(r=>r.no_show_sessions>0).length} طيار في {supervisorReview.reduce((n,r)=>n+r.no_show_sessions,0)} شفت • حجز {supervisorReview.reduce((n,r)=>n+r.booked_hours,0).toFixed(2)} ساعة • تنفيذ {supervisorReview.reduce((n,r)=>n+r.actual_hours,0).toFixed(2)} ساعة</p>
                            <p>قد يظهر الطيار في أكثر من فئة عندما يكون لديه عدة شفتات. الشفت العابر لليوم محسوب بقدر الجزء داخل اليوم.</p>
                            <SupervisorTableSection
                              title="تفاصيل ساعات الطيارين"
                              fileNameBase={`shifts-review-${safeFilePart(activeScope)}-${safeFilePart(sup)}`}
                              sheetName="review"
                              exportDisabled={supervisorReview.length === 0}
                              getExportRows={() => supervisorReview.map(r=>({
                                'الكود':r.employee_id, 'الطيار':nameById.get(r.employee_id)||'—',
                                'حجز ساعة':r.booked_hours, 'تنفيذ ساعة':r.actual_hours,
                                'ساعات مخططة متبقية':r.remaining_booked_hours,
                                'شفتات مستقبلية':r.future_sessions, 'أقرب شفت':r.next_published_start||'—',
                                'Evaluated':r.evaluated_sessions, 'Published':r.published_sessions, 'No-Show':r.no_show_sessions,
                              }))}
                            >
                              <div className="overflow-auto max-h-80"><table className="w-full text-right"><thead><tr>{['الكود','الطيار','حجز ساعة','تنفيذ ساعة','متبقي ساعة','شفتات مستقبلية','أقرب شفت','Evaluated','Published','No-Show'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{supervisorReview.map(r=><tr key={r.employee_id} className="border-t border-white/10">{[r.employee_id,nameById.get(r.employee_id)||'—',r.booked_hours.toFixed(2),r.actual_hours.toFixed(2),r.remaining_booked_hours.toFixed(2),r.future_sessions,r.next_published_start||'—',r.evaluated_sessions,r.published_sessions,r.no_show_sessions].map((v,i)=><td key={i} className="p-2">{v}</td>)}</tr>)}</tbody></table></div>
                            </SupervisorTableSection>
                          </div> : <p role="alert">تفاصيل الريفيو غير متاحة لعدم اكتمال الأعمدة المطلوبة.</p>}
                          <div className="grid gap-3 sm:grid-cols-4">
                            <Card className="p-4">
                              <p className="text-xs text-[rgba(234,240,255,0.55)]">إجمالي الرايدرز</p>
                              <p className="text-2xl font-bold text-[#EAF0FF]">{total}</p>
                            </Card>
                            <Card className="p-4">
                              <p className="text-xs text-[rgba(234,240,255,0.55)]">حاجز حسب يوم بداية الشفت</p>
                              <p className="text-2xl font-bold text-[#EAF0FF]">{assigned.length}</p>
                            </Card>
                            <Card className="p-4">
                              <p className="text-xs text-[rgba(234,240,255,0.55)]">غير حاجز حسب يوم بداية الشفت</p>
                              <p className="text-2xl font-bold text-[#EAF0FF]">{unassigned.length}</p>
                            </Card>
                            <Card className="p-4">
                              <p className="text-xs text-[rgba(234,240,255,0.55)]">نسبة الحاجزين</p>
                              <p className="text-2xl font-bold text-[#EAF0FF]">{`${pct.toFixed(1)}%`}</p>
                            </Card>
                          </div>

                          <div className="grid gap-4 lg:grid-cols-2">
                            <div className="overflow-hidden rounded-lg border border-[rgba(255,255,255,0.10)]">
                              <div className="px-3 py-2 text-sm text-[#EAF0FF] border-b border-[rgba(255,255,255,0.08)]">
                                ✅ الرايدرز الحاجزين حسب يوم بداية الشفت ({assigned.length})
                              </div>
                              <SupervisorTableSection
                                fileNameBase={`shifts-detail-${safeFilePart(activeScope)}-${safeFilePart(sup)}-booked`}
                                sheetName="booked"
                                exportDisabled={assigned.length === 0}
                                getExportRows={() => shiftsRowsToSheetRows(assigned, SHIFT_SUP_BOOKED_KEYS)}
                                className="px-2 pb-2"
                              >
                              <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                                <table className="min-w-full text-sm">
                                  <thead className="sticky top-0 bg-[rgba(15,18,28,0.98)]">
                                    <tr className="text-[#EAF0FF]">
                                      {['employee_id', 'employee_name', 'city', 'contract_name', 'planned_start_time', 'planned_end_time', 'shift_hours', 'actual_hours'].map(
                                        (h) => (
                                          <th key={h} className="px-3 py-2 text-right border-b border-[rgba(255,255,255,0.1)] whitespace-nowrap">
                                            {h}
                                          </th>
                                        )
                                      )}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {assigned.map((r: any, i: number) => (
                                      <tr key={i} className="border-b border-[rgba(255,255,255,0.06)] hover:bg-[rgba(0,245,255,0.05)]">
                                        {['employee_id', 'employee_name', 'city', 'contract_name', 'planned_start_time', 'planned_end_time', 'shift_hours', 'actual_hours'].map((k) => (
                                          <td key={k} className="px-3 py-2 text-[rgba(234,240,255,0.85)] whitespace-nowrap">
                                            {String(r?.[k] ?? '')}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                              </SupervisorTableSection>
                            </div>

                            <div className="overflow-hidden rounded-lg border border-[rgba(255,255,255,0.10)]">
                              <div className="px-3 py-2 text-sm text-[#EAF0FF] border-b border-[rgba(255,255,255,0.08)]">
                                ❌ الرايدرز غير الحاجزين حسب يوم بداية الشفت ({unassigned.length})
                              </div>
                              <SupervisorTableSection
                                fileNameBase={`shifts-detail-${safeFilePart(activeScope)}-${safeFilePart(sup)}-unassigned`}
                                sheetName="unassigned"
                                exportDisabled={unassigned.length === 0}
                                getExportRows={() => shiftsRowsToSheetRows(unassigned, SHIFT_SUP_UNASSIGNED_KEYS)}
                                className="px-2 pb-2"
                              >
                              <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                                <table className="min-w-full text-sm">
                                  <thead className="sticky top-0 bg-[rgba(15,18,28,0.98)]">
                                    <tr className="text-[#EAF0FF]">
                                      {['employee_id', 'employee_name', 'city', 'contract_name'].map((h) => (
                                        <th key={h} className="px-3 py-2 text-right border-b border-[rgba(255,255,255,0.1)] whitespace-nowrap">
                                          {h}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {unassigned.map((r: any, i: number) => (
                                      <tr key={i} className="border-b border-[rgba(255,255,255,0.06)] hover:bg-[rgba(0,245,255,0.05)]">
                                        {['employee_id', 'employee_name', 'city', 'contract_name'].map((k) => (
                                          <td key={k} className="px-3 py-2 text-[rgba(234,240,255,0.85)] whitespace-nowrap">
                                            {String(r?.[k] ?? '')}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                              </SupervisorTableSection>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </Card>
                ) : null}
              </>
            )}
          </div>
        )}
      </div>
    </Layout>
  );
}
