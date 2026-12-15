'use client';
import {useQuery} from '@tanstack/react-query';
import {useState} from 'react';
import {authFetch} from '@/lib/authFetch';
import {getStoredUser} from '@/lib/clientSession';
type Item={id:string;code:string;name:string;received:boolean;hours:number|null;since:string};
export default function SupervisorHandoff(){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const user=typeof window==='undefined'?null:getStoredUser();
  const path='/api/supervisor/handoff';
  const q=useQuery({queryKey:['handoffs',user?.code],enabled:user?.role==='supervisor',refetchInterval:180000,retry:1,
    queryFn:async()=>{const j=await (await authFetch(path)).json(); if(!j.success) throw Error(); return j.data as Item[];}});
  async function accept(id:string){
    setBusy(true);setError(false);
    try{const r=await authFetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id})});
      if(!(await r.json()).success) throw Error();
      await q.refetch();
    }catch{setError(true);}finally{setBusy(false);}
  }
  if(user?.role!=='supervisor') return null;
  if(q.isError) return <button onClick={()=>void q.refetch()}>تعذر تحميل استلام الطيارين • إعادة المحاولة</button>;
  if(!q.data?.length)return null;
  return <section className="rounded-xl bg-white p-4 text-slate-900">
    <h2 className="font-bold">طيارون جدد • {q.data.filter(i=>!i.received).length} في انتظار استلامك</h2>
    <p>الساعات المسجلة من يوم الإسناد حتى نهاية اليوم السابع، وقد تتأخر بيانات الأداء.</p>
    {error && <p role="alert">تعذر تأكيد الاستلام. حدّث الكشف وأعد المحاولة.</p>}
    {q.data.map(i=><div key={i.id} className="flex flex-wrap gap-3 py-3 border-b items-center">
      <strong>{i.name} • {i.code}</strong>
      <span>{i.hours===null?'راجع الأداء':i.hours>0?i.hours.toFixed(1)+' ساعة':'راجع أول حجز مع الطيار'}</span>
      {i.received?<span>تم الاستلام</span>:<button disabled={busy} className="bg-teal-800 text-white px-3 py-2 rounded" onClick={()=>void accept(i.id)}>تأكيد الاستلام</button>}
    </div>)}
  </section>;
}
