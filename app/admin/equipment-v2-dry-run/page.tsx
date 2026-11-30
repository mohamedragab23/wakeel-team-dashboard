'use client';

import { useState } from 'react';
import Layout from '@/components/Layout';
import { authFetch } from '@/lib/authFetch';
import { useQuery } from '@tanstack/react-query';

/**
 * Equipment V2 — dry-run final sheet generation (Phase 3, flow 4).
 * Admin only. DRY-RUN ONLY: the sheet is produced for review, nothing is
 * posted or applied anywhere, and Financial Apply stays OFF.
 * Reachable at /admin/equipment-v2-dry-run (no menu link yet — menu wiring
 * touches existing files and needs Mohamed's approval first).
 */

type Cycle = { cycleId: string; cycleNumber: number; startDate: string; endDate: string };
type DryRunResult = {
  mode: 'dry-run';
  cycleId: string;
  sheet: {
    header: string[];
    rows: Array<[string, number, string, string]>;
    exceptions: Array<{ riderCode: string; reason: string }>;
    totals: { riderCount: number; grandTotal: number; byReason: Record<string, number> };
  };
  equipmentReport: {
    totalDuePiasters: number;
    lines: Array<{ riderCode: string; duePiasters: number }>;
    needsReview: Array<{ riderCode: string; reason: string }>;
  };
  declarationReviews: Array<{ riderCode: string; status: string; reason: string }>;
  generatedAtIso: string;
};

const inputCls =
  'w-full rounded-lg border border-[rgba(255,255,255,0.15)] bg-[rgba(255,255,255,0.05)] px-3 py-2 text-sm outline-none focus:border-[rgba(255,255,255,0.4)]';

export default function EquipmentV2DryRunPage() {
  const [cycleId, setCycleId] = useState('');
  const [result, setResult] = useState<DryRunResult | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cyclesQuery = useQuery({
    queryKey: ['equipment-v2-cycles'],
    queryFn: async (): Promise<Cycle[]> => {
      const res = await authFetch('/api/equipment-v2/dry-run-sheet');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'فشل تحميل الدورات');
      return data.cycles;
    },
    refetchOnWindowFocus: false,
  });

  async function generate() {
    setError(null);
    setResult(null);
    setGenerating(true);
    try {
      const res = await authFetch('/api/equipment-v2/dry-run-sheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cycleId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'فشل توليد الشيت');
      setResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setGenerating(false);
    }
  }

  function downloadCsv() {
    if (!result) return;
    const lines = [
      result.sheet.header.join(','),
      ...result.sheet.rows.map((r) => [r[0], r[1], `"${r[2].replace(/"/g, '""')}"`, r[3]].join(',')),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `deductions-dry-run-${result.cycleId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Layout>
      <div className="max-w-[1200px] mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold">توليد شيت الاستقطاع — تجريبي (V2)</h1>
          <p className="text-sm text-[rgba(234,240,255,0.65)]">
            النظام يحسب قسط المعدات أوتوماتيك ويضيفه على خصومات المشرف ويطلع الشيت جاهز للمراجعة.
          </p>
        </div>

        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm font-bold">
          تجريبي فقط (Dry-run): لا يُنفَّذ أي خصم ولا يُكتب أي شيء في أي شيت. التطبيق المالي مقفول
          حتى دورتين تجريبيتين نضيفتين بأرقام مطابقة + مراجعة محمد كل دورة.
        </div>

        {cyclesQuery.isError && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">
            {(cyclesQuery.error as Error).message}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">{error}</div>
        )}

        <div className="flex gap-2 rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
          <select className={inputCls} value={cycleId} onChange={(e) => setCycleId(e.target.value)}>
            <option value="">اختر دورة القبض…</option>
            {cyclesQuery.data?.map((c) => (
              <option key={c.cycleId} value={c.cycleId}>
                دورة {c.cycleNumber} — {c.startDate} إلى {c.endDate}
              </option>
            ))}
          </select>
          <button
            onClick={generate}
            disabled={!cycleId || generating}
            className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white disabled:opacity-50 whitespace-nowrap"
          >
            {generating ? 'جارٍ التوليد…' : 'توليد تجريبي'}
          </button>
        </div>

        {result && (
          <>
            <div className="rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
              <div className="flex items-center justify-between mb-2">
                <h2 className="font-bold">الشيت النهائي — دورة {result.cycleId}</h2>
                <button onClick={downloadCsv} className="rounded-lg border border-[rgba(255,255,255,0.2)] px-3 py-1 text-sm">
                  تنزيل CSV للمراجعة
                </button>
              </div>
              <div className="grid grid-cols-3 gap-3 text-sm mb-3">
                <div><div className="text-[rgba(234,240,255,0.65)]">عدد الطيارين</div><div className="font-bold">{result.sheet.totals.riderCount}</div></div>
                <div><div className="text-[rgba(234,240,255,0.65)]">الإجمالي</div><div className="font-bold">{result.sheet.totals.grandTotal} جنيه</div></div>
                <div><div className="text-[rgba(234,240,255,0.65)]">الاستثناءات</div><div className="font-bold">{result.sheet.exceptions.length}</div></div>
              </div>
              {result.sheet.rows.length === 0 ? (
                <p className="text-sm text-[rgba(234,240,255,0.65)]">لا توجد صفوف في هذه الدورة.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-right text-[rgba(234,240,255,0.65)]">
                        <th className="py-1">ID</th>
                        <th className="py-1">Deduction</th>
                        <th className="py-1">Reason</th>
                        <th className="py-1">Contract</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.sheet.rows.map((r) => (
                        <tr key={r[0]} className="border-t border-[rgba(255,255,255,0.08)]">
                          <td className="py-1">{r[0]}</td>
                          <td className="py-1 font-bold">{r[1]}</td>
                          <td className="py-1">{r[2]}</td>
                          <td className="py-1">{r[3]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {Object.keys(result.sheet.totals.byReason).length > 0 && (
                <p className="text-sm mt-3">
                  الإجماليات حسب النوع:{' '}
                  {Object.entries(result.sheet.totals.byReason)
                    .map(([k, v]) => `${k}: ${v} جنيه`)
                    .join(' — ')}
                </p>
              )}
            </div>

            {result.sheet.exceptions.length > 0 && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
                <h3 className="font-bold mb-2">قائمة الاستثناءات — لم تُنتَج لهم صفوف</h3>
                <ul className="text-sm list-disc pr-5">
                  {result.sheet.exceptions.map((e, i) => (
                    <li key={i}>
                      {e.riderCode || '(بلا كود)'}: {e.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.equipmentReport.needsReview.length > 0 && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
                <h3 className="font-bold mb-2">طيارون لم يُجدولوا (يحتاجون مراجعة — لم يُحذفوا)</h3>
                <ul className="text-sm list-disc pr-5">
                  {result.equipmentReport.needsReview.map((n, i) => (
                    <li key={i}>
                      {n.riderCode}: {n.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.declarationReviews.length > 0 && (
              <div className="rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
                <h3 className="font-bold mb-2">مراجعة الإقرارات (لا تعديل تلقائي لأي رصيد)</h3>
                <ul className="text-sm list-disc pr-5">
                  {result.declarationReviews.map((r) => (
                    <li key={r.riderCode}>
                      {r.riderCode}: {r.status === 'matched' ? 'مطابق' : r.status === 'no_liability' ? 'لا توجد عهدة V2' : 'مخالف — بانتظار المراجعة المالية'} — {r.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </Layout>
  );
}
