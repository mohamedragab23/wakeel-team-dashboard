'use client';

import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '@/lib/authFetch';
import { getStoredUser } from '@/lib/clientSession';
import {
  nameMatchesQuery,
  phoneMatchesQuery,
} from '@/lib/recruitmentV2/searchNormalize';

type ReactivationLink = {
  reactivationId: string;
  riderCode: string;
  lectureDateIso: string;
  lectureAttendance: string;
  lectureAbsenceReason: string;
  activationDateIso: string;
  activationConfirmed: boolean;
};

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
  /** 'نعم' when the rider worked at Talabat before (col 23). */
  workedBefore: string;
  /** Linked reactivation record (by code, else by phone) — null when
      no reactivation has been confirmed yet. */
  reactivation: ReactivationLink | null;
};

function addOneDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** True for a reactivated rider — his lecture goes through the
    reactivation flow (no papers gate), never the generic gated route. */
function isReactivationRow(r: IntakeRow): boolean {
  return String(r.workedBefore ?? '').trim() === 'نعم';
}

/**
 * Phase 3 — lecture + activation workstation (manager / admin).
 * Per intake: register the lecture (papers must be complete — the API
 * enforces the gate; a Mohamed exception field appears only for Mohamed
 * himself), confirm attendance manually, then activate (lecture + 1 day;
 * the RiderCode is read from the import tab, never typed in).
 *
 * 2026-12-02 — reactivation routing: a candidate who worked at Talabat
 * before (workedBefore = 'نعم') NEVER goes through the generic
 * papers-gated route. His lecture is registered / attended / activated
 * on his reactivation record via /api/recruitment-v2/reactivation (no
 * papers gate — papers were completed at first hiring; activation =
 * lecture + 1, verified against the reactivation import tab). When no
 * reactivation record is linked yet, the page first offers the
 * "confirm reactivation" action (import-tab check) instead of lecture
 * buttons. The generic routes refuse workedBefore candidates
 * server-side too, so the routing cannot be bypassed by a direct call.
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

  // 2026-12-02 — reactivation routing: lecture actions for a
  // workedBefore candidate go to the reactivation API (no papers
  // gate), using the linked reactivation record. The generic route
  // refuses these candidates server-side, so this branch is the only
  // path for them.
  function reactivationLectureAction(
    row: IntakeRow,
    action: 'register-lecture' | 'attend' | 'confirm-activation',
    extra: Record<string, unknown>,
    successMsg: string
  ) {
    const rec = row.reactivation;
    if (!rec) {
      setError('أكّد إعادة التفعيل من تاب طلبات أولاً قبل تسجيل المحاضرة');
      return;
    }
    void callApi(
      '/api/recruitment-v2/reactivation',
      { action, reactivationId: rec.reactivationId, ...extra },
      row.candidateId,
      successMsg
    );
  }

  // Confirm a workedBefore candidate as a reactivation against the
  // Talabat import tab («إعادة_التفعيل_طلبات», only 'Approved &
  // Created') — this creates the reactivation record the lecture is
  // then registered on. Idempotent: an already-recorded rider returns
  // his existing record.
  function confirmReactivation(row: IntakeRow) {
    void callApi(
      '/api/recruitment-v2/reactivation',
      {
        action: 'confirm',
        name: row.fullName,
        phone: row.phone,
        riderCode: row.riderCode || undefined,
        governorate: row.governorate,
      },
      row.candidateId,
      'تم تأكيد إعادة التفعيل — سجّل له المحاضرة دلوقتي (من غير بوابة ورق).'
    );
  }

  // P2-10 — the date field stays available after a lecture is recorded:
  // picking a new date re-registers (reschedules) the lecture. The API
  // re-checks the Friday block + papers gate and clears the old
  // attendance record. `fallbackDate` is the currently registered date,
  // so saving without picking a new date keeps it.
  //
  // 2026-12-02 — for a reactivation the same date field re-registers
  // the lecture on the reactivation record (no papers gate; the
  // reactivation API resets attendance on a new lecture).
  function registerLecture(row: IntakeRow, fallbackDate?: string) {
    const lectureDateIso =
      String(dates[row.candidateId] ?? '').trim() || String(fallbackDate ?? '').trim();
    if (!lectureDateIso) {
      setError('اختر تاريخ المحاضرة أولاً');
      return;
    }
    if (isReactivationRow(row)) {
      reactivationLectureAction(
        row,
        'register-lecture',
        { lectureDateIso },
        fallbackDate ? 'تمت إعادة جدولة محاضرة إعادة التفعيل.' : 'تم تسجيل محاضرة إعادة التفعيل.'
      );
      return;
    }
    void callApi(
      '/api/recruitment-v2/lectures',
      {
        action: 'register',
        candidateId: row.candidateId,
        lectureDateIso,
        exceptionReason: String(exceptions[row.candidateId] ?? '').trim() || undefined,
      },
      row.candidateId,
      fallbackDate ? 'تمت إعادة جدولة المحاضرة.' : 'تم تسجيل المحاضرة.'
    );
  }

  function attend(row: IntakeRow, attended: boolean) {
    const absenceReason = String(reasons[row.candidateId] ?? '').trim();
    if (!attended && !absenceReason) {
      setError('سبب الغياب مطلوب عند تسجيل عدم الحضور');
      return;
    }
    if (isReactivationRow(row)) {
      reactivationLectureAction(
        row,
        'attend',
        {
          lectureDateIso: row.reactivation?.lectureDateIso ?? '',
          attended,
          absenceReason: absenceReason || undefined,
        },
        attended ? 'تم تأكيد حضور محاضرة إعادة التفعيل.' : 'تم تسجيل الغياب.'
      );
      return;
    }
    void callApi(
      '/api/recruitment-v2/lectures',
      { action: 'attend', candidateId: row.candidateId, attended, absenceReason: absenceReason || undefined },
      row.candidateId,
      attended ? 'تم تأكيد حضور المحاضرة.' : 'تم تسجيل الغياب.'
    );
  }

  // P2-11 — after an absence, record that the rider will not attend at
  // all, with a reason. The API stores lectureAttendance =
  // 'لن يحضر أبداً' + lectureAbsenceReason. New riders only — the
  // reactivation flow has no "won't attend" action (an absence is
  // followed by registering a new lecture).
  function markWillNotAttend(row: IntakeRow) {
    const absenceReason = String(reasons[row.candidateId] ?? '').trim();
    if (!absenceReason) {
      setError('سبب عدم الحضور نهائياً مطلوب عند تسجيل "لن يحضر أبداً"');
      return;
    }
    void callApi(
      '/api/recruitment-v2/lectures',
      { action: 'will_not_attend', candidateId: row.candidateId, absenceReason },
      row.candidateId,
      'تم تسجيل "لن يحضر أبداً" مع السبب.'
    );
  }

  function activate(row: IntakeRow) {
    if (isReactivationRow(row)) {
      const lectureDateIso = row.reactivation?.lectureDateIso ?? '';
      reactivationLectureAction(
        row,
        'confirm-activation',
        { activationDateIso: addOneDay(lectureDateIso) },
        'تم تأكيد تفعيل إعادة التفعيل — الطيار ظهر في قائمة الاستلام.'
      );
      return;
    }
    void callApi(
      '/api/recruitment-v2/activation',
      { candidateId: row.candidateId },
      row.candidateId,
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
        الطيار اللي اشتغل قبل كده (إعادة تفعيل) محاضرته بتتسجل من مسار
        إعادة التفعيل من غير بوابة ورق — لو لسه مش متأكد كإعادة تفعيل،
        أكّده من تاب طلبات الأول من نفس الصفحة.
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
          const reactivation = isReactivationRow(r);
          const rec = r.reactivation;
          // Effective lecture state: from the reactivation record for
          // reactivated riders (attendance value 'حاضر'), from the
          // candidate row for new riders ('حضر').
          const lectureDate = reactivation ? (rec?.lectureDateIso ?? '') : r.lectureDate;
          const lectureAttendance = reactivation
            ? (rec?.lectureAttendance ?? '')
            : r.lectureAttendance;
          const lectureAbsenceReason = reactivation
            ? (rec?.lectureAbsenceReason ?? '')
            : r.lectureAbsenceReason;
          const activated = reactivation
            ? !!rec?.activationConfirmed
            : r.activationStatus === 'مفعل - تم القبول';
          const attended = lectureAttendance === 'حضر' || lectureAttendance === 'حاضر';
          const lectureRegistered = !!lectureDate;
          const willNotAttend = lectureAttendance === 'لن يحضر أبداً';
          const isAbsent =
            lectureAttendance === 'غائب' || lectureAttendance === 'لم يحضر';
          // No linked reactivation record yet — the lecture buttons
          // stay hidden until the rider is confirmed against the
          // Talabat reactivation tab.
          const needsReactivationConfirm = reactivation && !rec;
          const busy = savingId === r.candidateId;
          return (
            <div
              key={r.candidateId}
              className="rounded-xl border border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)] p-4"
            >
              <div className="flex flex-wrap items-center gap-3 justify-between">
                <div>
                  <div className="font-semibold">
                    {r.fullName}
                    {reactivation && (
                      <span className="mr-2 text-xs font-normal rounded-full border border-cyan-400/40 text-cyan-200 px-2 py-0.5">
                        إعادة تفعيل — اشتغل قبل كده
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-[rgba(234,240,255,0.7)]">
                    {r.phone} — {r.governorate} —{' '}
                    {reactivation
                      ? 'الورق: مش مطلوب تاني (اتقدم أول مرة)'
                      : `الورق: ${r.papersStatus === 'complete' ? 'مكتمل' : 'غير مكتمل'}`}
                  </div>
                  <div className="text-sm mt-1">
                    المحاضرة:{' '}
                    {lectureRegistered
                      ? `${lectureDate} — ${lectureAttendance || 'لم يُؤكَّد الحضور'}`
                      : 'لم تُسجَّل بعد'}
                    {lectureAbsenceReason && !attended
                      ? ` — سبب الغياب: ${lectureAbsenceReason}`
                      : ''}
                    {' — '}
                    التفعيل:{' '}
                    {activated
                      ? reactivation
                        ? `مفعَّل يوم ${rec?.activationDateIso ?? ''} (كود ${rec?.riderCode ?? r.riderCode})`
                        : `مفعَّل (كود ${r.riderCode})`
                      : 'غير مفعَّل'}
                    {!activated && r.activationNotActivatedReason
                      ? ` — سبب عدم التفعيل: ${r.activationNotActivatedReason}`
                      : ''}
                  </div>
                  {willNotAttend && (
                    <div className="text-sm mt-1 text-rose-300">
                      لن يحضر المحاضرة أبداً
                      {lectureAbsenceReason ? ` — ${lectureAbsenceReason}` : ''}
                    </div>
                  )}
                  {needsReactivationConfirm && (
                    <div className="text-sm mt-1 text-amber-300">
                      الطيار ده اشتغل قبل كده ولسه مش متأكد كإعادة تفعيل —
                      أكّده من تاب إعادة التفعيل في طلبات الأول، وبعدها
                      سجّل له المحاضرة من غير بوابة ورق.
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-2 mt-3">
                {needsReactivationConfirm && (
                  <button
                    onClick={() => confirmReactivation(r)}
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                  >
                    {busy ? 'جارٍ التأكيد…' : 'تأكيد إعادة التفعيل من تاب طلبات'}
                  </button>
                )}
                {/* P2-10 — the date field stays available after registration
                    so the manager can reschedule; hidden only once the
                    rider attended (activation is next) or is activated. */}
                {!needsReactivationConfirm && !attended && !activated && (
                  <>
                    <label className="text-sm">
                      {lectureRegistered ? 'تاريخ المحاضرة الجديد (إعادة جدولة)' : 'تاريخ المحاضرة'}
                      <input
                        type="date"
                        value={dates[r.candidateId] ?? lectureDate ?? ''}
                        onChange={(e) =>
                          setDates((p) => ({ ...p, [r.candidateId]: e.target.value }))
                        }
                        className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
                      />
                    </label>
                    {isMohamed && !reactivation && (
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
                      onClick={() => registerLecture(r, lectureRegistered ? lectureDate : undefined)}
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                    >
                      {busy ? 'جارٍ الحفظ…' : lectureRegistered ? 'إعادة جدولة المحاضرة' : 'تسجيل المحاضرة'}
                    </button>
                  </>
                )}
                {!needsReactivationConfirm && lectureRegistered && !attended && !willNotAttend && (
                  <>
                    <button
                      onClick={() => attend(r, true)}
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
                      onClick={() => attend(r, false)}
                      disabled={busy}
                      className="px-4 py-2 rounded-lg bg-red-500 text-white text-sm font-semibold disabled:opacity-50"
                    >
                      {busy ? 'جارٍ الحفظ…' : 'غائب'}
                    </button>
                    {/* P2-11 — only after an absence is recorded: the rider
                        will not attend at all, with a reason. New riders
                        only — the reactivation flow has no such action. */}
                    {isAbsent && !reactivation && (
                      <button
                        onClick={() => markWillNotAttend(r)}
                        disabled={busy}
                        className="px-4 py-2 rounded-lg bg-rose-700 text-white text-sm font-semibold disabled:opacity-50"
                      >
                        {busy ? 'جارٍ الحفظ…' : 'لن يحضر أبداً'}
                      </button>
                    )}
                  </>
                )}
                {!needsReactivationConfirm && attended && !activated && (
                  <button
                    onClick={() => activate(r)}
                    disabled={busy}
                    className="px-4 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                  >
                    {busy ? 'جارٍ التفعيل…' : 'تفعيل (محاضرة + يوم)'}
                  </button>
                )}
                {activated && (
                  <span className="text-sm text-emerald-300">
                    مفعَّل — الكود {reactivation ? (rec?.riderCode ?? r.riderCode) : r.riderCode} — جاهز للاستلام والتوزيع.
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
