import type {FunnelEvent} from './funnel';
import {riderCodesMatch} from '@/lib/riderCodeUtils';
import {ACTIVATION_STATUS_VALUE} from './config';

export function handoffs(rows:string[][], events:FunnelEvent[], owner:string, roster:{code:string;status?:string;name:string}[]) {
  return rows.flatMap(row=>{
    if(!owner || row[36]?.trim()!==owner || !row[37] || row[10]?.trim()!==ACTIVATION_STATUS_VALUE || !row[40] || !row[0]) return [];
    const rider=roster.find(r=>r.status==='نشط' && riderCodesMatch(r.code,row[40]));
    if(!rider) return [];
    const id='received_'+JSON.stringify([row[0],owner,row[37]]);
    const received=events.some(e=>e.eventId===id && e.type==='supervisor_received' && e.actorUserId===owner);
    return [{id,candidateId:row[0],name:rider.name,code:rider.code,since:row[37],received}];
  });
}
