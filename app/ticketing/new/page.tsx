'use client';

import { authFetch } from '@/lib/authFetch';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getStoredUser } from '@/lib/clientSession';
import {
  ORDER_ISSUE_CATEGORIES,
  ORDER_ISSUE_CATEGORY_LABELS_AR,
  TICKET_TYPES,
  TICKET_TYPE_LABELS_AR,
  type TicketType } from '@/lib/ticketing/types';
import { ZONE_OPTIONS } from '@/lib/zones';

export default function NewTicketPage() {
  const router = useRouter();
  const [type, setType] = useState<TicketType>('general_request');
  const [zone, setZone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [files, setFiles] = useState<FileList | null>(null);
  const [restoredFileCount, setRestoredFileCount] = useState(0);
  const [ready, setReady] = useState(false);
  const [draftAvailable, setDraftAvailable] = useState(false);
  const requestId = useRef('');
  const draftKey = useRef('');

  const [fields, setFields] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    async function initialize() {
    let user = getStoredUser();
    if (!user?.code) {
      try {
        const response = await authFetch('/api/auth/verify');
        if (response.ok) user = await response.json();
      } catch { /* The form can still be filled while authentication recovers. */ }
    }
    if (cancelled) return;
    draftKey.current = user?.code ? `ticket-draft:${user.role || ''}:${user.code}` : '';
    try {
      const draft = draftKey.current ? JSON.parse(sessionStorage.getItem(draftKey.current) || 'null') : null;
      if (draft && TICKET_TYPES.includes(draft.type)) {
        setType(draft.type);
        if (typeof draft.zone === 'string') setZone(draft.zone);
        if (draft.fields && typeof draft.fields === 'object' && !Array.isArray(draft.fields)) {
          setFields(Object.fromEntries(Object.entries(draft.fields).filter(([,value]) => typeof value === 'string')) as Record<string,string>);
        }
        if (typeof draft.requestId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draft.requestId)) requestId.current = draft.requestId;
        if (Number.isInteger(draft.fileCount) && draft.fileCount > 0) setRestoredFileCount(draft.fileCount);
      }
    } catch { /* A disabled or damaged session store must not block the form. */ }
    if (!requestId.current) requestId.current = crypto.randomUUID();
    setReady(true);
    }
    void initialize();
    return () => {cancelled = true;};
  }, []);

  useEffect(() => {
    if (!ready || !draftKey.current) return;
    try {
      sessionStorage.setItem(draftKey.current, JSON.stringify({type,zone,fields,requestId:requestId.current,fileCount:restoredFileCount || files?.length || 0}));
      setDraftAvailable(true);
    } catch { setDraftAvailable(false); }
  }, [ready,type,zone,fields,files,restoredFileCount]);

  const setField = (k: string, v: string) => setFields((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const payload: Record<string, unknown> = { type, zone, ...fields };
      if (type === 'rider_suspension' && fields.suspensionDays) {
        payload.suspensionDays = Number(fields.suspensionDays);
      }
      if (type === 'order_issue' && !fields.issueCategory) {
        throw new Error('فئة المشكلة مطلوبة');
      }
      if (type === 'general_request' && (!fields.subject || !fields.description)) {
        throw new Error('الموضوع والوصف مطلوبان');
      }
      if (restoredFileCount > 0 && files?.length !== restoredFileCount) {
        throw new Error(`أعد اختيار المرفقات وعددها ${restoredFileCount} قبل الإرسال؛ المتصفح لا يحتفظ بالملفات بعد تحديث الصفحة.`);
      }

      const form = new FormData();
      form.append('data', JSON.stringify(payload));
      if (files) {
        Array.from(files).forEach((f) => form.append('files', f));
      }

      const res = await authFetch('/api/ticketing', {
        method: 'POST',
        headers: {'Idempotency-Key':requestId.current},
        body: form });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل الإرسال');
      try { if (draftKey.current) sessionStorage.removeItem(draftKey.current); } catch { /* ignore */ }
      router.push(`/ticketing/${json.data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطأ');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="max-w-2xl space-y-4">
      <label className="block text-sm">
        نوع الطلب
        <select
          className="mt-1 w-full rounded-lg bg-white/5 border border-white/10 p-2"
          value={type}
          onChange={(e) => setType(e.target.value as TicketType)}
        >
          {TICKET_TYPES.map((t) => (
            <option key={t} value={t}>
              {TICKET_TYPE_LABELS_AR[t]}
            </option>
          ))}
        </select>
      </label>

      <label className="block text-sm">
        المنطقة *
        <select
          required
          className="mt-1 w-full rounded-lg bg-white/5 border border-white/10 p-2"
          value={zone}
          onChange={(e) => setZone(e.target.value)}
        >
          <option value="">اختر المنطقة</option>
          {ZONE_OPTIONS.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      </label>

      {type === 'order_issue' && (
        <>
          <Field label="كود الطيار" value={fields.riderId} onChange={(v) => setField('riderId', v)} />
          <Field label="اسم الطيار" value={fields.riderName} onChange={(v) => setField('riderName', v)} />
          <Field label="رقم الطلب" value={fields.orderId} onChange={(v) => setField('orderId', v)} />
          <Field label="تاريخ الطلب" value={fields.orderDate} onChange={(v) => setField('orderDate', v)} />
          <label className="block text-sm">
            فئة المشكلة *
            <select
              required
              className="mt-1 w-full rounded-lg bg-white/5 border border-white/10 p-2"
              value={fields.issueCategory || ''}
              onChange={(e) => setField('issueCategory', e.target.value)}
            >
              <option value="">اختر</option>
              {ORDER_ISSUE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {ORDER_ISSUE_CATEGORY_LABELS_AR[c]}
                </option>
              ))}
            </select>
          </label>
          <TextArea label="الوصف *" required value={fields.description} onChange={(v) => setField('description', v)} />
        </>
      )}

      {type === 'security_clearance' && (
        <>
          <Field label="كود الطيار" value={fields.riderId} onChange={(v) => setField('riderId', v)} />
          <Field label="اسم الطيار" value={fields.riderName} onChange={(v) => setField('riderName', v)} />
          <Field label="الرقم القومي" value={fields.nationalId} onChange={(v) => setField('nationalId', v)} />
          <TextArea label="ملاحظات" value={fields.notes} onChange={(v) => setField('notes', v)} />
        </>
      )}

      {type === 'rider_suspension' && (
        <>
          <Field label="كود الطيار" value={fields.riderId} onChange={(v) => setField('riderId', v)} />
          <Field label="اسم الطيار" value={fields.riderName} onChange={(v) => setField('riderName', v)} />
          <TextArea label="سبب الإيقاف *" required value={fields.suspensionReason} onChange={(v) => setField('suspensionReason', v)} />
          <Field label="تاريخ البداية" type="date" value={fields.suspensionStartDate} onChange={(v) => setField('suspensionStartDate', v)} />
          <Field label="تاريخ النهاية" type="date" value={fields.suspensionEndDate} onChange={(v) => setField('suspensionEndDate', v)} />
          <Field label="عدد الأيام" type="number" value={fields.suspensionDays} onChange={(v) => setField('suspensionDays', v)} />
          <TextArea label="ملاحظات" value={fields.notes} onChange={(v) => setField('notes', v)} />
        </>
      )}

      {type === 'general_request' && (
        <>
          <Field label="الموضوع *" required value={fields.subject} onChange={(v) => setField('subject', v)} />
          <TextArea label="الوصف *" required value={fields.description} onChange={(v) => setField('description', v)} />
        </>
      )}

      <label className="block text-sm">
        مرفقات (PDF, PNG, JPG — حتى 16MB لكل ملف)
        <input
          type="file"
          multiple
          accept=".pdf,.png,.jpg,.jpeg,image/png,image/jpeg,application/pdf"
          className="mt-1 block w-full text-sm"
          onChange={(e) => setFiles(e.target.files)}
        />
      </label>

      {draftAvailable ? <p className="text-xs text-slate-400">تُحفظ بيانات الطلب مؤقتًا في هذه الجلسة حتى الإرسال. بعد تحديث الصفحة أعد اختيار المرفقات.</p> : <p className="text-xs text-slate-400">لا تغلق الصفحة قبل إرسال الطلب؛ الحفظ المؤقت غير متاح حاليًا.</p>}

      {error && <p className="text-sm text-red-400">{error}</p>}

      <button
        type="submit"
        disabled={loading || !ready}
        className="px-6 py-2 rounded-lg bg-gradient-to-l from-cyan-500 to-purple-500 text-black font-medium disabled:opacity-50"
      >
        {loading ? 'جاري الإرسال…' : 'إرسال الطلب'}
      </button>
    </form>
  );
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  required }: {
  label: string;
  value?: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="block text-sm">
      {label}
      <input
        type={type}
        required={required}
        className="mt-1 w-full rounded-lg bg-white/5 border border-white/10 p-2"
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function TextArea({
  label,
  value,
  onChange,
  required }: {
  label: string;
  value?: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  return (
    <label className="block text-sm">
      {label}
      <textarea
        required={required}
        rows={4}
        className="mt-1 w-full rounded-lg bg-white/5 border border-white/10 p-2"
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
