'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '@/lib/authFetch';
import { getStoredUser } from '@/lib/clientSession';

type AwaitingRow = {
  candidateId: string; issue?: string | null; waitMinutes?: number | null; slaBucket?: string; confirmedAt?: string;
  fullName: string;
  phone: string;
  governorate: string;
  zone: string;
  riderCode: string;
  activationDate: string;
  equipmentStatus: string;
};

type Supervisor = { code: string; name: string; region: string };

/**
 * Phase 3 — distribution (recruitment manager + admin).
 * The manager asks Mohamed which supervisor the new rider goes to;
 * Mohamed decides; the manager picks the supervisor's name from the
 * list — never free text. On every assignment the المناديب row is
 * created automatically in the sheet (or updated when it exists).
 */
export default function DistributionPage() {
  const client = useQueryClient();
  const [rows, setRows] = useState<AwaitingRow[]>([]);
  const [supervisors, setSupervisors] = useState<Supervisor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [savingId, setSavingId] = useState('');
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [isAdmin, setIsAdmin] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/recruitment-v2/distribution');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل قائمة التوزيع');
      const code = new URLSearchParams(window.location.search).get('rider');
      const list: AwaitingRow[] = json.data?.awaiting || [];
      setRows(list.sort((a,b) => Number(b.riderCode === code) - Number(a.riderCode === code) || Number(!!a.issue) - Number(!!b.issue) || a.activationDate.localeCompare(b.activationDate)));
      setSupervisors(json.data?.supervisors || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setIsAdmin(getStoredUser()?.role === 'admin');
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 90000);
    return () => clearInterval(timer);
  }, [load]);

  async function distribute(candidateId: string) {
    const supervisorCode = String(selected[candidateId] ?? '').trim();
    if (!supervisorCode) {
      setError('اختر المشرف أولاً');
      return;
    }
    setError('');
    setOkMsg('');
    setSavingId(candidateId);
    try {
      const res = await authFetch('/api/recruitment-v2/distribution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateId,
          supervisorCode,
          note: String(notes[candidateId] ?? '').trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل التوزيع');
      const riderRow = json.data?.riderRow as
        | { created?: boolean; sheetRow?: number }
        | undefined;
      const riderNote = riderRow
        ? riderRow.created
          ? ' واتضاف الطيار في ورقة المناديب.'
          : ' وصف المناديب كان موجوداً وتم تحديثه.'
        : '';
      setOkMsg(
        json.data?.alreadyAssigned
          ? `الطيار موزَّع على نفس المشرف بالفعل.${riderNote}`
          : `تم التوزيع والتحقق من ظهور الطيار في كشف المشرف.${riderNote}`
      );
      void client.invalidateQueries({queryKey:['recruitment','pending-distribution']});
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSavingId('');
    }
  }

  return (
    <div dir="rtl" className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold mb-2">توزيع المفعَّلين على المشرفين</h1>
      <p className="text-sm text-[rgba(234,240,255,0.7)] mb-6">
        الأدمن يختار مشرف العمليات للطيار من القائمة بعد تأكيد التفعيل.
        عند التوزيع بيتعمل للطيار صف في ورقة المناديب أوتوماتيك.
      </p>
      {loading && <p>جارٍ التحميل…</p>}
      {error && (
        <p className="bg-red-500/10 border border-red-500/40 text-red-200 rounded-lg px-4 py-3 mb-4 text-sm">
          {error}
        </p>
      )}
      {okMsg && (
        <p className="bg-emerald-500/10 border border-emerald-500/40 text-emerald-200 rounded-lg px-4 py-3 mb-4 text-sm">
          {okMsg}
        </p>
      )}
      {!loading && rows.length > 0 && <p>إجمالي الانتظار {rows.length} • مستوفو الاسم والكود والمنطقة {rows.filter(r=>!r.issue).length} • محتاجين مراجعة {rows.filter(r=>r.issue).length} • تأخر ساعتين {rows.filter(r=>r.waitMinutes != null && r.waitMinutes >= 120).length} • وقت التفعيل غير متاح {rows.filter(r=>r.waitMinutes == null).length}</p>}
      {!loading && !error && rows.length === 0 && (
        <p className="text-sm text-[rgba(234,240,255,0.7)]">
          لا يوجد مفعَّلون بانتظار التوزيع حالياً.
        </p>
      )}
      <div className="space-y-4">
        {rows.map((r) => {
          const busy = Boolean(savingId);
            return (
            <div
              key={r.candidateId}
              className="rounded-xl border border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)] p-4"
            >
              <div className="font-semibold">{r.fullName}</div>
              <div className="text-sm text-[rgba(234,240,255,0.7)]">
                كود {r.riderCode} — {r.phone} — {r.governorate}
                {r.zone ? ` — ${r.zone}` : ''} — تفعيل {r.activationDate} — {r.confirmedAt ? `تأكيد الداشبورد ${new Date(r.confirmedAt).toLocaleString('ar-EG', {timeZone:'Africa/Cairo'})}` : 'وقت التأكيد غير متاح'} — {r.slaBucket} —
                المعدات: {r.equipmentStatus}
              </div>
              {isAdmin ? <div className="flex flex-wrap items-end gap-2 mt-3">
                <label className="text-sm">
                  المشرف
                  <select
                    value={selected[r.candidateId] ?? ''}
                    onChange={(e) =>
                      setSelected((p) => ({ ...p, [r.candidateId]: e.target.value }))
                    }
                    className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
                  >
                    <option value="">— اختر المشرف —</option>
                    {supervisors.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name} ({s.code}
                        {s.region ? ` — ${s.region}` : ''})
                      </option>
                    ))}
                  </select>
                </label>
                <input
                  type="text"
                  placeholder="ملاحظة (اختياري)"
                  value={notes[r.candidateId] ?? ''}
                  onChange={(e) =>
                    setNotes((p) => ({ ...p, [r.candidateId]: e.target.value }))
                  }
                  className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-56"
                />
                <button
                  onClick={() => distribute(r.candidateId)}
                  disabled={busy || !!r.issue}
                  className="px-4 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                >
                  {r.issue || (busy ? 'جارٍ التوزيع…' : 'وزّع')}
                </button>
              </div> : <p className="text-sm mt-3">بانتظار الأدمن لتحديد المشرف.</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
