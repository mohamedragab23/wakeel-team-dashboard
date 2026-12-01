'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authFetch } from '@/lib/authFetch';
import {
  findPickupRowByRiderCode,
  mapPickupRowToDeliveryPrefill,
  parseDeliveryPrefillParams,
} from '@/lib/recruitmentV2/deliveryPrefill';

/**
 * Equipment V2 — delivery recording page (Phase 3, flow 1).
 * For the recruitment manager. Recording NEVER opens a liability — the
 * record waits for Mohamed's approval. Photo proof uploads to the
 * confirmed Drive folder (فولدر صور التسليمات والمعدات).
 * Reachable at /recruitment/equipment-v2-delivery — linked from the
 * sidebar (components/Layout.tsx, RECRUITMENT_USER_MENU) and from the
 * «جاهز للاستلام» page, which passes the rider so the form opens
 * prefilled (P2-15).
 *
 * P2-15 prefill — rider code/name/zone/supervisor/activation date come
 * from the candidate/distribution record (pickup list), not free text:
 * - riderCode: ALWAYS editable — it is the lookup key.
 * - supervisorCode: ALWAYS editable — a reactivated rider may not be
 *   distributed yet (no supervisor in the pickup record), and the
 *   المناديب roster is the final authority at submit time.
 * - riderName / zone / activationDateIso: read-only once prefilled from
 *   a record (the record is the source of truth); unlock with the
 *   «تعديل يدوي» toggle for a genuine correction. Editing the rider
 *   code by hand clears the lock (the prefill no longer matches).
 */

type Delivery = {
  deliveryId: string;
  riderCode: string;
  riderName: string;
  zone: string;
  supervisorCode: string;
  bagType: string;
  deliveryKind: string;
  cashPaidPiasters: number;
  activationDateIso: string;
  photoDriveFileName: string | null;
  status: string;
  createdAtIso: string;
  bagCount?: number;
  containerKind?: string;
  tshirtCount?: number;
  jacketCount?: number;
};

const inputCls =
  'w-full rounded-lg border border-[rgba(255,255,255,0.15)] bg-[rgba(255,255,255,0.05)] px-3 py-2 text-sm outline-none focus:border-[rgba(255,255,255,0.4)]';
const labelCls = 'block text-sm font-semibold mb-1';

export default function EquipmentV2DeliveryPage() {
  const [riderCode, setRiderCode] = useState('');
  const [riderName, setRiderName] = useState('');
  const [zone, setZone] = useState('');
  const [supervisorCode, setSupervisorCode] = useState('');
  const [bagType, setBagType] = useState('motorcycle');
  const [deliveryKind, setDeliveryKind] = useState('new');
  // Quantities (P1-8): defaults are the fixed package (1 bag + 2 t-shirts).
  const [bagCount, setBagCount] = useState('1');
  const [containerKind, setContainerKind] = useState('bag');
  const [tshirtCount, setTshirtCount] = useState('2');
  const [jacketCount, setJacketCount] = useState('0');
  const [securityPaidUpfront, setSecurityPaidUpfront] = useState(false);
  const [isFreeTalabatReplacement, setIsFreeTalabatReplacement] = useState(false);
  const [cashPaidEgp, setCashPaidEgp] = useState('0');
  const [activationDateIso, setActivationDateIso] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  // P2-15: fields prefilled from a pickup record are locked (source of
  // truth) until the manager explicitly unlocks them for a correction.
  const [prefilled, setPrefilled] = useState(false);
  const [manualEdit, setManualEdit] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const locked = prefilled && !manualEdit;

  function applyPrefill(p: { riderCode: string; riderName: string; zone: string; supervisorCode: string; activationDateIso: string }) {
    setRiderCode(p.riderCode);
    setRiderName(p.riderName);
    setZone(p.zone);
    setSupervisorCode(p.supervisorCode);
    setActivationDateIso(p.activationDateIso);
    setPrefilled(true);
    setManualEdit(false);
  }

  // P2-15: open prefilled when linked from «جاهز للاستلام».
  useEffect(() => {
    const prefill = parseDeliveryPrefillParams(window.location.search);
    if (prefill.riderCode) applyPrefill(prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // P2-15: fetch the rider's record by code from the pickup list
  // (scoped to the manager's governorate, same as the pickup page) and
  // fill the form from it instead of free text.
  async function lookupByCode() {
    const code = riderCode.trim();
    if (!code) {
      setMessage({ ok: false, text: 'اكتب كود الطيار أولاً' });
      return;
    }
    setLookingUp(true);
    setMessage(null);
    try {
      const res = await authFetch('/api/recruitment-v2/pickup');
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'تعذر تحميل قائمة الاستلام');
      const rows = (json.data ?? []) as Array<{
        kind: 'new' | 'reactivation';
        riderCode: string;
        fullName: string;
        zone: string;
        supervisorCode: string;
        activationDate?: string;
        reactivatedAtIso?: string;
      }>;
      const row = findPickupRowByRiderCode(rows, code);
      if (!row) {
        throw new Error('الكود مش موجود في قائمة «جاهز للاستلام» — تأكد إن الطيار اتفعّل واتوزع على مشرف قبل تسجيل التسليم');
      }
      applyPrefill(mapPickupRowToDeliveryPrefill(row));
      setMessage({ ok: true, text: `تم جلب بيانات ${row.fullName} من قائمة الاستلام.` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'حدث خطأ' });
    } finally {
      setLookingUp(false);
    }
  }

  const pendingQuery = useQuery({
    queryKey: ['equipment-v2-deliveries', 'pending_approval'],
    queryFn: async (): Promise<Delivery[]> => {
      const res = await authFetch('/api/equipment-v2/deliveries?status=pending_approval');
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'فشل تحميل التسليمات');
      return data.deliveries;
    },
    refetchOnWindowFocus: false,
  });

  // Live total from the quantities (P1-8): bags x 530 + t-shirts x 135
  // + security inquiry 100 unless paid cash at recruitment. Jackets are
  // priced from شيت أسعار المعدات at approval — the form cannot price
  // them, so the total below excludes them when jacketCount > 0.
  const bagCountNum = Math.max(0, Number(bagCount) || 0);
  const tshirtCountNum = Math.max(0, Number(tshirtCount) || 0);
  const jacketCountNum = Math.max(0, Number(jacketCount) || 0);
  const totalEgp = isFreeTalabatReplacement
    ? 0
    : bagCountNum * 530 + tshirtCountNum * 135 + (securityPaidUpfront ? 0 : 100);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSubmitting(true);
    try {
      const form = new FormData();
      form.set('riderCode', riderCode);
      form.set('riderName', riderName);
      form.set('zone', zone);
      form.set('supervisorCode', supervisorCode);
      form.set('bagType', bagType);
      form.set('deliveryKind', deliveryKind);
      form.set('bagCount', bagCount);
      form.set('containerKind', containerKind);
      form.set('tshirtCount', tshirtCount);
      form.set('jacketCount', jacketCount);
      form.set('securityPaidUpfront', securityPaidUpfront ? 'true' : 'false');
      form.set('isFreeTalabatReplacement', isFreeTalabatReplacement ? 'true' : 'false');
      form.set('cashPaidEgp', cashPaidEgp);
      form.set('activationDateIso', activationDateIso);
      const file = photoRef.current?.files?.[0];
      if (file) form.set('photo', file);
      const res = await authFetch('/api/equipment-v2/deliveries', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'فشل تسجيل التسليم');
      setMessage({ ok: true, text: data.message || 'تم تسجيل التسليم — بانتظار اعتماد محمد' });
      setRiderCode('');
      setRiderName('');
      setCashPaidEgp('0');
      setActivationDateIso('');
      setPrefilled(false);
      setManualEdit(false);
      if (photoRef.current) photoRef.current.value = '';
      void pendingQuery.refetch();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'حدث خطأ' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
        <h2 className="text-lg font-bold mb-1">تسجيل تسليم معدات (V2)</h2>
        <p className="text-sm text-[rgba(234,240,255,0.65)]">
          التسجيل لا يفتح عهدة — العهدة تتفتح بس لما محمد يعتمد التسليم. إجمالي العهدة:{' '}
          <strong>{isFreeTalabatReplacement ? '0 (استبدال مجاني من طلبات)' : `${totalEgp} جنيه`}</strong>
          {' '}({bagCountNum} {containerKind === 'box' ? 'بوكس' : 'شنطة'} × 530 + {tshirtCountNum} تيشيرت × 135
          {securityPaidUpfront ? ' — الاستعلام الأمني 100 مدفوع كاش عند التعيين' : ' + استعلام أمني 100'}
          {jacketCountNum > 0 ? ` + ${jacketCountNum} جاكيت (يُسعَّر من شيت أسعار المعدات عند الاعتماد)` : ''}).
          الصورة تترفع على Drive (فولدر صور التسليمات والمعدات). بيانات الطيار
          (الاسم والزون والمشرف وتاريخ التفعيل) بتتعبّى من سجله — من قائمة
          «جاهز للاستلام» أو بالبحث بالكود — بدل الكتابة اليدوية.
        </p>
      </div>

      {message && (
        <div
          className={`rounded-xl border p-3 text-sm ${
            message.ok
              ? 'border-green-500/40 bg-green-500/10'
              : 'border-red-500/40 bg-red-500/10'
          }`}
        >
          {message.text}
        </div>
      )}

      <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
        <div>
          <label className={labelCls}>كود الطيار *</label>
          <div className="flex gap-2">
            <input
              className={inputCls}
              value={riderCode}
              onChange={(e) => {
                setRiderCode(e.target.value);
                // The code is the lookup key — typing a different code
                // invalidates the prefill lock (values stay, editable).
                setPrefilled(false);
              }}
              required
            />
            <button
              type="button"
              onClick={() => void lookupByCode()}
              disabled={lookingUp}
              className="shrink-0 rounded-lg bg-white/10 px-3 py-2 text-sm font-bold disabled:opacity-50"
            >
              {lookingUp ? 'جارٍ الجلب…' : 'جلب البيانات'}
            </button>
          </div>
          <p className="text-xs text-[rgba(234,240,255,0.6)] mt-1">
            اكتب الكود واضغط «جلب البيانات» — الاسم والزون والمشرف وتاريخ التفعيل يتعبّوا من سجل الطيار.
          </p>
        </div>
        <div>
          <label className={labelCls}>اسم الطيار</label>
          <input className={inputCls} value={riderName} onChange={(e) => setRiderName(e.target.value)} readOnly={locked} />
        </div>
        <div>
          <label className={labelCls}>الزون *</label>
          <input className={inputCls} value={zone} onChange={(e) => setZone(e.target.value)} required readOnly={locked} />
        </div>
        <div>
          <label className={labelCls}>كود المشرف *</label>
          <input className={inputCls} value={supervisorCode} onChange={(e) => setSupervisorCode(e.target.value)} required />
          <p className="text-xs text-[rgba(234,240,255,0.6)] mt-1">
            معبّأ من التوزيع — عدّله لو الطيار معاد تفعيله ولسه متوزعش، أو لو الكود في ورقة المناديب مختلف.
          </p>
        </div>
        <div>
          <label className={labelCls}>نوع الشنطة *</label>
          <select className={inputCls} value={bagType} onChange={(e) => setBagType(e.target.value)}>
            <option value="motorcycle">موتوسيكل</option>
            <option value="bicycle">عجلة</option>
          </select>
        </div>
        <div>
          <label className={labelCls}>نوع التسليم *</label>
          <select className={inputCls} value={deliveryKind} onChange={(e) => setDeliveryKind(e.target.value)}>
            <option value="new">جديد</option>
            <option value="replacement">تبديل (مدفوع — عن طريق الوكيل)</option>
          </select>
        </div>
        <div>
          <label className={labelCls}>عدد الشنط / البوكسات *</label>
          <input type="number" min={0} step={1} className={inputCls} value={bagCount} onChange={(e) => setBagCount(e.target.value)} required />
        </div>
        <div>
          <label className={labelCls}>نوع الحاوية *</label>
          <select className={inputCls} value={containerKind} onChange={(e) => setContainerKind(e.target.value)}>
            <option value="bag">شنطة (باوتش)</option>
            <option value="box">بوكس</option>
          </select>
        </div>
        <div>
          <label className={labelCls}>عدد التيشيرتات *</label>
          <input type="number" min={0} step={1} className={inputCls} value={tshirtCount} onChange={(e) => setTshirtCount(e.target.value)} required />
        </div>
        <div>
          <label className={labelCls}>عدد الجواكت *</label>
          <input type="number" min={0} step={1} className={inputCls} value={jacketCount} onChange={(e) => setJacketCount(e.target.value)} required />
        </div>
        <div>
          <label className={labelCls}>تاريخ تفعيل الطيار *</label>
          <input type="date" className={inputCls} value={activationDateIso} onChange={(e) => setActivationDateIso(e.target.value)} required readOnly={locked} />
        </div>
        {prefilled ? (
          <label className="md:col-span-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={manualEdit} onChange={(e) => setManualEdit(e.target.checked)} />
            تعديل يدوي للبيانات المعبأة (الاسم / الزون / تاريخ التفعيل) — للتصحيح فقط، الأصل سجل الطيار
          </label>
        ) : null}
        <div>
          <label className={labelCls}>المبلغ المدفوع كاش (جنيه)</label>
          <input type="number" min={0} step={1} className={inputCls} value={cashPaidEgp} onChange={(e) => setCashPaidEgp(e.target.value)} required />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={securityPaidUpfront} onChange={(e) => setSecurityPaidUpfront(e.target.checked)} />
          دفع الـ 100 جنيه استعلام أمني كاش عند التعيين (الإجمالي يبقى 800 بدل 900)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isFreeTalabatReplacement} onChange={(e) => setIsFreeTalabatReplacement(e.target.checked)} />
          استبدال مجاني من طلبات نفسها (لا عهدة في الوكيل)
        </label>
        <div className="md:col-span-2">
          <label className={labelCls}>صورة إثبات التسليم {!isFreeTalabatReplacement && '*'}</label>
          <input ref={photoRef} type="file" accept="image/jpeg,image/png,image/webp" className={inputCls} required={!isFreeTalabatReplacement} />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {submitting ? 'جارٍ التسجيل…' : 'تسجيل التسليم'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-4">
        <h3 className="font-bold mb-2">تسليمات بانتظار الاعتماد</h3>
        {pendingQuery.isLoading && <p className="text-sm">جارٍ التحميل…</p>}
        {pendingQuery.isError && (
          <p className="text-sm text-red-400">{(pendingQuery.error as Error).message}</p>
        )}
        {pendingQuery.data && pendingQuery.data.length === 0 && (
          <p className="text-sm text-[rgba(234,240,255,0.65)]">لا توجد تسليمات معلّقة.</p>
        )}
        {pendingQuery.data && pendingQuery.data.length > 0 && (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-right text-[rgba(234,240,255,0.65)]">
                <th className="py-1">الكود</th>
                <th className="py-1">الاسم</th>
                <th className="py-1">الزون</th>
                <th className="py-1">الشنطة</th>
                <th className="py-1">الكميات</th>
                <th className="py-1">كاش</th>
                <th className="py-1">التفعيل</th>
              </tr>
            </thead>
            <tbody>
              {pendingQuery.data.map((d) => (
                <tr key={d.deliveryId} className="border-t border-[rgba(255,255,255,0.08)]">
                  <td className="py-1">{d.riderCode}</td>
                  <td className="py-1">{d.riderName}</td>
                  <td className="py-1">{d.zone}</td>
                  <td className="py-1">{d.bagType === 'bicycle' ? 'عجلة' : 'موتوسيكل'}</td>
                  <td className="py-1">
                    {d.bagCount ?? 1} {d.containerKind === 'box' ? 'بوكس' : 'شنطة'} / {d.tshirtCount ?? 2} تيشيرت
                    {(d.jacketCount ?? 0) > 0 ? ` / ${d.jacketCount} جاكيت` : ''}
                  </td>
                  <td className="py-1">{d.cashPaidPiasters / 100} جنيه</td>
                  <td className="py-1">{d.activationDateIso}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
