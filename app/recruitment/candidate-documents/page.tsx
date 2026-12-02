'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch } from '@/lib/authFetch';
import { displayEgyptianPhone } from '@/lib/recruitmentV2/searchNormalize';
import { CONTACT_RELATIONSHIP_VALUES } from '@/lib/recruitment/types';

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

/** A stored family contact (contacts tab — GET /api/recruitment/candidates/[id]/contacts). */
type StoredContact = {
  contactId: string;
  name: string;
  relationship: string;
  relationshipOther: string;
  phone: string;
};

/** One contact slot in the insurance form (2 required + 1 optional). */
type FamilyContactForm = {
  name: string;
  relationship: string;
  relationshipOther: string;
  phone: string;
};

const emptyFamilyContact = (): FamilyContactForm => ({
  name: '',
  relationship: '',
  relationshipOther: '',
  phone: '',
});

async function fetchStoredContacts(candidateId: string): Promise<StoredContact[]> {
  const res = await authFetch(
    `/api/recruitment/candidates/${encodeURIComponent(candidateId)}/contacts`
  );
  const json = await res.json();
  if (!json.success) throw new Error(json.error || 'تعذر قراءة جهات اتصال الأهل المسجلة');
  return Array.isArray(json.data) ? (json.data as StoredContact[]) : [];
}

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
  // Fix 6 — real family contacts (name + relationship + phone) instead
  // of the old count-only input: 2 required slots + 1 optional.
  const [familyContacts, setFamilyContacts] = useState<FamilyContactForm[]>([
    emptyFamilyContact(),
    emptyFamilyContact(),
    emptyFamilyContact(),
  ]);
  const [contacts, setContacts] = useState<StoredContact[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  // Stored contacts are display-only here (best-effort: a contacts-tab
  // failure must not block the documents themselves).
  const loadContacts = useCallback(async (id: string) => {
    try {
      setContacts(await fetchStoredContacts(id));
    } catch {
      // Keep the current list; the documents load below still proceeds.
    }
  }, []);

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
      await loadContacts(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }, [loadContacts]);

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

  function updateFamilyContact(index: number, patch: Partial<FamilyContactForm>) {
    setFamilyContacts((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)));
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
    if (!candidateId) {
      setError('اختار المرشح أولاً');
      return;
    }
    setLoading(true);
    try {
      // Fix 6 — insurance declaration: save the REAL contacts first,
      // then upload the document with familyContactsCount = the total
      // active contacts. Any contact failure stops the upload.
      let familyContactsCount: number | null = null;
      if (docType === 'insurance_declaration') {
        // (1) Fresh GET first: count the contacts already stored.
        const stored = await fetchStoredContacts(candidateId);
        setContacts(stored);
        const entered = familyContacts.filter(
          (c) => c.name.trim() || c.phone.trim() || c.relationship.trim() || c.relationshipOther.trim()
        );
        entered.forEach((c, i) => {
          if (!c.name.trim() || !c.phone.trim()) {
            throw new Error(`جهة الاتصال ${i + 1}: الاسم ورقم الهاتف مطلوبان`);
          }
          if (!(CONTACT_RELATIONSHIP_VALUES as readonly string[]).includes(c.relationship)) {
            throw new Error(`جهة الاتصال ${i + 1}: اختار صلة القرابة`);
          }
          if (c.relationship === 'أخرى' && !c.relationshipOther.trim()) {
            throw new Error(`جهة الاتصال ${i + 1}: وضّح صلة القرابة عند اختيار "أخرى"`);
          }
        });
        if (stored.length + entered.length < 2) {
          throw new Error(
            `سجّل جهتَي اتصال على الأقل من الأهل قبل رفع الإقرار — المسجل حالياً ${stored.length}، املأ بيانات جهتين`
          );
        }
        if (stored.length + entered.length > 3) {
          throw new Error(
            `الحد الأقصى 3 جهات اتصال — المسجل حالياً ${stored.length}، احذف بيانات زائدة قبل الرفع`
          );
        }
        // (2) Save each entered contact; a failure shows the error and
        // the document is NOT uploaded.
        for (const c of entered) {
          const res = await authFetch(
            `/api/recruitment/candidates/${encodeURIComponent(candidateId)}/contacts`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name: c.name.trim(),
                relationship: c.relationship,
                relationshipOther: c.relationshipOther.trim(),
                phone: c.phone.trim(),
              }),
            }
          );
          const json = await res.json();
          if (!json.success) throw new Error(json.error || 'تعذر حفظ جهة اتصال');
        }
        familyContactsCount = stored.length + entered.length;
      }

      const form = new FormData();
      form.set('candidateId', candidateId);
      form.set('docType', docType);
      form.set('photo', file);
      if (docType === 'receipt') {
        form.set('amountEgp', amountEgp);
        form.set('dateIso', dateIso);
      }
      if (docType === 'insurance_declaration' && familyContactsCount != null) {
        form.set('familyContactsCount', String(familyContactsCount));
      }
      const res = await authFetch('/api/recruitment-v2/documents', { method: 'POST', body: form });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل رفع المستند');

      // Fix 9 — the server returns the fresh docs list (data.docs).
      // Claim success ONLY if it contains the newly created docId;
      // otherwise show an error and fall back to a reload (no success
      // message). No redundant load() after a confirmed upload — the
      // response docs are already fresh.
      const returnedDocs: DocRow[] | undefined = Array.isArray(json.data?.docs)
        ? (json.data.docs as DocRow[])
        : undefined;
      const newDocId: string | undefined = json.data?.doc?.docId;
      if (returnedDocs && newDocId) {
        if (!returnedDocs.some((d) => d.docId === newDocId)) {
          await load(candidateId);
          throw new Error('تم الرفع لكن لم يظهر السجل — حدّث الصفحة أو أعد المحاولة');
        }
        setDocs(returnedDocs);
        setComplete(!!json.data.papersComplete);
        setMissingLabels(json.data.missingLabelsAr || []);
        setOkMsg(
          json.data.papersStatusWriteFailed
            ? 'تم رفع المستند. — تنبيه: تعذّر تحديث حالة الورق في الشيت، وستُحدَّث تلقائياً عند تسجيل المحاضرة.'
            : 'تم رفع المستند.'
        );
        if (fileRef.current) fileRef.current.value = '';
        if (docType === 'insurance_declaration') {
          setFamilyContacts([emptyFamilyContact(), emptyFamilyContact(), emptyFamilyContact()]);
          await loadContacts(candidateId);
        }
      } else {
        // Older response shape without docs — fall back to a reload.
        await load(candidateId);
        setOkMsg('تم رفع المستند.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      // Runs on every path (success, server error, confirmation failure)
      // so the button always re-enables.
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
                    <span className="text-sm opacity-70" dir="ltr"> — {displayEgyptianPhone(m.phone)}</span>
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
            <p className="text-sm opacity-70" dir="ltr">{displayEgyptianPhone(candidate.phone)}</p>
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
            <h2 className="font-bold mb-3">جهات اتصال الأهل المسجلة ({contacts.length})</h2>
            {contacts.length === 0 ? (
              <p className="text-sm opacity-70">لا توجد جهات اتصال مسجلة بعد — سجّل جهتين على الأقل عند رفع إقرار التأمين (مطلوب 2، حد أقصى 3).</p>
            ) : (
              <ul className="text-sm space-y-1">
                {contacts.map((c) => (
                  <li key={c.contactId}>
                    <span className="font-bold">{c.name}</span>
                    {' — '}
                    {c.relationship}
                    {c.relationship === 'أخرى' && c.relationshipOther ? ` (${c.relationshipOther})` : ''}
                    {' — '}
                    <span dir="ltr">{displayEgyptianPhone(c.phone)}</span>
                  </li>
                ))}
              </ul>
            )}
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
                <div className="grid gap-3 rounded-lg border border-white/10 p-3">
                  <p className="text-sm font-bold">جهات اتصال الأهل في الإقرار (مطلوب 2 على الأقل — حد أقصى 3)</p>
                  <p className="text-xs opacity-70">
                    المسجل حالياً: {contacts.length}
                    {contacts.length < 2
                      ? ' — سجّل جهتين قبل رفع الإقرار (املأ البيانات تحت، وهتتحفظ بأسمائها وأرقامها قبل رفع الصورة).'
                      : ' — مكتمل الحد الأدنى، تقدر تضيف جهة تالتة اختيارية.'}
                  </p>
                  {familyContacts.map((c, i) => (
                    <fieldset key={i} className="grid gap-2 rounded-lg bg-black/20 p-3">
                      <legend className="text-sm font-bold px-1">
                        {i < 2 ? `جهة اتصال ${i + 1} (مطلوبة)` : 'جهة اتصال 3 (اختيارية)'}
                      </legend>
                      <label className="grid gap-1 text-sm">
                        الاسم *
                        <input
                          value={c.name}
                          onChange={(e) => updateFamilyContact(i, { name: e.target.value })}
                          className="rounded-lg bg-black/30 border border-white/10 px-3 py-2"
                          placeholder="اسم جهة الاتصال"
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        صلة القرابة *
                        <select
                          value={c.relationship}
                          onChange={(e) => updateFamilyContact(i, { relationship: e.target.value })}
                          className="rounded-lg bg-black/30 border border-white/10 px-3 py-2"
                        >
                          <option value="">اختار صلة القرابة</option>
                          {CONTACT_RELATIONSHIP_VALUES.map((r) => (
                            <option key={r} value={r}>{r}</option>
                          ))}
                        </select>
                      </label>
                      {c.relationship === 'أخرى' ? (
                        <label className="grid gap-1 text-sm">
                          وضّح صلة القرابة *
                          <input
                            value={c.relationshipOther}
                            onChange={(e) => updateFamilyContact(i, { relationshipOther: e.target.value })}
                            className="rounded-lg bg-black/30 border border-white/10 px-3 py-2"
                            placeholder="مثال: ابن عم / جار"
                          />
                        </label>
                      ) : null}
                      <label className="grid gap-1 text-sm">
                        رقم الهاتف *
                        <input
                          value={c.phone}
                          onChange={(e) => updateFamilyContact(i, { phone: e.target.value })}
                          inputMode="tel"
                          dir="ltr"
                          className="rounded-lg bg-black/30 border border-white/10 px-3 py-2 text-right"
                          placeholder="01xxxxxxxxx"
                        />
                      </label>
                    </fieldset>
                  ))}
                </div>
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
