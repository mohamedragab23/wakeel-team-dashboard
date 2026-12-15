'use client';

import { useState, type FormEvent } from 'react';
import Layout from '@/components/Layout';
import { authFetch } from '@/lib/authFetch';
import { useQuery } from '@tanstack/react-query';

/**
 * Equipment V2 — supervisor deductions + declaration (Phase 3, flow 3).
 * The supervisor enters HIS OWN deductions for HIS riders only, and
 * submits his final declaration. A declaration NEVER auto-adjusts a debt:
 * a mismatch goes to the review list for financial review.
 * Equipment installments are entered by the supervisor like other deductions.
 */

type Rider = { code: string; name: string; region?: string };
type Cycle = { cycleId: string; cycleNumber: number; startDate: string; endDate: string; status: string };
type Deduction = { deductionId: string; riderCode: string; cycleId: string; label: string; amountEgp: number };
type ReviewItem = {
  riderCode: string;
  status: 'matched' | 'mismatch_pending_review' | 'no_liability';
  reason: string;
};

type SupervisorData = {
  riders: Rider[];
  deductions: Deduction[];
  declarations: Array<{ declarationId: string; riderCode: string; cycleId: string; isFinal: boolean }>;
  reviews: ReviewItem[];
  cycles: Cycle[];
};

const inputCls =
  'w-full rounded-lg border border-[rgba(255,255,255,0.15)] bg-[rgba(255,255,255,0.05)] px-3 py-2 text-sm outline-none focus:border-[rgba(255,255,255,0.4)]';
const labelCls = 'block text-sm font-semibold mb-1';

export default function SupervisorEquipmentV2Page() {
  const [cycleId, setCycleId] = useState('');
  const [riderCode, setRiderCode] = useState('');
  const [rows, setRows] = useState<Array<{ label: string; amountEgp: string; note: string }>>([
    { label: 'سلفة', amountEgp: '', note: '' },
  ]);
  const [decl, setDecl] = useState({ debt: '', cash: '', deducted: '', remaining: '', isFinal: true });
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const dataQuery = useQuery({
    queryKey: ['equipment-v2-supervisor', cycleId],
    queryFn: async (): Promise<SupervisorData> => {
      const res = await authFetch(
        `/api/equipment-v2/supervisor-deductions${cycleId ? `?cycleId=${encodeURIComponent(cycleId)}` : ''}`,
      );
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'فشل تحميل البيانات');
      return data;
    },
    refetchOnWindowFocus: false,
  });

  const data = dataQuery.data;

  function setRow(i: number, patch: Partial<{ label: string; amountEgp: string; note: string }>) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSubmitting(true);
    try {
      const deductions = rows
        .filter((r) => r.amountEgp.trim() !== '')
        .map((r) => ({ label: r.label, amountEgp: Number(r.amountEgp), note: r.note }));
      const declaration =
        decl.debt.trim() !== '' || decl.cash.trim() !== '' || decl.deducted.trim() !== '' || decl.remaining.trim() !== ''
          ? {
              declaredDebtEgp: Number(decl.debt || 0),
              declaredCashPaidEgp: Number(decl.cash || 0),
              declaredAlreadyDeductedEgp: Number(decl.deducted || 0),
              declaredRemainingEgp: Number(decl.remaining || 0),
              isFinal: decl.isFinal,
            }
          : undefined;
      const res = await authFetch('/api/equipment-v2/supervisor-deductions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ riderCode, cycleId, deductions, declaration }),
      });
      const out = await res.json();
      if (!res.ok || !out.success) throw new Error(out.error || 'فشل الحفظ');
      setMessage({ ok: true, text: out.message || 'تم الحفظ' });
      setRows([{ label: 'سلفة', amountEgp: '', note: '' }]);
      setDecl({ debt: '', cash: '', deducted: '', remaining: '', isFinal: true });
      void dataQuery.refetch();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'حدث خطأ' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Layout>
      <div className="max-w-[1200px] mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold">الاستقطاعات وإقرارات المعدات</h1>
          <p className="text-sm text-[rgba(234,240,255,0.65)]">
            أدخل كل الاستقطاعات، بما فيها قسط المعدات، وإقرارك النهائي. الإقرار لا يعدّل أي
            مديونية تلقائياً — أي اختلاف يروح للمراجعة المالية.
          </p>
        </div>

        {dataQuery.isError && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">
            {(dataQuery.error as Error).message}
          </div>
        )}
        {message && (
          <div
            className={`rounded-xl border p-3 text-sm ${
              message.ok ? 'border-green-500/40 bg-green-500/10' : 'border-red-500/40 bg-red-500/10'
            }`}
          >
            {message.text}
          </div>
        )}

        <form onSubmit={submit} className="space-y-4 rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>دورة القبض *</label>
              <select className={inputCls} value={cycleId} onChange={(e) => setCycleId(e.target.value)} required>
                <option value="">اختر الدورة…</option>
                {data?.cycles.map((c) => (
                  <option key={c.cycleId} value={c.cycleId}>
                    دورة {c.cycleNumber} — {c.startDate} إلى {c.endDate} ({c.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>الطيار (من طياريك فقط) *</label>
              <select className={inputCls} value={riderCode} onChange={(e) => setRiderCode(e.target.value)} required>
                <option value="">اختر الطيار…</option>
                {data?.riders.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <h3 className="font-bold mb-2">الاستقطاعات</h3>
            {rows.map((row, i) => (
              <div key={i} className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-2">
                <select className={inputCls} value={row.label} onChange={(e) => setRow(i, { label: e.target.value })}>
                  <option value="سوالب سابقة">سوالب سابقة</option>
                  <option value="سلفة">سلفة</option>
                  <option value="خصم تشغيل">خصم تشغيل</option>
                  <option value="معدات">قسط معدات</option>
                </select>
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="المبلغ (جنيه)"
                  className={inputCls}
                  value={row.amountEgp}
                  onChange={(e) => setRow(i, { amountEgp: e.target.value })}
                />
                <input
                  placeholder="ملاحظة (اختياري)"
                  className={inputCls}
                  value={row.note}
                  onChange={(e) => setRow(i, { note: e.target.value })}
                />
              </div>
            ))}
            <button
              type="button"
              className="text-sm underline"
              onClick={() => setRows((prev) => [...prev, { label: 'سلفة', amountEgp: '', note: '' }])}
            >
              + إضافة خصم آخر
            </button>
          </div>

          <div>
            <h3 className="font-bold mb-2">إقرارك النهائي عن الطيار (جنيه)</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <div>
                <label className={labelCls}>المديونية</label>
                <input type="number" min={0} step={1} className={inputCls} value={decl.debt} onChange={(e) => setDecl({ ...decl, debt: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>المدفوع نقداً</label>
                <input type="number" min={0} step={1} className={inputCls} value={decl.cash} onChange={(e) => setDecl({ ...decl, cash: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>المخصوم من طلبات</label>
                <input type="number" min={0} step={1} className={inputCls} value={decl.deducted} onChange={(e) => setDecl({ ...decl, deducted: e.target.value })} />
              </div>
              <div>
                <label className={labelCls}>المتبقي</label>
                <input type="number" min={0} step={1} className={inputCls} value={decl.remaining} onChange={(e) => setDecl({ ...decl, remaining: e.target.value })} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm mt-2">
              <input type="checkbox" checked={decl.isFinal} onChange={(e) => setDecl({ ...decl, isFinal: e.target.checked })} />
              إقرار نهائي (يفضل ساري للدورات التالية حتى يأتي أحدث منه)
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting || !riderCode || !cycleId}
            className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {submitting ? 'جارٍ الحفظ…' : 'حفظ الخصومات والإقرار'}
          </button>
        </form>

        {cycleId && data && (
          <div className="rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
            <h3 className="font-bold mb-2">مراجعة الإقرارات للدورة</h3>
            {data.reviews.length === 0 ? (
              <p className="text-sm text-[rgba(234,240,255,0.65)]">لا توجد إقرارات نهائية لهذه الدورة بعد.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-right text-[rgba(234,240,255,0.65)]">
                    <th className="py-1">الطيار</th>
                    <th className="py-1">الحالة</th>
                    <th className="py-1">السبب</th>
                  </tr>
                </thead>
                <tbody>
                  {data.reviews.map((r) => (
                    <tr key={r.riderCode} className="border-t border-[rgba(255,255,255,0.08)]">
                      <td className="py-1">{r.riderCode}</td>
                      <td className="py-1">
                        {r.status === 'matched' ? 'مطابق للدفتر' : r.status === 'no_liability' ? 'لا توجد عهدة V2' : 'مخالف — بانتظار المراجعة المالية'}
                      </td>
                      <td className="py-1">{r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {data.deductions.length > 0 && (
              <>
                <h3 className="font-bold mt-4 mb-2">خصوماتك المسجلة للدورة</h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-right text-[rgba(234,240,255,0.65)]">
                      <th className="py-1">الطيار</th>
                      <th className="py-1">النوع</th>
                      <th className="py-1">المبلغ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.deductions.map((d) => (
                      <tr key={d.deductionId} className="border-t border-[rgba(255,255,255,0.08)]">
                        <td className="py-1">{d.riderCode}</td>
                        <td className="py-1">{d.label}</td>
                        <td className="py-1">{d.amountEgp} جنيه</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        )}
      </div>
    </Layout>
  );
}
