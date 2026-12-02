'use client';

import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '@/lib/authFetch';
import { getStoredUser } from '@/lib/clientSession';
import {
  nameMatchesQuery,
  phoneMatchesQuery,
} from '@/lib/recruitmentV2/searchNormalize';

type IntakeRow = {
  candidateId: string;
  fullName: string;
  phone: string;
  governorate: string;
  papersStatus: string;
  lecturePlannedDate: string;
  lectureDate: string;
  lectureAttendance: string;
  lectureConfirmed: string;
  lectureAbsenceReason: string;
  activationStatus: string;
  activationNotActivatedReason: string;
  riderCode: string;
};

/**
 * Phase 3 — lecture + activation workstation (manager / admin).
 * Per intake: register the lecture (papers must be complete — the API
 * enforces the gate; a Mohamed exception field appears only for Mohamed
 * himself), confirm attendance manually, then activate (lecture + 1 day;
 * the RiderCode is read from the import tab, never typed in).
 */
export default function LecturesPage() {
  const [rows, setRows] = useState<IntakeRow[]>([]);
  const [governorate, setGovernorate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [savingId, setSavingId] = useState('');
  const [dates, setDates] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [exceptions, setExceptions] = useState<Record<string, string>>({});
  const [isMohamed, setIsMohamed] = useState(false);
  const [query, setQuery] = useState('');

  // Client-side search by name (Arabic-insensitive) or phone
  // (digit-normalized, so 010… matches a stored 10… number).
  const q = query.trim();
  const filtered = !q
    ? rows
    : rows.filter(
        (r) => nameMatchesQuery(r.fullName, q) || phoneMatchesQuery(r.phone, q)
      );

  useEffect(() => {
    try {
      const u = getStoredUser();
      setIsMohamed(u?.role === 'admin' && u?.code === 'admin');
    } catch {
      setIsMohamed(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/recruitment-v2/contact');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل الإدخالات');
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

  async function callApi(
    url: string,
    body: Record<string, unknown>,
    candidateId: string,
    successMsg: string
  ) {
    setError('');
    setOkMsg('');
    setSavingId(candidateId);
    try {
      const res = await authFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل العملية');
      setOkMsg(successMsg);
      // Fresh state for this candidate: the saved date/reason must not
      // linger and override the reloaded row (P2-10 reschedule).
      setDates((p) => {
        const n = { ...p };
        delete n[candidateId];
        return n;
      });
      setReasons((p) => {
        const n = { ...p };
        delete n[candidateId];
        return n;
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSavingId('');
    }
  }

  // P2-10 — the date field stays available after a lecture is recorded:
  // picking a new date re-registers (reschedules) the lecture. The API
  // re-checks the Friday block + papers gate and clears the old
  // attendance record. `fallbackDate` is the currently registered date,
  // so saving without picking a new date keeps it.
  function registerLecture(candidateId: string, fallbackDate?: string) {
    const lectureDateIso = String(dates[candidateId] ?? '').trim() || String(fallbackDate ?? '').trim();
    if (!lectureDateIso) {
      setError('اختر تاريخ المحاضرة أولاً');
      return;
    }
    void callApi(
      '/api/recruitment-v2/lectures',
      {
        action: 'register',
        candidateId,
        lectureDateIso,
        exceptionReason: String(exceptions[candidateId] ?? '').trim() || undefined,
      },
      candidateId,
      fallbackDate ? 'تمت إعادة جدولة المحاضرة.' : 'تم تسجيل المحاضرة.'
    );
  }

  function attend(candidateId: string, attended: boolean) {
    const absenceReason = String(reasons[candidateId] ?? '').trim();
    if (!attended && !absenceReason) {
      setError('سبب الغياب مطلوب عند تسجيل عدم الحضور');
      return;
    }
    void callApi(
      '/api/recruitment-v2/lectures',
      { action: 'attend', candidateId, attended, absenceReason: absenceReason || undefined },
      candidateId,
      attended ? 'تم تأكيد حضور المحاضرة.' : 'تم تسجيل الغياب.'
    );
  }

  // P2-11 — after an absence, record that the rider will not attend at
  // all, with a reason. The API stores lectureAttendance =
  // 'لن يحضر أبداً' + lectureAbsenceReason.
  function markWillNotAttend(candidateId: string) {
    const absenceReason = String(reasons[candidateId] ?? '').trim();
    if (!absenceReason) {
      setError('سبب عدم الحضور نهائياً مطلوب عند تسجيل "لن يحضر أبداً"');
      return;
    }
    void callApi(
      '/api/recruitment-v2/lectures',
      { action: 'will_not_attend', candidateId, absenceReason },
      candidateId,
      'تم تسجيل "لن يحضر أبداً" مع السبب.'
    );
  }

  function activate(candidateId: string) {
    void callApi(
      '/api/recruitment-v2/activation',
      { candidateId },
      candidateId,
      'تم التفعيل — الكود اتقرأ من تاب الاستيراد.'
    );
  }

  return (
    <div dir="rtl" className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold mb-2">المحاضرات والتفعيل</h1>
      <p className="text-sm text-[rgba(234,240,255,0.7)] mb-6">
        سجّل المحاضرة (الورق لازم يكون مكتمل — إلا باستثناء مبرر من محمد)، أكّد
        الحضور يدوياً، وبعدها فعّل (التفعيل = المحاضرة + يوم، والكود بيتقرأ من
        تاب الاستيراد، مش بيتكتب يدوياً). بعد تسجيل المحاضرة تقدر تعيد
        جدولتها بتاريخ جديد (نفس قواعد الجمعة والورق)، ولو غاب تقدر تسجّل
        إنه «لن يحضر أبداً» مع السبب.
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
          لا توجد إدخالات بعد — بنات الإعلانات يسجّلن المتقدمين من صفحة
          الإدخال، أو سجّل مسئول التعيينات متقدماً من المكتب.
        </p>
      )}
      {!loading && rows.length > 0 && (
        <div className="mb-4">
          <input
            type="text"
            placeholder="ابحث بالاسم أو رقم التليفون…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
          />
          {q && (
            <p className="text-sm text-[rgba(234,240,255,0.7)] mt-2">
              عرض {filtered.length} من {rows.length}
            </p>
          )}
        </div>
      )}
      {!loading && rows.length > 0 && filtered.length === 0 && (
        <p className="text-sm text-[rgba(234,240,255,0.7)]">
          لا توجد نتائج مطابقة للبحث.
        </p>
      )}
      <div className="space-y-4">
        {filtered.map((r) => {
          const activated = r.activationStatus === 'مفعل - تم القبول';
          const attended = r.lectureAttendance === 'حضر';
          const lectureRegistered = !!r.lectureDate;
          const willNotAttend = r.lectureAttendance === 'لن يحضر أبداً';
          const isAbsent =
            r.lectureAttendance === 'غائب' || r.lectureAttendance === 'لم يحضر';
          const busy = savingId === r.candidateId;
          return (
            <div
              key={r.candidateId}
              className="rounded-xl border border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)] p-4"
            >
              <div className="flex flex-wrap items-center gap-3 justify-between">
                <div>
                  <div className="font-semibold">{r.fullName}</div>
                  <div className="text-sm text-[rgba(234,240,255,0.7)]">
                    {r.phone} — {r.governorate} — الورق:{' '}
                    {r.papersStatus === 'complete' ? 'مكتمل' : 'غير مكتمل'}
                  </div>
                  <div className="text-sm mt-1">
                    المحاضرة:{' '}
                    {lectureRegistered
                      ? `${r.lectureDate} — ${r.lectureAttendance || 'لم يُؤكَّد الحضور'}`
                      : 'لم تُسجَّل بعد'}
                    {r.lectureAbsenceReason && !attended
                      ? ` — سبب الغياب: ${r.lectureAbsenceReason}`
                      : ''}
                    {' — '}
                    التفعيل:{' '}
                    {activated ? `مفعَّل (كود ${r.riderCode})` : 'غير مفعَّل'}
                    {!activated && r.activationNotActivatedReason
                      ? ` — سبب عدم التفعيل: ${r.activationNotActivatedReason}`
                      : ''}
                  </div>
                  {willNotAttend && (
                    <div className="text-sm mt-1 text-rose-300">
                      لن يحضر المحاضرة أبداً
                      {r.lectureAbsenceReason ? ` — ${r.lectureAbsenceReason}` : ''}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-2 mt-3">
                {/* P2-10 — the date field stays available after registration
                    so the manager can reschedule; hidden only once the
                    rider attended (activation is next) or is activated. */}
                {!attended && !activated && (
                  <>
                    <label className="text-sm">
                      {lectureRegistered ? 'تاريخ المحاضرة الجديد (إعادة جدولة)' : 'تاريخ المحاضرة'}
                      <input
                        type="date"
                        value={dates[r.candidateId] ?? r.lectureDate ?? ''}
                        onChange={(e) =>
                          setDates((p) => ({ ...p, [r.candidateId]: e.target.value }))
                        }
                        className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
                      />
                    </label>
                    {isMohamed && (
                      <label className="text-sm">
                        استثناء محمد من اكتمال الورق (سبب)
                        <input
                          type="text"
                          placeholder="اختياري — سبب الاستثناء"
                          value={exceptions[r.candidateId] ?? ''}
                          onChange={(e) =>
                            setExceptions((p) => ({ ...p, [r.candidateId]: e.target.value }))
                          }
                          className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-64"
                        />
                      </label>
                    )}
                    <button
                      onClick={() => registerLecture(r.candidateId, lectureRegistered ? r.lectureDate : undefined)}
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                    >
                      {busy ? 'جارٍ الحفظ…' : lectureRegistered ? 'إعادة جدولة المحاضرة' : 'تسجيل المحاضرة'}
                    </button>
                  </>
                )}
                {lectureRegistered && !attended && !willNotAttend && (
                  <>
                    <button
                      onClick={() => attend(r.candidateId, true)}
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-emerald-500 text-white text-sm font-semibold disabled:opacity-50"
                    >
                      {busy ? 'جارٍ الحفظ…' : 'حضر المحاضرة'}
                    </button>
                    <input
                      type="text"
                      placeholder="سبب الغياب (مطلوب عند الغياب)"
                      value={reasons[r.candidateId] ?? ''}
                      onChange={(e) =>
                        setReasons((p) => ({ ...p, [r.candidateId]: e.target.value }))
                      }
                      className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-64"
                    />
                    <button
                      onClick={() => attend(r.candidateId, false)}
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-red-500 text-white text-sm font-semibold disabled:opacity-50"
                    >
                      {busy ? 'جارٍ الحفظ…' : 'غائب'}
                    </button>
                    {/* P2-11 — only after an absence is recorded: the rider
                        will not attend at all, with a reason. */}
                    {isAbsent && (
                      <button
                        onClick={() => markWillNotAttend(r.candidateId)}
                        disabled={busy}
                        className="px-4 py-2 rounded-lg bg-rose-700 text-white text-sm font-semibold disabled:opacity-50"
                      >
                        {busy ? 'جارٍ الحفظ…' : 'لن يحضر أبداً'}
                      </button>
                    )}
                  </>
                )}
                {attended && !activated && (
                  <button
                    onClick={() => activate(r.candidateId)}
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                  >
                    {busy ? 'جارٍ التفعيل…' : 'تفعيل (محاضرة + يوم)'}
                  </button>
                )}
                {activated && (
                  <span className="text-sm text-emerald-300">
                    مفعَّل — الكود {r.riderCode} — جاهز للاستلام والتوزيع.
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
