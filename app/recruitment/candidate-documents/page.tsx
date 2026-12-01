'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch } from '@/lib/authFetch';

const PAPER_TYPES = [
  { type: 'id_card_front', label: 'بطاقة الرقم القومي — الوجه' },
  { type: 'id_card_back', label: 'بطاقة الرقم القومي — الظهر' },
  { type: 'license_front', label: 'رخصة القيادة — الوجه (للموتوسيكل فقط)' },
  { type: 'license_back', label: 'رخصة القيادة — الظهر (للموتوسيكل فقط)' },
  { type: 'uniform_selfie', label: 'صورة باليونيفورم (سيلفي)' },
  { type: 'white_background_photo', label: 'صورة خلفية بيضاء' },
  { type: 'insurance_declaration', label: 'إقرار التأمين ضد الحوادث (ببيانات الأهل)' },
  { type: 'receipt', label: 'إيصال أمانة 10,000 جنيه (نفس الإيصال مرتين = 20,000)' },
  { type: 'nda_pledge', label: 'تعهد عدم النشر بعلامة طلبات / اليونيفورم' },
  { type: 'social_media_papers', label: 'أوراق السوشيال ميديا' },
] as const;

/** Legacy rows ('id_card' / 'license') count as the front side (P1-6 compat). */
const LEGACY_TO_FRONT: Record<string, string> = {
  id_card: 'id_card_front',
  license: 'license_front',
};

const isLicenseType = (t: string) => t === 'license_front' || t === 'license_back';

type DocRow = {
  docId: string;
  docType: string;
  driveFileName: string;
  amountEgp: number | null;
  dateIso: string;
  uploadedAt: string;
};

export default function CandidateDocumentsPage() {
  const [candidateId, setCandidateId] = useState('');
  const [candidateInput, setCandidateInput] = useState('');
  // P2-14: search by name/phone (the page used to accept only a pasted
  // candidateId). Results are picked to load that candidate's docs.
  const [searchInput, setSearchInput] = useState('');
  const [searchResults, setSearchResults] = useState<
    Array<{ candidateId: string; fullName: string; phone: string; governorate: string }>
  >([]);
  const [searching, setSearching] = useState(false);
  const [searchDone, setSearchDone] = useState(false);
  const [candidate, setCandidate] = useState<{ fullName: string; phone: string; governorate: string; vehicleType?: string; vehiclePlan?: string } | null>(null);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [complete, setComplete] = useState(false);
  const [missingLabels, setMissingLabels] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  const [docType, setDocType] = useState<string>('id_card_front');
  const [amountEgp, setAmountEgp] = useState('10000');
  const [dateIso, setDateIso] = useState('');
  const [familyCount, setFamilyCount] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch(`/api/recruitment-v2/documents?candidateId=${encodeURIComponent(id)}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل المستندات');
      setCandidateId(id);
      setCandidate(json.data.candidate ?? null);
      setDocs(json.data.docs || []);
      setComplete(!!json.data.papersComplete);
      setMissingLabels(json.data.missingLabelsAr || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = String(params.get('candidateId') ?? '').trim();
    if (id) {
      setCandidateInput(id);
      void load(id);
    }
  }, [load]);

  async function runSearch(q: string) {
    const query = q.trim();
    if (!query) return;
    setSearching(true);
    setSearchDone(false);
    setError('');
    try {
      const res = await authFetch(`/api/recruitment-v2/documents?search=${encodeURIComponent(query)}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر البحث');
      setSearchResults(json.data.matches || []);
      setSearchDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setSearching(false);
    }
  }

  async function submitUpload(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setOkMsg('');
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError('اختار صورة المستند أولاً');
      return;
    }
    const form = new FormData();
    form.set('candidateId', candidateId);
    form.set('docType', docType);
    form.set('photo', file);
    if (docType === 'receipt') {
      form.set('amountEgp', amountEgp);
      form.set('dateIso', dateIso);
    }
    if (docType === 'insurance_declaration') {
      form.set('familyContactsCount', familyCount);
    }
    setLoading(true);
    try {
      const res = await authFetch('/api/recruitment-v2/documents', { method: 'POST', body: form });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل رفع المستند');
      setOkMsg('تم رفع المستند.');
      setDocs(json.data.docs ?? docs);
      setComplete(!!json.data.papersComplete);
      setMissingLabels(json.data.missingLabelsAr || []);
      if (fileRef.current) fileRef.current.value = '';
      await load(candidateId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }

  const docsByType = (type: string) =>
    docs.filter((d) => d.docType === type || LEGACY_TO_FRONT[d.docType] === type);

  // License is required only for motorcycle riders: the recorded
  // vehiclePlan (col 57) decides when present — bicycle and
  // rent/installments riders need no license; vehicleType (col 22) is
  // the legacy fallback for rows without a plan.
  const vehiclePlan = String(candidate?.vehiclePlan ?? '').trim();
  const isBicycle = String(candidate?.vehicleType ?? '').trim() === 'عجلة';
  const needsLicense = vehiclePlan
    ? vehiclePlan === 'موتوسيكل'
    : !isBicycle;
  const visiblePaperTypes = PAPER_TYPES.filter((p) => needsLicense || !isLicenseType(p.type));
  useEffect(() => {
    if (!needsLicense && isLicenseType(docType)) setDocType('id_card_front');
  }, [needsLicense, docType]);

  return (
    <div dir="rtl" lang="ar" className="space-y-4">
      {error ? <div className="rounded-lg bg-red-900/40 border border-red-500/40 p-3 text-sm">{error}</div> : null}
      {okMsg ? <div className="rounded-lg bg-emerald-900/40 border border-emerald-500/40 p-3 text-sm">{okMsg}</div> : null}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const id = candidateInput.trim();
          if (id) void load(id);
        }}
        className="flex gap-2"
      >
        <input
          value={candidateInput}
          onChange={(e) => setCandidateInput(e.target.value)}
          className="flex-1 rounded-lg bg-black/30 border border-white/10 px-3 py-2 text-sm"
          placeholder="معرّف المرشح (candidateId)"
        />
        <button type="submit" className="rounded-lg bg-white/10 px-4 py-2 text-sm font-bold">عرض</button>
      </form>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runSearch(searchInput);
        }}
        className="flex gap-2"
      >
        <input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="flex-1 rounded-lg bg-black/30 border border-white/10 px-3 py-2 text-sm"
          placeholder="أو ابحث بالاسم أو رقم الهاتف"
        />
        <button type="submit" disabled={searching} className="rounded-lg bg-white/10 px-4 py-2 text-sm font-bold disabled:opacity-50">
          {searching ? 'جارٍ البحث…' : 'بحث'}
        </button>
      </form>

      {searchDone ? (
        <div className="rounded-xl border border-[rgba(255,255,255,0.10)] p-3">
          {searchResults.length === 0 ? (
            <p className="text-sm opacity-70">لا توجد نتائج مطابقة — جرّب الاسم أو رقم الهاتف، أو الصق معرّف المرشح فوق.</p>
          ) : (
            <ul className="divide-y divide-white/5">
              {searchResults.map((m) => (
                <li key={m.candidateId}>
                  <button
                    type="button"
                    onClick={() => {
                      setCandidateInput(m.candidateId);
                      void load(m.candidateId);
                    }}
                    className="w-full text-right py-2 hover:bg-white/5 rounded px-1"
                  >
                    <span className="font-bold text-sm">{m.fullName}</span>
                    <span className="text-sm opacity-70" dir="ltr"> — {m.phone}</span>
                    <span className="text-sm opacity-70"> — {m.governorate}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {loading && !candidate ? <p>جاري التحميل…</p> : null}

      {candidate ? (
        <>
          <section className="rounded-xl border border-[rgba(255,255,255,0.10)] p-4">
            <h2 className="font-bold">{candidate.fullName}</h2>
            <p className="text-sm opacity-70" dir="ltr">{candidate.phone}</p>
            <p className="text-sm opacity-70">{candidate.governorate}{candidate.vehicleType ? ` — ${candidate.vehicleType}` : ''}{candidate.vehiclePlan ? ` — ${candidate.vehiclePlan}` : ''}</p>
            {isBicycle ? (
              <p className="text-sm text-cyan-300 mt-1">شغال بعجلة — الرخصة مش مطلوبة، البطاقة بس (وجه وظهر).</p>
            ) : null}
            {!needsLicense && !isBicycle && vehiclePlan ? (
              <p className="text-sm text-cyan-300 mt-1">معهوش مركبة لسه ({vehiclePlan}) — الرخصة مش مطلوبة دلوقتي، هتتحدد لما يستلم مركبة.</p>
            ) : null}
            <p className="mt-2 text-sm">
              الورق:{' '}
              {complete ? (
                <span className="text-emerald-300 font-bold">مكتمل — جاهز لتسجيل المحاضرة</span>
              ) : (
                <span className="text-amber-300">غير مكتمل — الناقص: {missingLabels.join('، ') || '—'}</span>
              )}
            </p>
            <p className="text-xs opacity-60 mt-1">
              الورق لازم يكون مكتمل قبل تسجيل المحاضرة، إلا باستثناء من محمد (مدير النظام).
            </p>
          </section>

          <section className="rounded-xl border border-[rgba(255,255,255,0.10)] p-4">
            <h2 className="font-bold mb-3">رفع مستند</h2>
            <form onSubmit={submitUpload} className="grid gap-3">
              <label className="grid gap-1 text-sm">
                نوع المستند
                <select value={docType} onChange={(e) => setDocType(e.target.value)} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2">
                  {visiblePaperTypes.map((p) => (
                    <option key={p.type} value={p.type}>{p.label}</option>
                  ))}
                </select>
              </label>
              {docType === 'receipt' ? (
                <>
                  <label className="grid gap-1 text-sm">
                    مبلغ الإيصال (جنيه) *
                    <input value={amountEgp} onChange={(e) => setAmountEgp(e.target.value)} inputMode="numeric" className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" />
                  </label>
                  <label className="grid gap-1 text-sm">
                    تاريخ الإيصال *
                    <input type="date" value={dateIso} onChange={(e) => setDateIso(e.target.value)} className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" />
                  </label>
                  <p className="text-xs opacity-70">إيصال الأمانة 10,000 جنيه — نفس الإيصال بيتوقع مرتين (20,000 إجمالي). ارفع صورة لكل نسخة.</p>
                </>
              ) : null}
              {docType === 'insurance_declaration' ? (
                <label className="grid gap-1 text-sm">
                  عدد جهات اتصال الأهل في الإقرار
                  <input value={familyCount} onChange={(e) => setFamilyCount(e.target.value)} inputMode="numeric" className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" placeholder="2 على الأقل" />
                </label>
              ) : null}
              <label className="grid gap-1 text-sm">
                صورة المستند *
                <input ref={fileRef} type="file" accept="image/*" className="rounded-lg bg-black/30 border border-white/10 px-3 py-2" />
              </label>
              <button type="submit" disabled={loading} className="rounded-lg bg-gradient-to-l from-cyan-400 to-purple-500 text-black font-bold py-2 disabled:opacity-50">
                {loading ? 'جاري الرفع…' : 'رفع المستند'}
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-[rgba(255,255,255,0.10)] p-4">
            <h2 className="font-bold mb-3">المستندات المرفوعة ({docs.length})</h2>
            {visiblePaperTypes.map((p) => {
              const list = docsByType(p.type);
              return (
                <div key={p.type} className="py-2 border-b border-white/5 last:border-0">
                  <div className="text-sm font-bold">{p.label}</div>
                  {list.length === 0 ? (
                    <div className="text-sm opacity-60">لم يُرفع بعد</div>
                  ) : (
                    <ul className="text-sm opacity-80">
                      {list.map((d) => (
                        <li key={d.docId}>
                          {d.driveFileName}
                          {d.amountEgp != null ? ` — ${d.amountEgp} جنيه` : ''}
                          {d.dateIso ? ` — ${d.dateIso}` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </section>
        </>
      ) : null}
    </div>
  );
}
