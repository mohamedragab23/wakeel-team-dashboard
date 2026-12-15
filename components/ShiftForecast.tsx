'use client';
import {useState} from 'react';
import type {ReviewHoursRow} from '@/lib/shiftHoursReview';
export default function ShiftForecast({review}:{review?:{rows:ReviewHoursRow[];skipped:number;supported:boolean}}) {
  const [goal,setGoal]=useState('2000');
  const [rate,setRate]=useState('90');
  if (!review?.supported) return <section role="alert" className="bg-slate-900 rounded-xl p-4 text-white">الساعات غير متاحة. ملف الريفيو لا يحتوي على كل أعمدة البداية والنهاية الفعلية والمخططة.</section>;
  const booked=review.rows.reduce((s,r)=>s+r.booked_hours,0);
  const actual=review.rows.reduce((s,r)=>s+r.actual_hours,0);
  const remaining=review.rows.reduce((s,r)=>s+r.remaining_booked_hours,0);
  const incomplete=review.rows.reduce((s,r)=>s+r.incomplete_actual,0);
  const target=Number(goal);
  return <section className="bg-slate-900 rounded-xl p-4 text-white space-y-3">
    <h2 className="font-bold">ساعات اليوم والنطاق المختارين</h2>
    <p>الشفت العابر لنصف الليل يُحسب منه الجزء داخل اليوم المختار. عدد الحاجزين والمنفذ يستبعد شفتات No-Show، والغياب معروض منفصلًا. الطيار قد يظهر في أكثر من فئة.</p>
    <label>هدف الساعات<input className="block w-full p-2 rounded text-slate-950 bg-white" type="number" min="0" value={goal} onChange={e=>setGoal(e.target.value)}/></label>
    <p>الحجز {booked.toFixed(2)} ساعة • المنفذ {actual.toFixed(2)} ساعة • الفارق عن الهدف {Number.isFinite(target)&&target>0?Math.max(0,target-actual).toFixed(2):'—'} ساعة</p>
    <p>طيارون لديهم حجز صالح {review.rows.filter(r=>r.sessions>0).length} • اشتغلوا (Evaluated) {review.rows.filter(r=>r.evaluated_sessions>0).length} • لسه هيفتحوا، Published بموعد مستقبلي {review.rows.filter(r=>r.future_sessions>0).length} • لديهم Published لم تُقيَّم {review.rows.filter(r=>r.published_sessions>0).length}</p>
    <p>طيارون لديهم No-Show {review.rows.filter(r=>r.no_show_sessions>0).length} • شفتات غياب {review.rows.reduce((s,r)=>s+r.no_show_sessions,0)}</p>
    <label>نسبة التنفيذ المتوقعة ٪<input className="block w-full p-2 rounded text-slate-950 bg-white" type="number" min="1" max="100" value={rate} onChange={e=>setRate(e.target.value)}/></label>
    <p>ساعات Published المخططة المتبقية داخل اليوم {remaining.toFixed(2)} ساعة.</p>
    {rate!=='' && Number(rate)>0 && Number(rate)<=100 && <p>توقع الإقفال التقريبي {(actual + remaining*Number(rate)/100).toFixed(2)} ساعة: المنفذ المسجل + المتبقي المخطط × نسبة التنفيذ.</p>}
    <p>شفتات ببيانات فعلية غير مكتملة أو بتاريخ آخر {incomplete} • شفتات مخططة غير صالحة {review.skipped}</p>
    <p>الساعات والتوقع تُحدّث عند إعادة استيراد الريفيو. الجزء المنقضي من الشفت المفتوح لا يدخل في التوقع حتى يُسجل وقت نهايته الفعلي.</p>
  </section>;
}
