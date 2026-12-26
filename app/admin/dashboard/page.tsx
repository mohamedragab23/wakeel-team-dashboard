'use client';

import { authFetch } from '@/lib/authFetch';
import { useEffect, useState } from 'react';
import Layout from '@/components/Layout';
import { useQuery } from '@tanstack/react-query';
import RecruitmentAdminDashboardSection from '@/components/recruitment/RecruitmentAdminDashboardSection';
import Link from 'next/link';
import { canonicalZoneName, ZONE_OPTIONS } from '@/lib/zones';

interface Stats {
  totalSupervisors: number;
  totalRiders: number;
  activeRiders: number;
}

export default function AdminDashboardPage() {
  const [stats, setStats] = useState<Stats>({
    totalSupervisors: 0,
    totalRiders: 0,
    activeRiders: 0 });

  const { data: supervisorsData, isLoading: supervisorsLoading, isError: supervisorsFailed } = useQuery({
    queryKey: ['admin', 'supervisors'],
    queryFn: async () => {
      const res = await authFetch('/api/admin/supervisors');
      const data = await res.json();
      if (!res.ok || !data.success || !Array.isArray(data.data)) throw Error('تعذر تحميل المشرفين');
      return data.data;
    },
    staleTime: 10 * 60 * 1000, // 10 minutes (optimized for mobile)
    gcTime: 30 * 60 * 1000, // 30 minutes
    refetchOnMount: false,
    refetchOnWindowFocus: false });

  const { data: ridersData, isLoading: ridersLoading, isError: ridersFailed } = useQuery({
    queryKey: ['admin', 'riders'],
    queryFn: async () => {
      const res = await authFetch('/api/admin/riders');
      const data = await res.json();
      if (!res.ok || !data.success || !Array.isArray(data.data)) throw Error('تعذر تحميل الطيارين');
      return data.data;
    },
    staleTime: 10 * 60 * 1000, // 10 minutes (optimized for mobile)
    gcTime: 30 * 60 * 1000, // 30 minutes
    refetchOnMount: false,
    refetchOnWindowFocus: false });

  const { data: assignmentRequestsData, isError: assignmentRequestsDataFailed } = useQuery({
    queryKey: ['assignment-requests', 'pending'],
    queryFn: async () => {
      const res = await authFetch('/api/assignment-requests?status=pending');
      const data = await res.json();
      if (!data.success) throw Error('تعذر التحميل');
      return data.data;
    },
    staleTime: 2 * 60 * 1000, // 2 minutes - refresh more often for requests
    gcTime: 10 * 60 * 1000 });

  const { data: terminationRequestsData, isError: terminationRequestsDataFailed } = useQuery({
    queryKey: ['termination-requests', 'pending'],
    queryFn: async () => {
      const res = await authFetch('/api/termination-requests?status=pending');
      const data = await res.json();
      if (!data.success) throw Error('تعذر التحميل');
      return data.data;
    },
    staleTime: 2 * 60 * 1000, // 2 minutes
    gcTime: 10 * 60 * 1000 });

  const { data: equipmentDeliveriesPending, isError: equipmentDeliveriesPendingFailed } = useQuery({
    queryKey: ['equipment-deliveries', 'pending', 'dashboard'],
    queryFn: async () => {
      const res = await authFetch('/api/equipment-deliveries?status=pending');
      const data = await res.json();
      if (!data.success) throw Error('تعذر التحميل');
      return data.data as unknown[];
    },
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: true,
    refetchInterval: 2 * 60 * 1000,
    retry: false });

  const { data: equipmentReturnsPending, isError: equipmentReturnsPendingFailed } = useQuery({
    queryKey: ['equipment-returns', 'pending', 'dashboard'],
    queryFn: async () => {
      const res = await authFetch('/api/equipment-returns?status=pending');
      const data = await res.json();
      if (!data.success) throw Error('تعذر التحميل');
      return data.data as unknown[];
    },
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: true,
    refetchInterval: 2 * 60 * 1000,
    retry: false });

  const { data: deductionsImportLog, isError: deductionsImportLogFailed } = useQuery({
    queryKey: ['deductions-import-log', 'dashboard'],
    queryFn: async () => {
      const res = await authFetch('/api/admin/deductions-import-log?limit=10');
      const data = await res.json();
      if (!data.success) throw Error('تعذر التحميل');
      return data.data as {
        at: string;
        supervisorCode: string;
        supervisorName: string;
        cycle: string;
        month: string;
        year: string;
        rowCount: number;
      }[];
    },
    staleTime: 60 * 1000,
    refetchOnWindowFocus: true,
    refetchInterval: 90 * 1000 });

  useEffect(() => {
    if (supervisorsData && ridersData) {
      const activeRiders = ridersData.filter((r: any) => r.status === 'نشط' || !r.status).length;

      setStats({
        totalSupervisors: supervisorsData.length,
        totalRiders: ridersData.length,
        activeRiders });
    }
  }, [supervisorsData, ridersData]);

  const statsLoading = supervisorsLoading || ridersLoading;
  const staffingDataFailed = supervisorsFailed || ridersFailed;

  const statCards = [
    {
      label: 'إجمالي المشرفين',
      value: stats.totalSupervisors,
      icon: '👔',
      color: 'bg-blue-500' },
    {
      label: 'إجمالي المناديب',
      value: stats.totalRiders,
      icon: '👥',
      color: 'bg-green-500' },
    {
      label: 'المناديب النشطين',
      value: stats.activeRiders,
      icon: '✅',
      color: 'bg-purple-500' },
  ];

  // Staffing coverage is intentionally calculated from the admin roster data.
  // It is not presented as live Rooster presence; that feed is separately
  // configured per Rooster city and may cover fewer zones than the roster.
  const zoneCoverage = ZONE_OPTIONS.map((zone) => {
    const zoneSupervisors = (supervisorsData ?? []).filter(
      (row: any) => canonicalZoneName(row.region) === zone
    );
    const zoneRiders = (ridersData ?? []).filter(
      (row: any) => canonicalZoneName(row.region) === zone
    );
    const active = zoneRiders.filter((row: any) => row.status === 'نشط' || !row.status).length;
    return { zone, supervisors: zoneSupervisors.length, riders: zoneRiders.length, active };
  });
  const unassignedRiders = (ridersData ?? []).filter(
    (row: any) => !String(row.supervisorCode ?? '').trim()
  ).length;
  const unlistedZoneRiders = (ridersData ?? []).filter(
    (row: any) => !ZONE_OPTIONS.includes(canonicalZoneName(row.region) as (typeof ZONE_OPTIONS)[number])
  ).length;

  return (
    <Layout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-semibold text-[#EAF0FF] mb-2">لوحة تحكم المدير</h1>
          <p className="text-[rgba(234,240,255,0.70)]">نظرة عامة على النظام</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {statCards.map((stat, index) => (
            <div key={index} className="bg-white rounded-xl shadow-sm p-6 border border-gray-100 text-[#1e1e2f]">
              <div className="flex items-center justify-between mb-4">
                <div className={`${stat.color} p-3 rounded-lg text-white text-2xl`}>{stat.icon}</div>
              </div>
              <h3 className="text-gray-600 text-sm mb-1">{stat.label}</h3>
              {statsLoading ? (
                <div className="h-8 w-16 bg-gray-200 rounded animate-pulse" />
              ) : staffingDataFailed ? (
                <p className="text-lg font-semibold text-amber-700">غير متاح</p>
              ) : (
                <p className="text-2xl font-bold text-gray-800">{stat.value}</p>
              )}
            </div>
          ))}
        </div>

        <section className="rounded-xl border border-cyan-900/40 bg-[#101923] p-5 text-[#EAF0FF]">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">تغطية التشغيل حسب الزون</h2>
              <p className="mt-1 text-sm text-slate-400">
                أعداد المشرفين والطيارين المسجلين وحالة النشاط من سجل الإدارة، وليست حالة Rooster اللحظية.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-lg bg-slate-800 px-3 py-2">طيارون بدون مشرف: <b>{statsLoading ? '…' : unassignedRiders}</b></span>
              <span className="rounded-lg bg-slate-800 px-3 py-2">زون غير مصنف: <b>{statsLoading ? '…' : unlistedZoneRiders}</b></span>
            </div>
          </div>
          {staffingDataFailed ? (
            <div role="alert" className="rounded-lg border border-amber-700/40 bg-amber-950/30 p-4 text-amber-200">
              تعذر تحميل سجل الطيارين أو المشرفين؛ أخفينا ملخص الزونات حتى لا تظهر أعداد صفرية مضللة.
            </div>
          ) : statsLoading ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {ZONE_OPTIONS.map((zone) => <div key={zone} className="h-24 animate-pulse rounded-lg bg-slate-800" />)}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {zoneCoverage.map((row) => (
                <article key={row.zone} className="rounded-lg border border-white/10 bg-[#151e29] p-4">
                  <h3 className="font-semibold">{row.zone}</h3>
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
                    <div><b className="block text-lg text-cyan-300">{row.riders}</b><span className="text-slate-400">طيار</span></div>
                    <div><b className="block text-lg text-emerald-300">{row.active}</b><span className="text-slate-400">نشط بالسجل</span></div>
                    <div><b className="block text-lg text-violet-300">{row.supervisors}</b><span className="text-slate-400">مشرف</span></div>
                  </div>
                </article>
              ))}
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-4 text-sm">
            <Link href="/admin/strategic-ops" className="text-cyan-300 hover:underline">مركز العمليات والتحليل لكل الزونات ←</Link>
            <Link href="/shifts" className="text-cyan-300 hover:underline">الحجز والتنفيذ وساعات الشفتات ←</Link>
            <Link href="/live-riders" className="text-cyan-300 hover:underline">حالة الطيارين المباشرة ←</Link>
            <Link href="/ticketing/admin" className="text-cyan-300 hover:underline">متابعة التذاكر والتصعيدات ←</Link>
          </div>
        </section>

        {(assignmentRequestsDataFailed || terminationRequestsDataFailed || equipmentDeliveriesPendingFailed || equipmentReturnsPendingFailed || deductionsImportLogFailed) && <div role="alert" className="rounded bg-amber-100 text-amber-950 p-3">
          تعذر تحديث بعض الطلبات. لا تعتبر الأعداد الناقصة صفرًا.
          {[assignmentRequestsDataFailed && 'الإسناد',terminationRequestsDataFailed && 'الإنهاء',equipmentDeliveriesPendingFailed && 'التسليم',equipmentReturnsPendingFailed && 'الاسترجاع',deductionsImportLogFailed && 'الخصومات'].filter(Boolean).join(' • ')}
        </div>}
        {(assignmentRequestsData?.length > 0 ||
          terminationRequestsData?.length > 0 ||
          (equipmentDeliveriesPending?.length ?? 0) > 0 ||
          (equipmentReturnsPending?.length ?? 0) > 0) && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-4">
            <h3 className="text-lg font-semibold text-yellow-800 mb-3">⚠️ طلبات تحتاج إلى مراجعة</h3>
            <div className="space-y-2">
              {equipmentDeliveriesPending && equipmentDeliveriesPending.length > 0 && (
                <a
                  href="/admin/equipment-requests"
                  className="block p-3 bg-white hover:bg-yellow-100 rounded-lg transition-colors border border-yellow-200"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-yellow-800">طلبات تسليم المعدات</div>
                      <div className="text-sm text-yellow-600">
                        {equipmentDeliveriesPending.length} طلب قيد الانتظار
                      </div>
                    </div>
                    <div className="bg-yellow-500 text-white rounded-full w-8 h-8 flex items-center justify-center font-bold">
                      {equipmentDeliveriesPending.length}
                    </div>
                  </div>
                </a>
              )}
              {equipmentReturnsPending && equipmentReturnsPending.length > 0 && (
                <a
                  href="/admin/equipment-requests"
                  className="block p-3 bg-white hover:bg-yellow-100 rounded-lg transition-colors border border-yellow-200"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-yellow-800">طلبات استرجاع المعدات</div>
                      <div className="text-sm text-yellow-600">
                        {equipmentReturnsPending.length} طلب قيد الانتظار
                      </div>
                    </div>
                    <div className="bg-yellow-500 text-white rounded-full w-8 h-8 flex items-center justify-center font-bold">
                      {equipmentReturnsPending.length}
                    </div>
                  </div>
                </a>
              )}
              {assignmentRequestsData && assignmentRequestsData.length > 0 && (
                <a
                  href="/admin/assignment-requests"
                  className="block p-3 bg-white hover:bg-yellow-100 rounded-lg transition-colors border border-yellow-200"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-yellow-800">طلبات التعيين</div>
                      <div className="text-sm text-yellow-600">
                        {assignmentRequestsData.length} طلب قيد الانتظار
                      </div>
                    </div>
                    <div className="bg-yellow-500 text-white rounded-full w-8 h-8 flex items-center justify-center font-bold">
                      {assignmentRequestsData.length}
                    </div>
                  </div>
                </a>
              )}
              {terminationRequestsData && terminationRequestsData.length > 0 && (
                <a
                  href="/admin/termination-requests"
                  className="block p-3 bg-white hover:bg-yellow-100 rounded-lg transition-colors border border-yellow-200"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-yellow-800">طلبات الإقالة</div>
                      <div className="text-sm text-yellow-600">
                        {terminationRequestsData.length} طلب قيد الانتظار
                      </div>
                    </div>
                    <div className="bg-yellow-500 text-white rounded-full w-8 h-8 flex items-center justify-center font-bold">
                      {terminationRequestsData.length}
                    </div>
                  </div>
                </a>
              )}
            </div>
          </div>
        )}

        {deductionsImportLog && deductionsImportLog.length > 0 && (
          <div className="bg-sky-50 border border-sky-200 rounded-xl p-4">
            <h3 className="text-lg font-semibold text-sky-900 mb-2">📑 آخر رفوعات ملف الاستقطاعات (Excel)</h3>
            <p className="text-sm text-sky-800 mb-3">
              تسجيل تلقائي عند رفع المشرفين؛ البيانات التفصيلية في ورقة «الاستقطاعات».
            </p>
            <ul className="space-y-2 text-sm text-sky-900">
              {deductionsImportLog.map((row, idx) => (
                <li key={idx} className="flex flex-wrap justify-between gap-2 border-b border-sky-100 pb-2">
                  <span>
                    {row.supervisorName} <span className="text-sky-600">({row.supervisorCode})</span>
                    {row.cycle !== '—' && (
                      <span className="block text-xs text-sky-700 mt-0.5">
                        الدورة {row.cycle} — {row.month} {row.year}
                      </span>
                    )}
                  </span>
                  <span>
                    {row.rowCount} صف —{' '}
                    <span className="text-xs text-sky-700">{row.at}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <RecruitmentAdminDashboardSection />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100 text-[#1e1e2f]">
            <h3 className="text-lg font-semibold text-gray-800 mb-4">إجراءات سريعة</h3>
            <div className="space-y-3">
              <a
                href="/admin/supervisors"
                className="block p-4 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
              >
                <div className="font-semibold text-blue-800">إدارة المشرفين</div>
                <div className="text-sm text-blue-600">إضافة أو تعديل المشرفين</div>
              </a>
              <a
                href="/admin/riders"
                className="block p-4 bg-green-50 hover:bg-green-100 rounded-lg transition-colors"
              >
                <div className="font-semibold text-green-800">إدارة المناديب</div>
                <div className="text-sm text-green-600">إضافة أو تعيين المناديب</div>
              </a>
              <a
                href="/admin/upload"
                className="block p-4 bg-purple-50 hover:bg-purple-100 rounded-lg transition-colors"
              >
                <div className="font-semibold text-purple-800">رفع الملفات</div>
                <div className="text-sm text-purple-600">رفع بيانات Excel</div>
              </a>
              <a
                href="/admin/debug"
                className="block p-4 bg-red-50 hover:bg-red-100 rounded-lg transition-colors border border-red-100"
              >
                <div className="font-semibold text-red-800">تهيئة النظام والتحقق</div>
                <div className="text-sm text-red-700">
                  تصفير بيانات التشغيل في Google Sheets (للمدير فقط) وفحص البيانات
                </div>
              </a>
            </div>
          </div>

          <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-100 text-[#1e1e2f]">
            <h3 className="text-lg font-semibold text-gray-800 mb-4">إحصائيات سريعة</h3>
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <span className="text-gray-600">متوسط المناديب لكل مشرف</span>
                <span className="font-semibold text-gray-800">
                  {stats.totalSupervisors > 0
                    ? (stats.totalRiders / stats.totalSupervisors).toFixed(1)
                    : 0}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-600">نسبة المناديب النشطين</span>
                <span className="font-semibold text-gray-800">
                  {stats.totalRiders > 0 ? ((stats.activeRiders / stats.totalRiders) * 100).toFixed(1) : 0}%
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
}

