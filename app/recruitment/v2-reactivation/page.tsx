'use client';

import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '@/lib/authFetch';
import { getStoredUser } from '@/lib/clientSession';
import { INTAKE_GOVERNORATES } from '@/lib/recruitmentV2/governorates';
import { isReactivationReadyForDistribution } from '@/lib/recruitmentV2/reactivationDistribution';

type ReactivationRow = {
  reactivationId: string;
  riderCode: string;
  fullName: string;
  phone: string;
  governorate: string;
  zone: string;
  status: string;
  reactivatedAtIso: string;
  confirmedByUserId: string;
  equipmentReissued: boolean;
  equipmentNote: string;
  lectureDateIso: string;
  lectureAttendance: string;
  lectureAbsenceReason: string;
  activationDateIso: string;
  activationConfirmed: boolean;
  distributedSupervisorCode: string;
  distributedByUserId: string;
  distributedAtIso: string;
};

type SupervisorOption = { code: string; name: string; region?: string };

function addOneDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function lectureStatus(r: ReactivationRow): string {
  if (r.lectureAttendance === 'حاضر') return `حضر المحاضرة يوم ${r.lectureDateIso}`;
  if (r.lectureAttendance === 'غائب')
    return `غاب عن المحاضرة يوم ${r.lectureDateIso}${r.lectureAbsenceReason ? ` — ${r.lectureAbsenceReason}` : ''}`;
  if (r.lectureDateIso) return `محاضرة مسجلة يوم ${r.lectureDateIso} — بانتظار تأكيد الحضور`;
  return 'لم تُسجَّل محاضرة بعد';
}

/**
 * Phase 3 — reactivations (manager / admin). Confirm a returning rider
 * against the imported Talabat tab «إعادة_التفعيل_طلبات» — only rows with
 * Status 'Approved & Created' count. The rider keeps his SAME RiderCode.
 *
 * Mohamed's decision 2026-12-01 00:03 ("اه بيعيد المحاضرة"): a
 * reactivated rider REPEATS the lecture — no papers gate (papers were
 * already submitted at first hiring), no Friday lecture, attendance
 * confirmed manually by the manager. Only after attendance + activation
 * (activation = lecture + 1) does he appear in the ready-for-pickup list.
 * After pickup (equipment re-issued), the recruitment manager distributes
 * him to a supervisor (Mohamed's decision 2026-12-01 00:47 — same as a
 * new rider: he asks Mohamed, Mohamed decides, the manager picks the
 * supervisor's name from the dashboard); the existing المناديب row is
 * updated (supervisor + status only, never duplicated).
 */
export default function ReactivationPage() {
  const [rows, setRows] = useState<ReactivationRow[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [riderCode, setRiderCode] = useState('');
  const [governorate, setGovernorate] = useState('');
  const [zone, setZone] = useState('');
  const [lectureDateById, setLectureDateById] = useState<Record<string, string>>({});
  const [absenceReasonById, setAbsenceReasonById] = useState<Record<string, string>>({});
  const [supervisorById, setSupervisorById] = useState<Record<string, string>>({});
  const [isAdmin, setIsAdmin] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/recruitment-v2/reactivation');
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'تعذر تحميل إعادات التفعيل');
      setRows(json.data || []);
      const supRes = await authFetch('/api/recruitment-v2/reactivation/distribute');
      const supJson = await supRes.json();
      if (supJson.success) setSupervisors(supJson.data?.supervisors || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setIsAdmin(getStoredUser()?.role === 'admin');
    void load();
  }, [load]);

  async function confirm() {
    if (!governorate) {
      setError('المحافظة مطلوبة');
      return;
    }
    if (!name.trim() && !phone.trim() && !riderCode.trim()) {
      setError('اكتب اسم الطيار أو تليفونه أو كود المندوب للبحث في تاب إعادة التفعيل');
      return;
    }
    setError('');
    setOkMsg('');
    setSaving(true);
    try {
      const res = await authFetch('/api/recruitment-v2/reactivation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || undefined,
          phone: phone.trim() || undefined,
          riderCode: riderCode.trim() || undefined,
          governorate,
          zone: zone.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل تأكيد إعادة التفعيل');
      setOkMsg(
        json.data?.alreadyRecorded
          ? 'إعادة التفعيل دي متسجلة بالفعل.'
          : `تم تأكيد إعادة التفعيل — ${json.data?.fullName} (كود ${json.data?.riderCode}) — سجّل له محاضرة من القايمة تحت، وبعد الحضور والتفعيل هيظهر في قائمة الاستلام.`
      );
      setName('');
      setPhone('');
      setRiderCode('');
      setZone('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSaving(false);
    }
  }

  async function distribute(reactivationId: string, riderCode: string) {
    const supervisorCode = supervisorById[reactivationId] ?? '';
    if (!supervisorCode) {
      setError('اختر المشرف من القائمة قبل التوزيع');
      return;
    }
    setError('');
    setOkMsg('');
    setSaving(true);
    try {
      const res = await authFetch('/api/recruitment-v2/reactivation/distribute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reactivationId, supervisorCode }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل التوزيع');
      setOkMsg(
        json.data?.alreadyAssigned
          ? `الطيار (كود ${riderCode}) معيّن بالفعل على المشرف ${supervisorCode}.`
          : `تم توزيع الطيار (كود ${riderCode}) على المشرف ${json.data?.supervisorName ?? supervisorCode}${json.data?.riderRow?.created ? ' — وأُنشئ صف المناديب (لم يكن له صف)' : ' — وتم تحديث صف المناديب الحالي.'}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSaving(false);
    }
  }

  async function lectureAction(
    reactivationId: string,
    action: 'register-lecture' | 'attend' | 'confirm-activation',
    extra: Record<string, unknown> = {}
  ) {
    setError('');
    setOkMsg('');
    setSaving(true);
    try {
      const res = await authFetch('/api/recruitment-v2/reactivation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reactivationId, ...extra }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'فشل الإجراء');
      setOkMsg(
        action === 'register-lecture'
          ? `تم تسجيل المحاضرة يوم ${json.data?.lectureDateIso}.`
          : action === 'attend'
            ? json.data?.attended
              ? `تم تأكيد حضور المحاضرة يوم ${json.data?.lectureDateIso}.`
              : `تم تسجيل الغياب عن المحاضرة يوم ${json.data?.lectureDateIso}.`
            : `تم تأكيد التفعيل — الطيار ظهر في قائمة الاستلام.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div dir="rtl" className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold mb-2">إعادة التفعيل</h1>
      <p className="text-sm text-[rgba(234,240,255,0.7)] mb-6">
        طيار اشتغل قبل كده، مشي، ورجع تاني. التأكيد من تاب الاستيراد
        «إعادة_التفعيل_طلبات» — بس اللي حالتهم Approved &amp; Created.
        الطيار بيحتفظ بنفس كود المندوب القديم، <b>وبيعيد المحاضرة</b> (من غير
        إعادة الورق — ورقه اتقدم أول مرة). بعد الحضور والتفعيل (التفعيل =
        المحاضرة + يوم) بيظهر في قائمة الاستلام.
      </p>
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
      <div className="rounded-xl border border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)] p-4 mb-6">
        <div className="font-semibold mb-3">تأكيد إعادة تفعيل جديدة</div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            اسم الطيار
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-52"
            />
          </label>
          <label className="text-sm">
            التليفون
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-44"
            />
          </label>
          <label className="text-sm">
            كود المندوب (لو معروف)
            <input
              type="text"
              value={riderCode}
              onChange={(e) => setRiderCode(e.target.value)}
              className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-36"
            />
          </label>
          <label className="text-sm">
            المحافظة
            <select
              value={governorate}
              onChange={(e) => setGovernorate(e.target.value)}
              className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
            >
              <option value="">— اختر —</option>
              {INTAKE_GOVERNORATES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            المنطقة (اختياري)
            <input
              type="text"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-40"
            />
          </label>
          <button
            onClick={() => void confirm()}
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
          >
            {saving ? 'جارٍ التأكيد…' : 'تأكيد إعادة التفعيل'}
          </button>
        </div>
      </div>
      {loading && <p>جارٍ التحميل…</p>}
      {!loading && rows.length === 0 && (
        <p className="text-sm text-[rgba(234,240,255,0.7)]">
          لا توجد إعادات تفعيل مسجلة بعد.
        </p>
      )}
      <div className="space-y-3">
        {rows.map((r) => {
          const needsLecture = !r.lectureDateIso || r.lectureAttendance === 'غائب';
          const awaitingAttendance =
            !!r.lectureDateIso && r.lectureAttendance !== 'حاضر' && r.lectureAttendance !== 'غائب';
          const canActivate = r.lectureAttendance === 'حاضر' && !r.activationConfirmed;
          const activationDate = r.lectureDateIso ? addOneDay(r.lectureDateIso) : '';
          return (
            <div
              key={r.reactivationId}
              className="rounded-xl border border-[rgba(255,255,255,0.10)] bg-[rgba(255,255,255,0.03)] p-4"
            >
              <div className="font-semibold">{r.fullName}</div>
              <div className="text-sm text-[rgba(234,240,255,0.7)]">
                كود {r.riderCode} — {r.phone} — {r.governorate}
                {r.zone ? ` — ${r.zone}` : ''} — أُعيد تفعيله{' '}
                {String(r.reactivatedAtIso ?? '').slice(0, 10)} — المعدات:{' '}
                {r.equipmentReissued ? 'تم إعادة الصرف' : 'لم تُعَد صرفها بعد'}
                {r.equipmentNote ? ` (${r.equipmentNote})` : ''}
              </div>
              <div className="text-sm mt-1">
                المحاضرة: {lectureStatus(r)} — التفعيل:{' '}
                {r.activationConfirmed
                  ? `مؤكد يوم ${r.activationDateIso}`
                  : 'لم يُؤكَّد بعد'}
              </div>
              <div className="text-sm mt-1">
                التوزيع:{' '}
                {r.distributedSupervisorCode
                  ? `المشرف ${r.distributedSupervisorCode}${r.distributedByUserId ? ` — وزّعه ${r.distributedByUserId}` : ''}${r.distributedAtIso ? ` يوم ${String(r.distributedAtIso).slice(0, 10)}` : ''}`
                  : 'لم يُوزَّع بعد'}
              </div>
              <div className="flex flex-wrap items-end gap-2 mt-3">
                {needsLecture && (
                  <>
                    <label className="text-sm">
                      تاريخ المحاضرة (مش جمعة)
                      <input
                        type="date"
                        value={lectureDateById[r.reactivationId] ?? ''}
                        onChange={(e) =>
                          setLectureDateById((prev) => ({
                            ...prev,
                            [r.reactivationId]: e.target.value,
                          }))
                        }
                        className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
                      />
                    </label>
                    <button
                      onClick={() =>
                        void lectureAction(r.reactivationId, 'register-lecture', {
                          lectureDateIso: lectureDateById[r.reactivationId] ?? '',
                        })
                      }
                      disabled={saving}
                      className="px-3 py-2 rounded-lg border border-[rgba(255,255,255,0.20)] text-sm disabled:opacity-50"
                    >
                      تسجيل المحاضرة
                    </button>
                  </>
                )}
                {awaitingAttendance && (
                  <>
                    <button
                      onClick={() =>
                        void lectureAction(r.reactivationId, 'attend', {
                          lectureDateIso: r.lectureDateIso,
                          attended: true,
                        })
                      }
                      disabled={saving}
                      className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm disabled:opacity-50"
                    >
                      تأكيد الحضور
                    </button>
                    <input
                      type="text"
                      placeholder="سبب الغياب (مطلوب)"
                      value={absenceReasonById[r.reactivationId] ?? ''}
                      onChange={(e) =>
                        setAbsenceReasonById((prev) => ({
                          ...prev,
                          [r.reactivationId]: e.target.value,
                        }))
                      }
                      className="rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm w-44"
                    />
                    <button
                      onClick={() =>
                        void lectureAction(r.reactivationId, 'attend', {
                          lectureDateIso: r.lectureDateIso,
                          attended: false,
                          absenceReason: absenceReasonById[r.reactivationId] ?? '',
                        })
                      }
                      disabled={saving}
                      className="px-3 py-2 rounded-lg border border-red-500/50 text-red-200 text-sm disabled:opacity-50"
                    >
                      تسجيل غياب
                    </button>
                  </>
                )}
                {canActivate && (
                  <button
                    onClick={() =>
                      void lectureAction(r.reactivationId, 'confirm-activation', {
                        activationDateIso: activationDate,
                      })
                    }
                    disabled={saving}
                    className="px-3 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                  >
                    تأكيد التفعيل (يوم {activationDate})
                  </button>
                )}
                {r.activationConfirmed && !r.equipmentReissued && (
                  <span className="text-sm text-emerald-300">جاهز للاستلام ✓</span>
                )}
                {isReactivationReadyForDistribution(r) && isAdmin && (
                  <>
                    <label className="text-sm">
                      المشرف
                      <select
                        value={supervisorById[r.reactivationId] ?? r.distributedSupervisorCode ?? ''}
                        onChange={(e) =>
                          setSupervisorById((prev) => ({
                            ...prev,
                            [r.reactivationId]: e.target.value,
                          }))
                        }
                        className="block mt-1 rounded-lg border border-[rgba(255,255,255,0.15)] bg-transparent px-3 py-2 text-sm"
                      >
                        <option value="">— اختر —</option>
                        {supervisors.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.name} ({s.code})
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      onClick={() => void distribute(r.reactivationId, r.riderCode)}
                      disabled={saving}
                      className="px-3 py-2 rounded-lg bg-gradient-to-l from-[color:var(--v2-accent-cyan)] to-[color:var(--v2-accent-purple)] text-black text-sm font-semibold disabled:opacity-50"
                    >
                      {r.distributedSupervisorCode ? 'إعادة التوزيع' : 'توزيع'}
                    </button>
                  </>
                )}
                {isReactivationReadyForDistribution(r) && !isAdmin && !r.distributedSupervisorCode && (
                  <span className="text-sm">بانتظار الأدمن لتحديد المشرف.</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
