'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authFetch } from '@/lib/authFetch';

/**
 * Equipment V2 — delivery recording page (Phase 3, flow 1).
 * For the recruitment manager. Recording NEVER opens a liability — the
 * record waits for Mohamed's approval. Photo proof uploads to the
 * confirmed Drive folder (فولدر صور التسليمات والمعدات).
 * Reachable at /recruitment/equipment-v2-delivery (no menu link yet —
 * menu wiring touches existing files and needs Mohamed's approval first).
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
  const [securityPaidUpfront, setSecurityPaidUpfront] = useState(false);
  const [isFreeTalabatReplacement, setIsFreeTalabatReplacement] = useState(false);
  const [cashPaidEgp, setCashPaidEgp] = useState('0');
  const [activationDateIso, setActivationDateIso] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);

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

  const totalEgp = securityPaidUpfront ? 800 : 900;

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
          <strong>{totalEgp} جنيه</strong> (شنطة 530 + تيشيرتين 270
          {securityPaidUpfront ? ' — الاستعلام الأمني 100 مدفوع كاش عند التعيين' : ' + استعلام أمني 100'}).
          الصورة تترفع على Drive (فولدر صور التسليمات والمعدات).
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
          <input className={inputCls} value={riderCode} onChange={(e) => setRiderCode(e.target.value)} required />
        </div>
        <div>
          <label className={labelCls}>اسم الطيار</label>
          <input className={inputCls} value={riderName} onChange={(e) => setRiderName(e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>الزون *</label>
          <input className={inputCls} value={zone} onChange={(e) => setZone(e.target.value)} required />
        </div>
        <div>
          <label className={labelCls}>كود المشرف *</label>
          <input className={inputCls} value={supervisorCode} onChange={(e) => setSupervisorCode(e.target.value)} required />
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
          <label className={labelCls}>تاريخ تفعيل الطيار *</label>
          <input type="date" className={inputCls} value={activationDateIso} onChange={(e) => setActivationDateIso(e.target.value)} required />
        </div>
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
