'use client';

import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '@/lib/authFetch';

type StageCounts = {
  entered: number;
  directEntry: number;
  contacted: number;
  notContacted: number;
  awaitingContact: number;
  papersComplete: number;
  lecturesAttended: number;
  activated: number;
  working: number;
  appointmentsDone: null;
};

type BreakdownRow = StageCounts & { key: string; label: string };

type AwaitingRow = {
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

type FunnelData = {
  totals: StageCounts;
  eventTotals: Record<string, number>;
  byGirl: BreakdownRow[];
  byAd: BreakdownRow[];
  byGovernorate: BreakdownRow[];
  awaitingContact: AwaitingRow[];
  notRecorded: { key: string; labelAr: string; reasonAr: string }[];
  definitions: Record<string, string>;
  excludedUndated: number;
  excludedOrphanEvents: number;
  scope: { role: string; girlUserId?: string; governorate?: string };
  filter: Record<string, string | undefined>;
};

const STAGE_LABELS: [keyof StageCounts, string][] = [
  ['entered', 'دخلوا (عن طريق بنت)'],
  ['directEntry', 'دخول مباشر (من غير بنت)'],
  ['contacted', 'تواصل معاهم مسئول التعيينات'],
  ['notContacted', 'سُجل إنه لم يتواصل معاهم'],
  ['awaitingContact', 'لسه متتواصلش معاهم (تنبيه)'],
  ['papersComplete', 'الورق كامل'],
  ['lecturesAttended', 'حضروا المحاضرة'],
  ['activated', 'اتفعّلوا'],
  ['working', 'اشتغلوا فعلاً'],
];

function StageCards({ totals }: { totals: StageCounts }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
      {STAGE_LABELS.map(([key, label]) => (
        <div
          key={key}
          className={`rounded-xl border p-4 ${
            key === 'awaitingContact' && totals.awaitingContact > 0
              ? 'border-amber-500/50 bg-amber-500/10'
              : 'border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)]'
          }`}
        >
          <div className="text-2xl font-bold">{totals[key]}</div>
          <div className="text-xs text-[rgba(234,240,255,0.7)] mt-1">{label}</div>
        </div>
      ))}
      <div className="rounded-xl border border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)] p-4">
        <div className="text-2xl font-bold text-[rgba(234,240,255,0.5)]">—</div>
        <div className="text-xs text-[rgba(234,240,255,0.7)] mt-1">
          ميعاد المكتب تم (غير مسجل في السيستم)
        </div>
      </div>
    </div>
  );
}

function BreakdownTable({ title, rows }: { title: string; rows: BreakdownRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="mb-6">
      <h2 className="text-lg font-semibold mb-2">{title}</h2>
      <div className="overflow-x-auto rounded-xl border border-[rgba(255,255,255,0.10)]">
        <table className="w-full text-sm min-w-[760px]">
          <thead className="bg-[rgba(255,255,255,0.05)]">
            <tr>
              <th className="text-right py-2 px-3">الاسم</th>
              <th className="text-right py-2 px-3">دخلوا</th>
              <th className="text-right py-2 px-3">تواصل معاهم</th>
              <th className="text-right py-2 px-3">لم يتواصل</th>
              <th className="text-right py-2 px-3">لسه متتواصلش</th>
              <th className="text-right py-2 px-3">ورق كامل</th>
              <th className="text-right py-2 px-3">حضروا</th>
              <th className="text-right py-2 px-3">اتفعّلوا</th>
              <th className="text-right py-2 px-3">اشتغلوا</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[rgba(255,255,255,0.06)]">
            {rows.map((r) => (
              <tr key={r.key} className="hover:bg-[rgba(255,255,255,0.03)]">
                <td className="py-2 px-3 font-medium">{r.label}</td>
                <td className="py-2 px-3 tabular-nums">{r.entered}</td>
                <td className="py-2 px-3 tabular-nums">{r.contacted}</td>
                <td className="py-2 px-3 tabular-nums">{r.notContacted}</td>
                <td className="py-2 px-3 tabular-nums">
                  {r.awaitingContact > 0 ? (
                    <span className="text-amber-300 font-semibold">{r.awaitingContact}</span>
                  ) : (
                    r.awaitingContact
                  )}
                </td>
                <td className="py-2 px-3 tabular-nums">{r.papersComplete}</td>
                <td className="py-2 px-3 tabular-nums">{r.lecturesAttended}</td>
                <td className="py-2 px-3 tabular-nums">{r.activated}</td>
                <td className="py-2 px-3 tabular-nums">{r.working}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Phase 4 — funnel dashboard (shared by the manager/admin page and the
 * girls' own-numbers page). Every number's definition is shown at the
 * bottom; the three things the system does NOT record are shown as an
 * explicit notice, never as zeros.
 */
export default function FunnelDashboard() {
  const [data, setData] = useState<FunnelData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [girlFilter, setGirlFilter] = useState('');
  const [adFilter, setAdFilter] = useState('');
  const [govFilter, setGovFilter] = useState('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const q = new URLSearchParams();
      if (girlFilter) q.set('girlUserId', girlFilter);
      if (adFilter) q.set('adId', adFilter);
      if (govFilter) q.set('governorate', govFilter);
      if (fromFilter) q.set('from', fromFilter);
      if (toFilter) q.set('to', toFilter);
      const res = await authFetch(`/api/recruitment-v2/funnel?${q.toString()}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل لوحة الفانل');
      setData(json.data as FunnelData);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }, [girlFilter, adFilter, govFilter, fromFilter, toFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const isGirl = data?.scope.role === 'advertising_girl';

  return (
    <div dir="rtl" className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold mb-2">
        {isGirl ? 'أرقامي — لوحة الفانل' : 'لوحة فانل التعيينات'}
      </h1>
      <p className="text-sm text-[rgba(234,240,255,0.7)] mb-6">
        {isGirl
          ? 'دي أرقامك انتي بس: المتقدمين اللي دخلتيهم، ووصلوا لفين في الدورة.'
          : 'من أول دخول المتقدم لحد ما يشتغل فعلاً — لكل بنت وكل إعلان وكل محافظة.'}
        {data?.scope.governorate ? ` — المحافظة: ${data.scope.governorate}` : ''}
      </p>

      <div className="flex flex-wrap gap-2 mb-6">
        {!isGirl && (
          <>
            <select
              value={girlFilter}
              onChange={(e) => setGirlFilter(e.target.value)}
              className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
              aria-label="بنت الإعلانات"
            >
              <option value="">كل البنات</option>
              {(data?.byGirl ?? []).map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
            <select
              value={govFilter}
              onChange={(e) => setGovFilter(e.target.value)}
              className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
              aria-label="المحافظة"
            >
              <option value="">كل المحافظات</option>
              {(data?.byGovernorate ?? []).map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          </>
        )}
        <select
          value={adFilter}
          onChange={(e) => setAdFilter(e.target.value)}
          className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
          aria-label="الإعلان"
        >
          <option value="">كل الإعلانات</option>
          {(data?.byAd ?? []).map((a) => (
            <option key={a.key} value={a.key}>
              {a.label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-sm">
          من
          <input
            type="date"
            value={fromFilter}
            onChange={(e) => setFromFilter(e.target.value)}
            className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
          />
        </label>
        <label className="flex items-center gap-1 text-sm">
          إلى
          <input
            type="date"
            value={toFilter}
            onChange={(e) => setToFilter(e.target.value)}
            className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
          />
        </label>
        <button
          onClick={() => {
            setGirlFilter('');
            setAdFilter('');
            setGovFilter('');
            setFromFilter('');
            setToFilter('');
          }}
          className="px-4 py-2 rounded-lg border border-[rgba(255,255,255,0.15)] text-sm"
        >
          مسح الفلاتر
        </button>
      </div>

      {loading && <p>جارٍ التحميل…</p>}
      {error && (
        <p className="bg-red-500/10 border border-red-500/40 text-red-200 rounded-lg px-4 py-3 mb-4 text-sm">
          {error}
        </p>
      )}

      {data && (
        <>
          <StageCards totals={data.totals} />

          <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl px-4 py-3 mb-6 text-sm">
            <p className="font-semibold text-amber-200 mb-1">أرقام مش بيسجلها السيستم (معروضة كده عشان متتفهمش غلط):</p>
            <ul className="list-disc pr-5 space-y-1 text-[rgba(234,240,255,0.85)]">
              {data.notRecorded.map((n) => (
                <li key={n.key}>
                  <span className="font-medium">{n.labelAr}:</span> {n.reasonAr}
                </li>
              ))}
            </ul>
          </div>

          {!isGirl && (
            <>
              <BreakdownTable title="حسب بنت الإعلانات" rows={data.byGirl} />
              <BreakdownTable title="حسب الإعلان" rows={data.byAd} />
              <BreakdownTable title="حسب المحافظة" rows={data.byGovernorate} />
            </>
          )}

          <div className="mb-6">
            <h2 className="text-lg font-semibold mb-2">
              ⚠️ دخلوا ولسه متتواصلش معاهم ({data.awaitingContact.length})
            </h2>
            <p className="text-sm text-[rgba(234,240,255,0.7)] mb-2">
              متقدمين دخلوا السيستم عن طريق بنت إعلانات ولسه مسئول التعيينات
              متواصلش معاهم خالص — دي مش مقياس لرد البنت على واتساب (الرد
              بيحصل قبل الإدخال ومش متسجل)، دي قايمة المتابعة المتأخرة.
            </p>
            {data.awaitingContact.length === 0 ? (
              <p className="text-sm text-[rgba(234,240,255,0.7)]">
                مفيش حد مستني تواصل حالياً — كل اللي دخلوا اتسجل عليهم تواصل.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-amber-500/30">
                <table className="w-full text-sm min-w-[640px]">
                  <thead className="bg-[rgba(255,255,255,0.05)]">
                    <tr>
                      <th className="text-right py-2 px-3">الاسم</th>
                      <th className="text-right py-2 px-3">التليفون</th>
                      <th className="text-right py-2 px-3">البنت</th>
                      <th className="text-right py-2 px-3">الإعلان</th>
                      <th className="text-right py-2 px-3">المحافظة</th>
                      <th className="text-right py-2 px-3">تاريخ الدخول</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(255,255,255,0.06)]">
                    {data.awaitingContact.map((r) => (
                      <tr key={r.candidateId} className="hover:bg-[rgba(255,255,255,0.03)]">
                        <td className="py-2 px-3 font-medium">{r.fullName}</td>
                        <td className="py-2 px-3 tabular-nums" dir="ltr">
                          {r.phone}
                        </td>
                        <td className="py-2 px-3">{r.girlName}</td>
                        <td className="py-2 px-3">{r.adTitle}</td>
                        <td className="py-2 px-3">{r.governorate}</td>
                        <td className="py-2 px-3 tabular-nums">{r.appliedDate || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)] p-4 text-sm">
            <p className="font-semibold mb-2">تعريف كل رقم:</p>
            <ul className="list-disc pr-5 space-y-1 text-[rgba(234,240,255,0.85)]">
              {Object.entries(data.definitions).map(([key, def]) => (
                <li key={key}>
                  <span className="font-medium">
                    {STAGE_LABELS.find(([k]) => k === key)?.[1] ?? key}:
                  </span>{' '}
                  {def}
                </li>
              ))}
            </ul>
            {data.excludedUndated > 0 && (
              <p className="mt-2 text-amber-200">
                ملحوظة: {data.excludedUndated} متقدم(ين) اتستبعدوا من العرض ده
                عشان مفيش تاريخ تقديم مسجل ليهم (appliedDate فاضي).
              </p>
            )}
            {data.excludedOrphanEvents > 0 && (
              <p className="mt-2 text-amber-200">
                ملحوظة: {data.excludedOrphanEvents} حدث (أحداث) اتستبعدوا عشان
                المتقدم بتاعهم مش ضمن المجموعة المعروضة.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
