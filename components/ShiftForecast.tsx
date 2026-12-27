'use client';
import {useState} from 'react';
import type {ReviewHoursRow} from '@/lib/shiftHoursReview';
export default function ShiftForecast({review}:{review?:{rows:ReviewHoursRow[];skipped:number;supported:boolean}}) {
  const [goal,setGoal]=useState('2000');
  const [rate,setRate]=useState('90');
  if (!review?.supported) return <section role="alert" className="bg-slate-900 rounded-xl p-4 text-white">الساعات غير متاحة. ملف الريفيو لا يحتوي على كل أعمدة البداية والنهاية الفعلية والمخططة.</section>;
  const booked=review.rows.reduce((s,r)=>s+r.booked_hours+r.no_show_hours,0);
  const actual=review.rows.reduce((s,r)=>s+r.actual_hours,0);
  const upcoming=review.rows.reduce((s,r)=>s+r.future_hours,0);
  const noShowHours=review.rows.reduce((s,r)=>s+r.no_show_hours,0);
  const incomplete=review.rows.reduce((s,r)=>s+r.incomplete_actual,0);
  const target=Number(goal);
  const completionRate=Number(rate)/100;
  const valid=Number.isFinite(target)&&target>0&&Number.isFinite(completionRate)&&completionRate>0&&completionRate<=1;
  const projected=actual+upcoming*completionRate;
  return <section className="bg-slate-900 rounded-xl p-4 text-white space-y-3">
    <h2 className="font-bold">ساعات اليوم والنطاق المختارين</h2>
    <p>الشفت العابر لنصف الليل يُحسب منه الجزء داخل اليوم المختار. الحجز يشمل شفتات No-Show، والغياب معروض منفصلًا. الطيار قد يظهر في أكثر من فئة.</p>
    <label>هدف الساعات<input className="block w-full p-2 rounded text-slate-950 bg-white" type="number" min="0" value={goal} onChange={e=>setGoal(e.target.value)}/></label>
    <p>الحجز {booked.toFixed(2)} ساعة • المنفذ {actual.toFixed(2)} ساعة • No-Show {noShowHours.toFixed(2)} ساعة • الفارق عن الهدف {valid?Math.max(0,target-actual).toFixed(2):'—'} ساعة</p>
    <p>طيارون حجزوا {review.rows.filter(r=>r.sessions+r.no_show_sessions>0).length} • اشتغلوا {review.rows.filter(r=>r.actual_hours>0).length} • لسه هيفتحوا {review.rows.filter(r=>r.future_sessions>0).length} • لديهم Published لم تُقيَّم {review.rows.filter(r=>r.published_sessions>0).length}</p>
    <p>طيارون لديهم No-Show {review.rows.filter(r=>r.no_show_sessions>0).length} • شفتات غياب {review.rows.reduce((s,r)=>s+r.no_show_sessions,0)} • غابوا ولم يعملوا {review.rows.filter(r=>r.no_show_sessions>0&&r.actual_hours===0).length}</p>
    <p>شفتات Published انتهى موعدها وما زالت بالحالة نفسها {review.rows.reduce((s,r)=>s+r.stale_published_sessions,0)}</p>
    <div className="grid grid-cols-2 gap-3"><label>نسبة التنفيذ المتوقعة ٪<input className="block w-full p-2 rounded text-slate-950 bg-white" type="number" min="1" max="100" value={rate} onChange={e=>setRate(e.target.value)}/></label><div>حجز لم يبدأ بعد<strong className="block text-xl">{upcoming.toFixed(2)} ساعة</strong></div></div>
    {valid && <p>توقع الإقفال {projected.toFixed(2)} ساعة • حجز إضافي مطلوب تقريبًا {Math.ceil(Math.max(0,target-projected)/completionRate)} ساعة.</p>}
    <p>شفتات ببيانات فعلية غير مكتملة أو بتاريخ آخر {incomplete} • شفتات مخططة غير صالحة {review.skipped}</p>
    <p>الساعات تُحدّث عند إعادة استيراد الريفيو. الشفت المفتوح بدون وقت نهاية لا يدخل في المنفذ. مدة شفتات Rooster الخام قد تختلف عن ساعات Tableau المعتمدة.</p>
  </section>;
}
