'use client';

import { useState } from 'react';
import Layout from '@/components/Layout';
import { authFetch } from '@/lib/authFetch';
import { useQuery } from '@tanstack/react-query';
import { egpToPiasters, isEgpAmount } from '@/lib/equipmentV2/amounts';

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
  const [reportFile, setReportFile] = useState<File | null>(null);
  const [reportPreview, setReportPreview] = useState<{cycleId:string;reportSha256:string;rows:Array<{riderCode:string;actualEgp:number}>} | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [submittedFile, setSubmittedFile] = useState<File | null>(null);
  const [approvalRider, setApprovalRider] = useState('');
  const [allocationPreview, setAllocationPreview] = useState<{actualEgp:number;components:Array<{label:string;amountEgp:number}>} | null>(null);
  const [allocationAmounts, setAllocationAmounts] = useState<string[]>([]);
  const [approvalDate, setApprovalDate] = useState('');
  const [confirmComponents, setConfirmComponents] = useState(false);
  const [confirmApproval, setConfirmApproval] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalResult, setApprovalResult] = useState<{duplicate:boolean;paid:number;remaining:number;settled:boolean;distribution:Array<{label:string;paidEgp:number}>} | null>(null);
  const [approvalHistory, setApprovalHistory] = useState<Array<{cycleId:string;actualDate:string;actualTotalEgp:number;distribution:Array<{label:string;paidEgp:number}>}> | null>(null);
  const allocationTotalPiasters = allocationAmounts.reduce((sum, value) => {
    const amount = Number(value);
    return sum + (value !== '' && isEgpAmount(amount) ? egpToPiasters(amount) : 0);
  }, 0);
  function resetApprovalConfirmations() { setConfirmComponents(false); setConfirmApproval(false); setApprovalResult(null); }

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

  async function previewReport() {
    if (!reportFile || !cycleId) return;
    setReportBusy(true);
    setReportPreview(null);
    setError(null);
    try {
      const body = new FormData();
      body.set('cycleId', cycleId);
      body.set('file', reportFile);
      const response = await authFetch('/api/equipment-v2/report-preview', {method:'POST', body});
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'تعذرت قراءة التقرير');
      setReportPreview(data.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذرت قراءة التقرير');
    } finally { setReportBusy(false); }
  }

  async function approveAllocation() {
    if (!reportFile || !submittedFile || !cycleId || !allocationPreview || !confirmComponents || !confirmApproval) return;
    setApprovalBusy(true); setApprovalResult(null); setError(null);
    try {
      const body = new FormData();
      body.set('cycleId',cycleId); body.set('reportFile',reportFile); body.set('submittedFile',submittedFile);
      body.set('riderCode',approvalRider); body.set('componentAllocationsEgp',JSON.stringify(allocationAmounts.map(Number))); body.set('actualDate',approvalDate);
      body.set('confirmed','true'); body.set('confirmedCompleteComponents','true');
      const response = await authFetch('/api/equipment-v2/allocation-approval',{method:'POST',body});
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'تعذر حفظ الاعتماد');
      setApprovalResult({duplicate:data.result.duplicate,paid:data.totalTalabatPaidPiasters/100,remaining:data.summary.remainingPiasters/100,settled:data.summary.settled,distribution:data.distribution});
      setConfirmApproval(false);
    } catch (err) {setError(err instanceof Error ? err.message : 'تعذر حفظ الاعتماد');}
    finally {setApprovalBusy(false);}
  }

  async function previewAllocation() {
    if (!reportFile || !submittedFile || !cycleId || !approvalRider) return;
    setApprovalBusy(true); setError(null); setAllocationPreview(null); resetApprovalConfirmations();
    try {
      const body = new FormData(); body.set('cycleId',cycleId); body.set('riderCode',approvalRider); body.set('reportFile',reportFile); body.set('submittedFile',submittedFile);
      const response = await authFetch('/api/equipment-v2/allocation-preview',{method:'POST',body});
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'تعذرت معاينة التوزيع');
      setAllocationPreview(data.data); setAllocationAmounts(data.data.components.map(()=>''));
    } catch (err) {setError(err instanceof Error ? err.message : 'تعذرت المعاينة');}
    finally {setApprovalBusy(false);}
  }

  async function loadApprovalHistory() {
    if (!approvalRider) return;
    setError(null); setApprovalBusy(true); setApprovalHistory(null);
    try {
      const response=await authFetch(`/api/equipment-v2/allocation-approval?riderCode=${encodeURIComponent(approvalRider)}`);
      const data=await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'تعذرت قراءة السجل');
      setApprovalHistory(data.data);
    } catch (err) {setError(err instanceof Error ? err.message : 'تعذرت قراءة السجل');}
    finally {setApprovalBusy(false);}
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
            المشرف يسجل قسط المعدات وباقي الاستقطاعات يدويًا؛ راجع الملف والاستثناءات قبل رفعه لطلبات.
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

        <section className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-3">
          <h2 className="font-bold">معاينة تقرير طلبات الفعلي</h2>
          <p className="text-sm opacity-70">اختر دورة القبض ثم ارفع تقرير طلبات. المعاينة لا تعتمد توزيعًا ولا تسجل سدادًا.</p>
          <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => {setReportFile(e.target.files?.[0] || null); setReportPreview(null); setAllocationPreview(null); resetApprovalConfirmations();}} />
          <button type="button" onClick={() => void previewReport()} disabled={!cycleId || !reportFile || reportBusy} className="rounded-lg border border-white/20 px-3 py-2 text-sm disabled:opacity-50">{reportBusy ? 'جاري قراءة التقرير…' : 'معاينة التقرير'}</button>
          {reportPreview && reportPreview.cycleId === cycleId && <div className="text-sm"><p>عدد المناديب: {reportPreview.rows.length} — إجمالي الخصم: {reportPreview.rows.reduce((sum,row)=>sum+row.actualEgp,0)} جنيه</p><p className="opacity-60 break-all">بصمة التقرير: {reportPreview.reportSha256}</p><ul className="max-h-48 overflow-auto">{reportPreview.rows.map((row)=><li key={row.riderCode}>{row.riderCode}: {row.actualEgp} جنيه</li>)}</ul></div>}
        </section>

        <section className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-3">
          <h2 className="font-bold">توزيع الخصم الفعلي واعتماده</h2>
          <p className="text-sm opacity-70">ارفع نسخة شيت الاستقطاع التي أرسلتها لطلبات، وحدد نصيب المعدات من الخصم الفعلي لكل طيار. الاعتماد لا يرسل خصمًا لطلبات.</p>
          <input type="file" accept=".xlsx,.xls,.csv" onChange={(e)=>{setSubmittedFile(e.target.files?.[0] || null);setAllocationPreview(null);resetApprovalConfirmations();}} />
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={inputCls} placeholder="كود الطيار" value={approvalRider} onChange={(e)=>{setApprovalRider(e.target.value);setAllocationPreview(null);setApprovalHistory(null);resetApprovalConfirmations();}} />
            <input className={inputCls} type="date" value={approvalDate} onChange={(e)=>{setApprovalDate(e.target.value);resetApprovalConfirmations();}} aria-label="تاريخ تقرير الخصم الفعلي" />
          </div>
          <button type="button" onClick={()=>void previewAllocation()} disabled={!cycleId || !reportFile || !submittedFile || !approvalRider || approvalBusy} className="rounded-lg border border-white/20 px-3 py-2 text-sm disabled:opacity-50">معاينة أسباب الطيار</button>
          <button type="button" onClick={()=>void loadApprovalHistory()} disabled={!approvalRider || approvalBusy} className="rounded-lg border border-white/20 px-3 py-2 text-sm disabled:opacity-50">عرض سجل التوزيع</button>
          {approvalHistory && <div className="text-sm">{approvalHistory.length === 0 ? 'لا توجد اعتمادات محفوظة لهذا الطيار.' : approvalHistory.map((item,index)=><p key={`${item.cycleId}-${index}`}>{item.actualDate} — خصم فعلي {item.actualTotalEgp} جنيه — {item.distribution.map((part)=>`${part.label} ${part.paidEgp}`).join(' + ')}</p>)}</div>}
          {allocationPreview && <div className="space-y-2 text-sm"><p>الخصم الفعلي من طلبات: {allocationPreview.actualEgp} جنيه. وزّعه على الأسباب:</p>{allocationPreview.components.map((component,index)=><label key={index} className="grid grid-cols-2 gap-2 items-center"><span>{component.label} — المطلوب {component.amountEgp}</span><input className={inputCls} type="number" min="0" max={component.amountEgp} step="0.01" value={allocationAmounts[index] ?? ''} onChange={(e)=>{setAllocationAmounts((old)=>old.map((value,i)=>i===index?e.target.value:value));resetApprovalConfirmations();}} /></label>)}<p>مجموع التوزيع: {(allocationTotalPiasters / 100).toFixed(2)} جنيه</p></div>}
          <label className="block text-sm"><input type="checkbox" checked={confirmComponents} onChange={(e)=>setConfirmComponents(e.target.checked)} /> أؤكد أن نسخة الاستقطاع تشمل كل مكونات الخصم لهذا الطيار.</label>
          <label className="block text-sm"><input type="checkbox" checked={confirmApproval} onChange={(e)=>setConfirmApproval(e.target.checked)} /> راجعت تقرير طلبات وأعتمد نصيب المعدات المدخل.</label>
          <button type="button" onClick={()=>void approveAllocation()} disabled={!cycleId || !reportFile || !submittedFile || !allocationPreview || allocationAmounts.some((value,index)=>value === '' || !isEgpAmount(Number(value)) || Number(value)>allocationPreview.components[index].amountEgp) || allocationTotalPiasters !== Math.round(allocationPreview.actualEgp * 100) || !approvalDate || !confirmComponents || !confirmApproval || approvalBusy} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold disabled:opacity-50">{approvalBusy ? 'جاري الاعتماد…' : 'اعتماد التوزيع'}</button>
          {approvalResult && <div className="text-sm"><p>{approvalResult.duplicate ? 'الاعتماد مسجل مسبقًا. ' : 'تم حفظ الاعتماد. '}المسدد للمعدات: {approvalResult.paid} جنيه — المتبقي: {approvalResult.remaining} جنيه {approvalResult.settled ? '— مسدد بالكامل' : ''}</p><p>توزيع الدورة: {approvalResult.distribution.map((item)=>`${item.label} ${item.paidEgp}`).join(' + ')}</p></div>}
        </section>

        <div className="flex gap-2 rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
          <select className={inputCls} value={cycleId} onChange={(e) => {setCycleId(e.target.value);setReportPreview(null);setAllocationPreview(null);resetApprovalConfirmations();}}>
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
