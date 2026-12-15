'use client';

import Layout from '@/components/Layout';
import Link from 'next/link';
import { authFetch } from '@/lib/authFetch';
import { formatMilliemesAsEgp } from '@/lib/money';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

/**
 * Equipment REQUEST export + Talabat Wallet Actual import.
 * ACTUAL = Applaied Deduction on Wallet only. No FA / wallet exec.
 */
export default function EquipmentActualReconcilePage() {
  const qc = useQueryClient();
  const [deductionId, setDeductionId] = useState('');
  const [actualEgp, setActualEgp] = useState('');
  const [talabatReference, setTalabatReference] = useState('');
  const [actualDate, setActualDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['admin', 'equipment-actual-reconcile'],
    queryFn: async () => {
      const res = await authFetch('/api/admin/equipment-actual-reconcile');
      return res.json();
    },
  });

  const apply = useMutation({
    mutationFn: async () => {
      const res = await authFetch('/api/admin/equipment-actual-reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deductionId: deductionId.trim(),
          actualDeductedEgp: Number(actualEgp),
          actualDeductionDate: actualDate,
          talabatReference: talabatReference.trim(),
          evidenceNote: note,
          operatorConfirmation: confirm,
        }),
      });
      return res.json();
    },
    onSuccess: (data) => {
      if (data.success) {
        setMsg(
          data.duplicate
            ? 'تم تجاهل التكرار (idempotent)'
            : `تم تسجيل الفعلي — المتبقي ${formatMilliemesAsEgp(data.liability?.outstandingMilli ?? 0)} ج.م`
        );
        qc.invalidateQueries({ queryKey: ['admin', 'equipment-actual-reconcile'] });
      } else {
        setMsg(data.error || data.code || 'فشل');
      }
    },
  });

  const rows = list.data?.rows || [];
  const safety = list.data?.safety;

  return (
    <Layout>
      <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-4 text-[#EAF0FF]" dir="rtl">
        <h1 className="text-2xl font-bold text-[#EAF0FF]">طلب خصم المعدات ↔ الخصم الفعلي (محفظة Talabat)</h1>
        <p className="text-sm text-[rgba(234,240,255,0.75)]">
          الطلب = <code>3Pl Internal Deductions</code> · الفعلي ={' '}
          <code>Applaied Deduction on Wallet</code> فقط. Financial Apply مقفول — النظام لا ينفّذ خصم
          المحفظة.
        </p>

        {safety && (
          <div className="text-xs text-[rgba(234,240,255,0.65)] border border-white/15 rounded-lg p-2 bg-[#12182B]">
            FA={String(safety.financialApplyEnabled)} · WalletMutByUs=false · Ledger=false ·
            PayrollExec=false
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            className="text-sm underline text-cyan-300 hover:text-cyan-200"
            onClick={async () => {
              const res = await authFetch('/api/admin/equipment-actual-reconcile?format=csv');
              const text = await res.text();
              const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'equipment-request-actual-export.csv';
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            تصدير CSV (Requested vs Actual)
          </button>
        </div>

        <div className="rounded-xl border border-white/15 bg-[#12182B] p-4 space-y-3 text-[#EAF0FF]">
          <h2 className="font-semibold">مراجعة ملف خصومات طلبات الفعلية</h2>
          <p className="text-sm">ارفع ملف الاستقطاعات المرسل وملف المحفظة لمراجعة المبالغ وتوزيع الخصم لكل سبب. قسط المعدات يدخله المشرف يدويًا.</p>
          <Link href="/admin/equipment-v2-dry-run" className="text-cyan-300 underline">فتح مراجعة الاستقطاعات</Link>
        </div>

        <div className="rounded-xl border border-white/15 bg-[#12182B] p-4 space-y-3 text-[#EAF0FF]">
          <h2 className="font-semibold text-[#EAF0FF]">تسجيل خصم فعلي يدوي (صف واحد)</h2>
          <div className="grid md:grid-cols-2 gap-3">
            <label className="text-sm text-[#EAF0FF]">
              deductionId
              <input
                className="block w-full rounded-md border border-white/25 bg-[#0B1020] text-[#EAF0FF] px-2 py-1.5 mt-1"
                value={deductionId}
                onChange={(e) => setDeductionId(e.target.value)}
              />
            </label>
            <label className="text-sm text-[#EAF0FF]">
              Actual Deducted (EGP) = Applaied
              <input
                type="number"
                className="block w-full rounded-md border border-white/25 bg-[#0B1020] text-[#EAF0FF] px-2 py-1.5 mt-1"
                value={actualEgp}
                onChange={(e) => setActualEgp(e.target.value)}
              />
            </label>
            <label className="text-sm text-[#EAF0FF]">
              مرجع Talabat
              <input
                className="block w-full rounded-md border border-white/25 bg-[#0B1020] text-[#EAF0FF] px-2 py-1.5 mt-1"
                value={talabatReference}
                onChange={(e) => setTalabatReference(e.target.value)}
              />
            </label>
            <label className="text-sm text-[#EAF0FF]">
              تاريخ الخصم الفعلي
              <input
                type="date"
                className="block w-full rounded-md border border-white/25 bg-[#0B1020] text-[#EAF0FF] px-2 py-1.5 mt-1"
                value={actualDate}
                onChange={(e) => setActualDate(e.target.value)}
              />
            </label>
          </div>
          <label className="text-sm block text-[#EAF0FF]">
            ملاحظات
            <input
              className="block w-full rounded-md border border-white/25 bg-[#0B1020] text-[#EAF0FF] px-2 py-1.5 mt-1"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <label className="text-sm flex items-center gap-2 text-[#EAF0FF]">
            <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
            أؤكد أن هذا خصم فعلي من نتائج Talabat (وليس الطلب)
          </label>
          <button
            type="button"
            className="px-4 py-2 rounded-md bg-cyan-600 text-white text-sm hover:bg-cyan-500 disabled:opacity-50"
            disabled={apply.isPending || !confirm}
            onClick={() => {
              setMsg(null);
              apply.mutate();
            }}
          >
            تسجيل الفعلي
          </button>
          {msg && <p className="text-sm text-[rgba(234,240,255,0.85)]">{msg}</p>}
        </div>

        <div className="rounded-xl border border-white/15 bg-[#12182B] overflow-x-auto">
          <table className="min-w-full text-sm text-[#EAF0FF]">
            <thead>
              <tr className="bg-[#1C2440] text-[#EAF0FF] text-right">
                <th className="p-2 font-semibold">Rider</th>
                <th className="p-2 font-semibold">Liability</th>
                <th className="p-2 font-semibold">Requested</th>
                <th className="p-2 font-semibold">Actual</th>
                <th className="p-2 font-semibold">Request Status</th>
                <th className="p-2 font-semibold">Actual Status</th>
                <th className="p-2 font-semibold">Talabat Ref</th>
              </tr>
            </thead>
            <tbody>
              {list.isLoading ? (
                <tr>
                  <td className="p-3 text-[rgba(234,240,255,0.6)]" colSpan={7}>
                    جاري التحميل…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td className="p-3 text-[rgba(234,240,255,0.6)]" colSpan={7}>
                    لا توجد طلبات معدات بعد
                  </td>
                </tr>
              ) : (
                rows.map((r: Record<string, string | number>, i: number) => (
                  <tr key={i} className="border-t border-white/10">
                    <td className="p-2">{r.riderCode}</td>
                    <td className="p-2 font-mono text-xs">{r.liabilityId}</td>
                    <td className="p-2">{formatMilliemesAsEgp(Number(r.requestedAmount) || 0)}</td>
                    <td className="p-2">
                      {r.actualDeductedAmount === '' || r.actualDeductedAmount == null
                        ? '—'
                        : formatMilliemesAsEgp(Number(r.actualDeductedAmount))}
                    </td>
                    <td className="p-2">{r.requestStatus}</td>
                    <td className="p-2">{r.actualStatus}</td>
                    <td className="p-2 text-xs">{r.talabatReference || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Layout>
  );
}
