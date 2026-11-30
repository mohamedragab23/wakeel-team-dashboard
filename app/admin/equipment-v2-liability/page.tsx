'use client';

import { useState, type FormEvent } from 'react';
import Layout from '@/components/Layout';
import { authFetch } from '@/lib/authFetch';
import { useQuery } from '@tanstack/react-query';

/**
 * Equipment V2 — liability screen (Phase 3, flow 2).
 * Admin only. Permanent debt history: search by rider code shows original
 * debt, cash paid, Talabat-deducted, remaining, settlement status, and the
 * full audit log — including terminated riders.
 * Reachable at /admin/equipment-v2-liability (no menu link yet — menu
 * wiring touches existing files and needs Mohamed's approval first).
 */

type LiabilityEntry = {
  source: 'v2' | 'legacy';
  liabilityId: string;
  riderCode: string;
  riderName: string;
  bagType: string;
  deliveryKind: string | null;
  originalEgp: number;
  cashPaidEgp: number | null;
  talabatDeductedEgp: number;
  settlementEgp: number;
  remainingEgp: number;
  status: string;
  issueDate: string | null;
  activationDate: string | null;
  note: string | null;
};

type AuditEntryView = {
  entryId: string;
  timestampIso: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  liabilityId: string;
  amountPiasters: number | null;
  balanceBeforePiasters: number;
  balanceAfterPiasters: number;
  reason: string;
};

type LiabilityView = {
  riderCode: string;
  riderName: string | null;
  entries: LiabilityEntry[];
  totals: {
    originalEgp: number;
    cashPaidEgp: number;
    talabatDeductedEgp: number;
    settlementEgp: number;
    remainingEgp: number;
    entryCount: number;
  };
  auditEntries: AuditEntryView[];
  v2Configured: boolean;
  legacyRowsFound: number;
};

const inputCls =
  'w-full rounded-lg border border-[rgba(255,255,255,0.15)] bg-[rgba(255,255,255,0.05)] px-3 py-2 text-sm outline-none focus:border-[rgba(255,255,255,0.4)]';

export default function EquipmentV2LiabilityPage() {
  const [code, setCode] = useState('');
  const [searchedCode, setSearchedCode] = useState('');

  const viewQuery = useQuery({
    queryKey: ['equipment-v2-liability', searchedCode],
    enabled: searchedCode.length > 0,
    queryFn: async (): Promise<LiabilityView> => {
      const res = await authFetch(`/api/equipment-v2/liability?riderCode=${encodeURIComponent(searchedCode)}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'فشل تحميل العهدة');
      return data.view;
    },
    refetchOnWindowFocus: false,
  });

  function search(e: FormEvent) {
    e.preventDefault();
    setSearchedCode(code.trim());
  }

  const view = viewQuery.data;

  return (
    <Layout>
      <div className="max-w-[1200px] mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold">عهدة المعدات (V2)</h1>
          <p className="text-sm text-[rgba(234,240,255,0.65)]">
            ابحث بكود الطيار — يظهر عليه كام وبتوع إيه، حتى لو اتقال (سجل دائم).
          </p>
        </div>

        <form onSubmit={search} className="flex gap-2">
          <input
            className={inputCls}
            placeholder="كود الطيار — مثال: 652049"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button type="submit" className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white">
            بحث
          </button>
        </form>

        {viewQuery.isError && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">
            {(viewQuery.error as Error).message}
          </div>
        )}

        {view && (
          <>
            {!view.v2Configured && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                تنبيه: مخزن V2 غير مهيأ بعد (EQUIPMENT_V2_SPREADSHEET_ID) — المعروض هنا السجل القديم فقط.
              </div>
            )}
            <div className="rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
              <h2 className="font-bold mb-2">
                {view.riderName ? `${view.riderName} — ` : ''}كود {view.riderCode}
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
                <div><div className="text-[rgba(234,240,255,0.65)]">المديونية الأصلية</div><div className="font-bold">{view.totals.originalEgp} جنيه</div></div>
                <div><div className="text-[rgba(234,240,255,0.65)]">المدفوع نقداً</div><div className="font-bold">{view.totals.cashPaidEgp} جنيه</div></div>
                <div><div className="text-[rgba(234,240,255,0.65)]">المخصوم من طلبات</div><div className="font-bold">{view.totals.talabatDeductedEgp} جنيه</div></div>
                <div><div className="text-[rgba(234,240,255,0.65)]">التسوية</div><div className="font-bold">{view.totals.settlementEgp} جنيه</div></div>
                <div><div className="text-[rgba(234,240,255,0.65)]">المتبقي</div><div className="font-bold text-red-400">{view.totals.remainingEgp} جنيه</div></div>
              </div>
            </div>

            {view.entries.length === 0 ? (
              <p className="text-sm text-[rgba(234,240,255,0.65)]">لا توجد عهد مسجلة لهذا الكود.</p>
            ) : (
              <div className="rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-right text-[rgba(234,240,255,0.65)]">
                      <th className="py-1">المصدر</th>
                      <th className="py-1">الأصلية</th>
                      <th className="py-1">نقداً</th>
                      <th className="py-1">مخصوم</th>
                      <th className="py-1">تسوية</th>
                      <th className="py-1">المتبقي</th>
                      <th className="py-1">الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.entries.map((en) => (
                      <tr key={`${en.source}-${en.liabilityId}`} className="border-t border-[rgba(255,255,255,0.08)]">
                        <td className="py-1">{en.source === 'v2' ? 'V2 (جديد)' : 'قديم'}</td>
                        <td className="py-1">{en.originalEgp}</td>
                        <td className="py-1">{en.cashPaidEgp === null ? '—' : en.cashPaidEgp}</td>
                        <td className="py-1">{en.talabatDeductedEgp}</td>
                        <td className="py-1">{en.settlementEgp}</td>
                        <td className="py-1 font-bold">{en.remainingEgp}</td>
                        <td className="py-1">{en.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {view.entries.some((en) => en.note) && (
                  <p className="text-xs text-[rgba(234,240,255,0.65)] mt-2">
                    ملاحظة: السجل القديم لا يسجّل المدفوع نقداً في تبويب العهدة — يظهر (—) بدل رقم.
                  </p>
                )}
              </div>
            )}

            <div className="rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
              <h3 className="font-bold mb-2">سجل التدقيق (V2)</h3>
              {view.auditEntries.length === 0 ? (
                <p className="text-sm text-[rgba(234,240,255,0.65)]">لا توجد عمليات مسجلة في سجل V2 لهذا الطيار.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-right text-[rgba(234,240,255,0.65)]">
                      <th className="py-1">التاريخ</th>
                      <th className="py-1">الإجراء</th>
                      <th className="py-1">بواسطة</th>
                      <th className="py-1">المبلغ</th>
                      <th className="py-1">الرصيد بعد</th>
                      <th className="py-1">السبب</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.auditEntries.map((a) => (
                      <tr key={a.entryId} className="border-t border-[rgba(255,255,255,0.08)]">
                        <td className="py-1">{a.timestampIso.slice(0, 19).replace('T', ' ')}</td>
                        <td className="py-1">{a.action}</td>
                        <td className="py-1">{a.actorUserId}</td>
                        <td className="py-1">{a.amountPiasters === null ? '—' : `${a.amountPiasters / 100} جنيه`}</td>
                        <td className="py-1">{a.balanceAfterPiasters / 100} جنيه</td>
                        <td className="py-1">{a.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
