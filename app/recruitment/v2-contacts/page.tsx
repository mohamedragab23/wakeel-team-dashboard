'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { authFetch } from '@/lib/authFetch';

type IntakeRow = {
  candidateId: string;
  fullName: string;
  phone: string;
  governorate: string;
  sourceGirl: string;
  sourceGirlName: string;
  adId: string;
  papersStatus: string;
  appointmentStatus: string;
  contacted: boolean | null;
  lastOutcome: string | null;
  lastContactAt: string | null;
  createdAt: string;
};

/**
 * A phone Sheets mangled into a formula error (`#ERROR!`, `#VALUE!`, …)
 * is unrecoverable — show a label instead of the raw error text.
 * New intakes are normalized at write time, so this only covers the
 * rows broken before the fix.
 */
function displayPhone(phone: string): string {
  return String(phone ?? '').trim().startsWith('#') ? 'رقم غير صالح' : phone;
}

export default function ManagerContactsPage() {
  const [rows, setRows] = useState<IntakeRow[]>([]);
  const [girlTotals, setGirlTotals] = useState<Array<{ code: string; name: string; count: number }>>([]);
  const [governorate, setGovernorate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [savingId, setSavingId] = useState('');
  const [outcomes, setOutcomes] = useState<Record<string, string>>({});
  const [contactedFlags, setContactedFlags] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/recruitment-v2/contact');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل الإدخالات');
      setRows(json.data || []);
      setGirlTotals(json.girlTotals || []);
      setGovernorate(json.governorate ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitContact(candidateId: string) {
    const outcome = String(outcomes[candidateId] ?? '').trim();
    if (!outcome) {
      setError('نتيجة التواصل مطلوبة — اكتب رد المتقدم حتى لو لم يتم التواصل');
      return;
    }
    setError('');
    setOkMsg('');
    setSavingId(candidateId);
    try {
      const res = await authFetch('/api/recruitment-v2/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateId,
          contacted: contactedFlags[candidateId] === true,
          outcome,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل تسجيل نتيجة التواصل');
      setOkMsg('تم تسجيل نتيجة التواصل.');
      setOutcomes((prev) => ({ ...prev, [candidateId]: '' }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSavingId('');
    }
  }

  if (loading) return <p>جاري التحميل…</p>;


  return (
    <div dir="rtl" lang="ar" className="space-y-4">
      <p className="text-sm opacity-70">
        {governorate ? `إدخالات محافظة ${governorate} — سجّل نتيجة التواصل مع كل متقدم.` : 'كل المرشحين النشطين — إدخالات البنات والمتقدمين المسجلين من المكتب.'}
      </p>
      {error ? <div className="rounded-lg bg-red-900/40 border border-red-500/40 p-3 text-sm">{error}</div> : null}
      {okMsg ? <div className="rounded-lg bg-emerald-900/40 border border-emerald-500/40 p-3 text-sm">{okMsg}</div> : null}
      {girlTotals.length > 0 && (
        <section className="rounded-xl border border-white/10 p-4 text-sm">
          <h2 className="font-bold mb-2">كل المتقدمين المسجلين حسب موظفة الإعلانات (يشمل المؤرشفين)</h2>
          <ul className="flex flex-wrap gap-3">
            {girlTotals.map((item) => (
              <li key={item.code}>{item.name} ({item.code}): <b>{item.count}</b></li>
            ))}
          </ul>
        </section>
      )}
      {rows.length === 0 ? (
        <p className="text-sm opacity-70">مفيش إدخالات جديدة في محافظتك.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.candidateId} className="rounded-xl border border-[rgba(255,255,255,0.10)] p-4 space-y-3">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-bold">{row.fullName}</span>
                <span className="opacity-70" dir="ltr">{displayPhone(row.phone)}</span>
              </div>
              <div className="text-sm opacity-70">
                {row.governorate}
                {' — مصدر البيانات: '}
                {row.sourceGirl ? `${row.sourceGirlName || row.sourceGirl} (${row.sourceGirl})` : 'إدخال من المكتب / غير مسجل'}
                {row.adId ? ` — إعلان: ${row.adId}` : ''}
                {' — الورق: '}
                {row.papersStatus === 'complete' ? 'مكتمل' : 'غير مكتمل'}
              </div>
              <div className="text-sm">
                {row.contacted === null ? (
                  <span className="text-amber-300">لم يتم التواصل بعد</span>
                ) : row.contacted ? (
                  <span className="text-emerald-300">تم التواصل — {row.lastOutcome || ''}</span>
                ) : (
                  <span className="text-red-300">لم يتم التواصل — {row.lastOutcome || ''}</span>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-[auto_1fr_auto] items-start">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={contactedFlags[row.candidateId] === true}
                    onChange={(e) => setContactedFlags((prev) => ({ ...prev, [row.candidateId]: e.target.checked }))}
                  />
                  تم التواصل معاه
                </label>
                <input
                  value={outcomes[row.candidateId] ?? ''}
                  onChange={(e) => setOutcomes((prev) => ({ ...prev, [row.candidateId]: e.target.value }))}
                  className="rounded-lg bg-black/30 border border-white/10 px-3 py-2 text-sm"
                  placeholder="نتيجة التواصل * — اكتب رد المتقدم (مطلوبة دائماً)"
                />
                <button
                  onClick={() => void submitContact(row.candidateId)}
                  disabled={savingId === row.candidateId}
                  className="rounded-lg bg-gradient-to-l from-cyan-400 to-purple-500 text-black font-bold px-4 py-2 text-sm disabled:opacity-50"
                >
                  {savingId === row.candidateId ? 'جاري الحفظ…' : 'حفظ النتيجة'}
                </button>
              </div>
              <Link href={`/recruitment/candidate-documents?candidateId=${encodeURIComponent(row.candidateId)}`} className="text-sm underline">
                مستندات المرشح
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
