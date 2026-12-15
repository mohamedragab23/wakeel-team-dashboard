import {NextRequest,NextResponse} from 'next/server';
import {extractBearerToken} from '@/lib/requestAuth';
import {verifyToken} from '@/lib/auth';
import {getCurrentSupervisorRiders} from '@/lib/dataService';
import {getRecruitmentV2Store} from '@/lib/recruitmentV2/store';
import {handoffs} from '@/lib/recruitmentV2/receipt';
import {buildFunnelEvent} from '@/lib/recruitmentV2/funnel';
import {getSupervisorPerformanceFiltered} from '@/lib/dataFilter';
import {riderCodesMatch} from '@/lib/riderCodeUtils';
export const dynamic='force-dynamic';
async function handle(req:NextRequest) {
  try {
    const token=extractBearerToken(req);
    const user=token ? verifyToken(token) : null;
    if(user?.role!=='supervisor' || !user.code) return NextResponse.json({success:false},{status:403});
    const owner=String(user.code).trim();
    const store=getRecruitmentV2Store();
    const [rows,events,roster]=await Promise.all([store.listCandidateRows(),store.listFunnelEvents(),getCurrentSupervisorRiders(owner)]);
    const list=handoffs(rows,events,owner,roster);
    if(req.method==='POST'){
      const {id}=await req.json();
      const item=list.find(r=>r.id===id);
      if(!item) return NextResponse.json({success:false},{status:409});
      if(!item.received) await store.appendFunnelEvent(buildFunnelEvent({
        eventId:item.id,candidateId:item.candidateId,type:'supervisor_received',actorUserId:owner,
        actorRole:'supervisor',note:'تأكيد استلام الطيار في كشف المشرف'
      }));
      return NextResponse.json({success:true});
    }
    const recent=list.filter(i=>!i.received || Date.parse(i.since)>Date.now()-8*86400000);
    const perf=recent.length ? await getSupervisorPerformanceFiltered(owner,new Date(Date.now()-9*86400000),new Date(),{riders:roster,strict:true}).catch(()=>null) : [];
    const data=recent.map(i=>{
      const day=new Date(i.since);
      const start=Number.isFinite(day.getTime()) ? day.toLocaleDateString('sv-SE',{timeZone:'Africa/Cairo'}) : '';
      const hours=perf && start && Date.now()-day.getTime()<8*86400000 ? perf.filter(p=>p.date>=start && p.date<new Date(Date.parse(start)+7*86400000).toISOString().slice(0,10) && riderCodesMatch(p.riderCode,i.code)).reduce((n,p)=>n+p.hours,0) : null;
      return {...i,hours};
    });
    return NextResponse.json({success:true,data},{headers:{'Cache-Control':'private, no-store'}});
  } catch {return NextResponse.json({success:false},{status:503});}
}
export const GET=handle;
export const POST=handle;
