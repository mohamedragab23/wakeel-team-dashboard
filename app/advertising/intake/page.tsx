'use client';

import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '@/lib/authFetch';
import { INTAKE_GOVERNORATES } from '@/lib/recruitmentV2/governorates';
import { VEHICLE_PLAN_VALUES, type VehiclePlan } from '@/lib/recruitmentV2/vehiclePlan';
import {
  INTAKE_PHOTO_FIELDS,
  intakePhotoDocTypes,
  uploadIntakePhotos,
  type IntakePhotoDocType,
  type IntakePhotoUploadResult,
} from '@/lib/recruitmentV2/intakeUploads';

type Ad = {
  adId: string;
  title: string;
  facebookPage: string;
  whatsappNumber: string;
  active: boolean;
};

type IntakeRow = {
  candidateId: string;
  fullName: string;
  phone: string;
  governorate: string;
  adId: string;
  vehiclePlan?: string;
  vehicleType?: string;
  papersStatus: string;
  appointmentStatus: string;
  contacted: boolean | null;
  lastOutcome: string | null;
  createdAt: string;
};

export default function AdvertisingIntakePage() {
  const [ads, setAds] = useState<Ad[]>([]);
  const [intakes, setIntakes] = useState<IntakeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [governorate, setGovernorate] = useState('');
  const [zone, setZone] = useState('');
  const [adId, setAdId] = useState('');
  const [notes, setNotes] = useState('');
  // P1-4: when the applicant worked at Talabat before, ask for his rider
  // code and link it (validated server-side) after the intake is recorded.
  const [workedBefore, setWorkedBefore] = useState<'نعم' | 'لا'>('لا');
  const [riderCode, setRiderCode] = useState('');
  const [linkConfirmed, setLinkConfirmed] = useState(false);
  const [linkMsg, setLinkMsg] = useState('');
  // Vehicle plan (B1): what the rider will work with — exactly the 4
  // options. Stored in its own candidate column (vehiclePlan, col 57),
  // NOT in vehicleType (see lib/recruitmentV2/vehiclePlan.ts).
  const [vehiclePlan, setVehiclePlan] = useState<VehiclePlan | ''>('');
  // Intake photos (B2): ID front/back, license front/back (motorcycle
  // only), personal photo → stored as white_background_photo. Uploaded
  // through the documents endpoint AFTER the candidate is created, so
  // a failed upload can never lose the candidate record.
  const [photos, setPhotos] = useState<Partial<Record<IntakePhotoDocType, File | null>>>({});
  const [uploadMsg, setUploadMsg] = useState('');
  // Bumps after a successful submit so the file inputs clear too
  // (file inputs are uncontrolled — clearing state alone is not enough).
  const [photoResetKey, setPhotoResetKey] = useState(0);

  const visiblePhotoFields = INTAKE_PHOTO_FIELDS.filter(
    (f) => intakePhotoDocTypes(vehiclePlan).includes(f.docType)
  );

  function setPhoto(docType: IntakePhotoDocType, file: File | null) {
    setPhotos((prev) => ({ ...prev, [docType]: file }));
  }

  const [showAdForm, setShowAdForm] = useState(false);
  const [adTitle, setAdTitle] = useState('');
  const [adPage, setAdPage] = useState('');
  const [adWhatsapp, setAdWhatsapp] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [adsRes, intakesRes] = await Promise.all([
        authFetch('/api/recruitment-v2/ads'),
        authFetch('/api/recruitment-v2/intake'),
      ]);
      const adsJson = await adsRes.json();
      const intakesJson = await intakesRes.json();
      if (!adsJson.success) throw new Error(adsJson.error || 'تعذر تحميل الإعلانات');
      if (!intakesJson.success) throw new Error(intakesJson.error || 'تعذر تحميل إدخالاتك');
      setAds(adsJson.data || []);
      setIntakes(intakesJson.data || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function linkRiderCode(candidateId: string, code: string) {
    try {
      const res = await authFetch(`/api/recruitment/candidates/${encodeURIComponent(candidateId)}/link-rider-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riderCode: code,
          confirmRiderCode: code,
          confirmLiveRiderExists: true,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل ربط كود المندوب');
      setLinkMsg(`تم ربط كود المندوب ${json.data?.riderCode ?? code} بالمتقدم.`);
    } catch (err) {
      setLinkMsg(
        `المتقدم اتسجل، بس ربط كود المندوب فشل: ${err instanceof Error ? err.message : 'خطأ'} — مسئول التعيينات هيربط الكود.`
      );
    }
  }

  async function uploadPhotos(candidateId: string): Promise<IntakePhotoUploadResult[]> {
    return uploadIntakePhotos(candidateId, photos, async (id, docType, file) => {
      const form = new FormData();
      form.set('candidateId', id);
      form.set('docType', docType);
      form.set('photo', file);
      const res = await authFetch('/api/recruitment-v2/documents', { method: 'POST', body: form });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل رفع المستند');
    });
  }

  async function submitIntake(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setOkMsg('');
    setLinkMsg('');
    setUploadMsg('');
    setSaving(true);
    try {
      const selectedAd = ads.find((a) => a.adId === adId);
      const res = await authFetch('/api/recruitment-v2/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          phone,
          governorate,
          zone,
          adId,
          adTitle: selectedAd?.title || '',
          notes,
          workedBefore,
          vehiclePlan,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل تسجيل المتقدم');
      const createdId = String(json.data?.candidateId ?? '');
      const code = riderCode.trim();
      if (workedBefore === 'نعم' && code && linkConfirmed && createdId) {
        await linkRiderCode(createdId, code);
      }
      // Candidate first, photos second: a Drive failure here can never
      // lose the candidate — each file reports its own result and the
      // manager uploads the failures at the office.
      if (createdId) {
        const results = await uploadPhotos(createdId);
        if (results.length > 0) {
          const failed = results.filter((r) => !r.ok);
          setUploadMsg(
            failed.length === 0
              ? `تم رفع صور المتقدم (${results.length}) — الورق ده متسجل خلاص ومسئول التعيينات هيرفع بس اللي ناقص في المكتب.`
              : `الصور: ${results.filter((r) => r.ok).map((r) => r.labelAr).join('، ') || 'لم يُرفع شيء'} — واللي فشل: ${failed.map((r) => `${r.labelAr} (${r.error})`).join('، ')} — المتقدم متسجل خلاص، ومسئول التعيينات هيرفع الصور دي في المكتب.`
          );
        }
      }
      setOkMsg(
        json.data?.notifiedManager
          ? 'تم تسجيل المتقدم وإشعار مسئول التعيينات في محافظته.'
          : 'تم تسجيل المتقدم — لم يتم العثور على مسئول تعيينات مسجل لهذه المحافظة، وتم إرسال الإشعار عام.'
      );
      setFullName('');
      setPhone('');
      setZone('');
      setAdId('');
      setNotes('');
      setWorkedBefore('لا');
      setRiderCode('');
      setLinkConfirmed(false);
      setVehiclePlan('');
      setPhotos({});
      setPhotoResetKey((k) => k + 1);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSaving(false);
    }
  }

  async function submitAd(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await authFetch('/api/recruitment-v2/ads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: adTitle, facebookPage: adPage, whatsappNumber: adWhatsapp }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل تسجيل الإعلان');
      setAdTitle('');
      setAdPage('');
      setAdWhatsapp('');
      setShowAdForm(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    }
  }

  if (loading) return <p>جاري التحميل…</p>;

  return (
    <div dir="rtl" lang="ar" className="space-y-6">
      {error ? <div className="rounded-lg bg-red-900/40 border border-red-500/40 p-3 text-sm">{error}</div> : null}
      {okMsg ? <div className="rounded-lg bg-emerald-900/40 border border-emerald-500/40 p-3 text-sm">{okMsg}</div> : null}
      {uploadMsg ? <div className="rounded-lg bg-amber-900/40 border border-amber-500/40 p-3 text-sm">{uploadMsg}</div> : null}
      {linkMsg ? <div className="rounded-lg bg-amber-900/40 border border-amber-500/40 p-3 text-sm">{linkMsg}</div> : null}

      <section className="rounded-xl border border-[rgba(255,255,255,0.10)] p-4">
        <h2 className="font-bold mb-3">تسجيل متقدم جديد</h2>
        <form onSubmit={submitIntake} className="grid gap-3">
          <label className="grid gap-1 text-sm">
            الاسم *
            <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="اسم المتقدم" />
          </label>
          <label className="grid gap-1 text-sm">
            التليفون *
            <input required value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="01xxxxxxxxx" />
          </label>
          <label className="grid gap-1 text-sm">
            المحافظة *
            <select required value={governorate} onChange={(e) => setGovernorate(e.target.value)} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2">
              <option value="">— اختاري المحافظة —</option>
              {INTAKE_GOVERNORATES.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            المنطقة / الزون
            <input value={zone} onChange={(e) => setZone(e.target.value)} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="مثال: سموحة" />
          </label>
          <label className="grid gap-1 text-sm">
            هيشتغل بإيه؟ *
            <select required value={vehiclePlan} onChange={(e) => {
              const v = e.target.value as VehiclePlan | '';
              setVehiclePlan(v);
              // Dropping off motorcycle clears any license files picked.
              if (v !== 'موتوسيكل') {
                setPhotos((prev) => ({ ...prev, license_front: null, license_back: null }));
              }
            }} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2">
              <option value="">— اختاري —</option>
              {VEHICLE_PLAN_VALUES.map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            اشتغل في طلبات قبل كده؟
            <select value={workedBefore} onChange={(e) => setWorkedBefore(e.target.value as 'نعم' | 'لا')} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2">
              <option value="لا">لا</option>
              <option value="نعم">نعم</option>
            </select>
          </label>
          {workedBefore === 'نعم' ? (
            <>
              <label className="grid gap-1 text-sm">
                كود المندوب في طلبات
                <input value={riderCode} onChange={(e) => setRiderCode(e.target.value)} dir="ltr" className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="مثال: 4811093" />
              </label>
              {riderCode.trim() ? (
                <label className="flex items-start gap-2 text-sm opacity-90">
                  <input type="checkbox" checked={linkConfirmed} onChange={(e) => setLinkConfirmed(e.target.checked)} className="mt-1" />
                  <span>أؤكد إن الكود ده هو كود المتقدم في طلبات — الكود هيتربط بالمتقدم بعد تسجيله، والربط بيتأكد من ورقة المناديب قبل الحفظ.</span>
                </label>
              ) : null}
            </>
          ) : null}
          <label className="grid gap-1 text-sm">
            الإعلان / الصفحة اللي جه منها
            <select value={adId} onChange={(e) => setAdId(e.target.value)} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2">
              <option value="">— بدون إعلان محدد —</option>
              {ads.filter((a) => a.active).map((a) => (
                <option key={a.adId} value={a.adId}>{a.title} — {a.facebookPage || a.whatsappNumber}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            ملاحظات
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="أي تفاصيل من المحادثة" />
          </label>
          <fieldset className="grid gap-3 rounded-lg border border-white/10 p-3">
            <legend className="text-sm font-bold px-1">صور المتقدم (اختياري — لو بعتها على واتساب)</legend>
            <p className="text-xs opacity-70">
              الصور بتترفع بعد تسجيل المتقدم، وبتتسجل في ورقه على طول — مسئول التعيينات هيرفع في المكتب بس اللي ناقص.
              الصورة الشخصية بتتسجل كصورة خلفية بيضاء.
              {vehiclePlan === 'موتوسيكل' ? '' : ' الرخصة بتظهر بس لو هيشتغل بموتوسيكل.'}
            </p>
            {visiblePhotoFields.map((f) => (
              <label key={f.docType} className="grid gap-1 text-sm">
                {f.labelAr}
                <input
                  key={`${f.docType}-${photoResetKey}`}
                  type="file"
                  accept="image/*"
                  onChange={(e) => setPhoto(f.docType, e.target.files?.[0] ?? null)}
                  className="rounded-lg bg-black/30 border border-white/10 px-3 py-2"
                />
                {photos[f.docType] ? <span className="text-xs opacity-70">{photos[f.docType]?.name}</span> : null}
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={saving} className="rounded-lg bg-gradient-to-l from-cyan-400 to-purple-500 text-black font-bold py-2 disabled:opacity-50">
            {saving ? 'جاري التسجيل…' : 'سجّلي المتقدم'}
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-[rgba(255,255,255,0.10)] p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-bold">إعلاناتي وصفحاتي</h2>
          <button onClick={() => setShowAdForm((v) => !v)} className="text-sm underline">+ إعلان جديد</button>
        </div>
        {showAdForm ? (
          <form onSubmit={submitAd} className="grid gap-3 mb-3">
            <input required value={adTitle} onChange={(e) => setAdTitle(e.target.value)} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="عنوان الإعلان *" />
            <input value={adPage} onChange={(e) => setAdPage(e.target.value)} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="اسم صفحة فيسبوك" />
            <input required value={adWhatsapp} onChange={(e) => setAdWhatsapp(e.target.value)} dir="ltr" className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="رقم الواتساب المرتبط بالإعلان *" />
            <button type="submit" className="rounded-lg bg-white/10 py-2 font-bold">حفظ الإعلان</button>
          </form>
        ) : null}
        {ads.length === 0 ? (
          <p className="text-sm opacity-70">لسه مفيش إعلانات مسجلة — سجّلي أول إعلان عشان تربطي المتقدمين بيه.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {ads.map((a) => (
              <li key={a.adId} className="rounded-lg bg-black/20 px-3 py-2">
                <span className="font-bold">{a.title}</span>
                {a.facebookPage ? <span className="opacity-70"> — {a.facebookPage}</span> : null}
                <span className="opacity-70"> — واتساب: {a.whatsappNumber}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-[rgba(255,255,255,0.10)] p-4">
        <h2 className="font-bold mb-3">إدخالاتي ({intakes.length})</h2>
        {intakes.length === 0 ? (
          <p className="text-sm opacity-70">لسه مفيش متقدمين مسجلين.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {intakes.map((row) => (
              <li key={row.candidateId} className="rounded-lg bg-black/20 px-3 py-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-bold">{row.fullName}</span>
                  <span className="opacity-70" dir="ltr">{row.phone}</span>
                </div>
                <div className="opacity-70">{row.governorate}{row.vehiclePlan ? ` — ${row.vehiclePlan}` : ''}</div>
                <div>
                  {row.contacted === null ? (
                    <span className="text-amber-300">لسه مسئول التعيينات ما تواصلش معاه</span>
                  ) : row.contacted ? (
                    <span className="text-emerald-300">تم التواصل — {row.lastOutcome || ''}</span>
                  ) : (
                    <span className="text-red-300">لم يتم التواصل — {row.lastOutcome || ''}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
