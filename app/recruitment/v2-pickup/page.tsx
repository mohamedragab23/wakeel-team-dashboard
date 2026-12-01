'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { authFetch } from '@/lib/authFetch';
import { buildDeliveryFormLink } from '@/lib/recruitmentV2/deliveryPrefill';

type PickupRow =
  | {
      kind: 'new';
      candidateId: string;
      riderCode: string;
      fullName: string;
      phone: string;
      governorate: string;
      zone: string;
      activationDate: string;
      equipmentStatus: string;
      supervisorCode: string;
    }
  | {
      kind: 'reactivation';
      reactivationId: string;
      riderCode: string;
      fullName: string;
      phone: string;
      governorate: string;
      zone: string;
      reactivatedAtIso: string;
      supervisorCode: string;
    };

/**
 * Phase 3 — ready-for-pickup list (manager / admin). Replaces the
 * «متابعة التعيينات» WhatsApp post: activated riders awaiting equipment
 * pickup + reactivated riders (marked) whose equipment was not re-issued.
 * The manager contacts them and records the outcome; for reactivations
 * he also records whether equipment was re-issued.
 */
export default function PickupPage() {
  const [rows, setRows] = useState<PickupRow[]>([]);
  const [governorate, setGovernorate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [savingId, setSavingId] = useState('');
  const [outcomes, setOutcomes] = useState<Record<string, string>>({});
  const [contactedFlags, setContactedFlags] = useState<Record<string, boolean>>({});
  const [equipNotes, setEquipNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/recruitment-v2/pickup');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل قائمة الاستلام');
      setRows(json.data || []);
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

  function rowKey(r: PickupRow): string {
    return r.kind === 'new' ? r.candidateId : r.reactivationId;
  }

  async function submitContact(r: PickupRow) {
    const key = rowKey(r);
    const outcome = String(outcomes[key] ?? '').trim();
    if (!outcome) {
      setError('نتيجة التواصل مطلوبة — اكتب رد الطيار حتى لو لم يتم التواصل');
      return;
    }
    setError('');
    setOkMsg('');
    setSavingId(key);
    try {
      const res = await authFetch('/api/recruitment-v2/pickup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: r.kind,
          candidateId: r.kind === 'new' ? r.candidateId : undefined,
          reactivationId: r.kind === 'reactivation' ? r.reactivationId : undefined,
          contacted: contactedFlags[key] === true,
          outcome,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل تسجيل نتيجة التواصل');
      setOkMsg('تم تسجيل نتيجة التواصل.');
      setOutcomes((p) => ({ ...p, [key]: '' }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSavingId('');
    }
  }

  async function markEquipmentReissued(r: PickupRow) {
    if (r.kind !== 'reactivation') return;
    const key = rowKey(r);
    setError('');
    setOkMsg('');
    setSavingId(key);
    try {
      const res = await authFetch('/api/recruitment-v2/reactivation/equipment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reactivationId: r.reactivationId,
          equipmentReissued: true,
          equipmentNote: String(equipNotes[key] ?? '').trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل تسجيل إعادة الصرف');
      setOkMsg('تم تسجيل إعادة صرف المعدات — الطيار خرج من قائمة الاستلام.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSavingId('');
    }
  }

  return (
    <div dir="rtl" className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold mb-2">جاهز للاستلام</h1>
      <p className="text-sm text-[rgba(234,240,255,0.7)] mb-6">
        دي قائمة الاستلام اللي بتحل محل بوست «متابعة التعيينات» على واتساب:
        المفعَّلين اللي لسه مستلموش المعدات، والمعاد تفعيلهم (متعلمين) اللي
        لسه متصرفتلهمش معدات تاني.
        {governorate ? ` — المحافظة: ${governorate}` : ''}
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
      {!loading && rows.length === 0 && (
        <p className="text-sm text-[rgba(234,240,255,0.7)]">
          لا يوجد أحد بانتظار الاستلام حالياً.
        </p>
      )}
      <div className="space-y-4">
        {rows.map((r) => {
          const key = rowKey(r);
          const busy = savingId === key;
          return (
            <div
              key={key}
              className="rounded-xl border border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)] p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-xs font-semibold px-2 py-1 rounded-full ${
                    r.kind === 'reactivation'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'bg-cyan-500/20 text-cyan-200'
                  }`}
                >
                  {r.kind === 'reactivation' ? 'إعادة تفعيل' : 'تفعيل جديد'}
                </span>
                <span className="font-semibold">{r.fullName}</span>
                <span className="text-sm text-[rgba(234,240,255,0.7)]">
                  كود {r.riderCode} — {r.phone} — {r.governorate}
                  {r.zone ? ` — ${r.zone}` : ''}
                </span>
              </div>
              <div className="text-sm mt-1 text-[rgba(234,240,255,0.7)]">
                {r.kind === 'new'
                  ? `تاريخ التفعيل: ${r.activationDate} — المعدات: ${r.equipmentStatus}`
                  : `تاريخ إعادة التفعيل: ${String(r.reactivatedAtIso ?? '').slice(0, 10)}`}
                {r.supervisorCode ? ` — المشرف: ${r.supervisorCode}` : ''}
              </div>
              {/* P2-15: record the delivery with this rider prefilled — the
                  form opens with code/name/zone/supervisor/activation
                  date from the pickup record instead of free text. */}
              <div className="mt-2">
                <Link
                  href={buildDeliveryFormLink(r)}
                  className="inline-block px-4 py-2 rounded-lg bg-emerald-500 text-white text-sm font-semibold"
                >
                  تسجيل تسليم المعدات
                </Link>
              </div>
              <div className="flex flex-wrap items-end gap-2 mt-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={contactedFlags[key] === true}
                    onChange={(e) =>
                      setContactedFlags((p) => ({ ...p, [key]: e.target.checked }))
                    }
                  />
                  تم التواصل
                </label>
                <input
                  type="text"
                  placeholder="نتيجة التواصل مع الطيار…"
                  value={outcomes[key] ?? ''}
                  onChange={(e) =>
                    setOutcomes((p) => ({ ...p, [key]: e.target.value }))
                  }
                  className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm flex-1 min-w-56"
                />
                <button
                  onClick={() => submitContact(r)}
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                >
                  {busy ? 'جارٍ الحفظ…' : 'تسجيل التواصل'}
                </button>
                {r.kind === 'reactivation' && (
                  <>
                    <input
                      type="text"
                      placeholder="ملاحظة إعادة الصرف (اختياري)"
                      value={equipNotes[key] ?? ''}
                      onChange={(e) =>
                        setEquipNotes((p) => ({ ...p, [key]: e.target.value }))
                      }
                      className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-56"
                    />
                    <button
                      onClick={() => markEquipmentReissued(r)}
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-emerald-500 text-white text-sm font-semibold disabled:opacity-50"
                    >
                      {busy ? 'جارٍ الحفظ…' : 'تم إعادة صرف المعدات'}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
