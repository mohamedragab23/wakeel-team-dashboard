import { parseExcelOrStringDateToIso } from './shiftAutomationLegacy';

export type ReviewHoursRow = { employee_id:string; supervisor:string; booked_hours:number; actual_hours:number; remaining_booked_hours:number; next_published_start:string|null; sessions:number; incomplete_actual:number; evaluated_sessions:number; published_sessions:number; future_sessions:number; no_show_sessions:number };
function seconds(value:unknown):number|null {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getHours()*3600+value.getMinutes()*60+value.getSeconds()+value.getMilliseconds()/1000;
  if (typeof value === 'number' && Number.isFinite(value)) return value * 86400;
  const match=String(value).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/);
  if (!match) return null;
  const h=Number(match[1]),m=Number(match[2]),s=Number(match[3]||0);
  return h<24 && m<60 && s<60 ? h*3600+m*60+s : null;
}
const header=(s:string)=>s.replace(/^\ufeff/,'').trim().toLowerCase().replace(/\s+/g,' ');
function interval(startDate:unknown,startTime:unknown,endDate:unknown,endTime:unknown):[number,number]|null {
  const a=parseExcelOrStringDateToIso(startDate),b=parseExcelOrStringDateToIso(endDate);
  const x=seconds(startTime),y=seconds(endTime);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(a)||!/^\d{4}-\d{2}-\d{2}$/.test(b)||x===null||y===null) return null;
  const start=Date.parse(a+'T00:00:00Z')+x*1000,end=Date.parse(b+'T00:00:00Z')+y*1000;
  return Number.isFinite(start)&&Number.isFinite(end)&&end>start&&end-start<=86400000?[start,end]:null;
}
function overlap(range:[number,number],dayStart:number):number {
  return Math.max(0,Math.min(range[1],dayStart+86400000)-Math.max(range[0],dayStart))/3600000;
}
export function reviewDates(files:Array<{headers:string[];rows:Record<string,any>[]}>):string[] {
  const days=new Set<string>();
  for(const file of files) {
    const keys=new Map(file.headers.map(h=>[header(h),h]));
    const needed=['planned start date','planned start time','planned end date','planned end time'];
    const actual=['actual start date','actual start time','actual end date','actual end time'];
    if(needed.some(k=>!keys.has(k))) continue;
    for(const row of file.rows) {
      const v=(key:string)=>row[keys.get(key)!];
      const groups=actual.every(k=>keys.has(k))?[needed,actual]:[needed];
      for(const group of groups){
        const range=interval(v(group[0]),v(group[1]),v(group[2]),v(group[3]));
        if(!range)continue;
        const first=new Date(range[0]).toISOString().slice(0,10);
        const last=new Date(range[1]-1).toISOString().slice(0,10);
        days.add(first);days.add(last);
      }
    }
  }
  return Array.from(days).sort();
}
export function calculateReviewHours(
  files:Array<{headers:string[];rows:Record<string,any>[]}>, day:string,
  employees:Array<{employee_id:string;supervisors:string}>, now=new Date()
): {rows:ReviewHoursRow[]; skipped:number; supported:boolean} {
  const required=['employee id','shift status','planned start date','planned end date','planned start time','planned end time','actual start date','actual end date','actual start time','actual end time'];
  const allowed=new Map(employees.map(e=>[String(e.employee_id).trim(),String(e.supervisors||'')]));
  const dayStart=Date.parse(day+'T00:00:00Z');
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const part=(name:string)=>parts.find(p=>p.type===name)?.value || '00';
  const nowWall=Date.parse(`${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}Z`);
  const accum=new Map<string,ReviewHoursRow>(), seen=new Set<string>();
  let skipped=0, supported=true;
  for(const file of files){
    const keys=new Map(file.headers.map(h=>[header(h),h]));
    if(required.some(x=>!keys.has(x))){supported=false;continue;}
    const value=(r:Record<string,any>,key:string)=>r[keys.get(key)!];
    for(const r of file.rows){
      const id=String(value(r,'employee id')??'').trim().replace(/\.0+$/,'');
      const status=String(value(r,'shift status')??'').toUpperCase().trim();
      if(!allowed.has(id)) continue;
      const noShow=/^NO[ _-]*SHOW/.test(status);
      if(!noShow && status!=='EVALUATED' && status!=='PUBLISHED') continue;
      const planned=interval(value(r,'planned start date'),value(r,'planned start time'),value(r,'planned end date'),value(r,'planned end time'));
      const as=seconds(value(r,'actual start time')), ae=seconds(value(r,'actual end time'));
      const ad1=parseExcelOrStringDateToIso(value(r,'actual start date')),ad2=parseExcelOrStringDateToIso(value(r,'actual end date'));
      const actual=interval(ad1,value(r,'actual start time'),ad2,value(r,'actual end time'));
      const bookedHours=planned?overlap(planned,dayStart):0;
      const actualHours=actual?overlap(actual,dayStart):0;
      if(!planned && (parseExcelOrStringDateToIso(value(r,'planned start date'))===day || actualHours>0)) skipped++;
      if(!bookedHours && (noShow || !actualHours))continue;
      const shiftId=keys.has('shift id')?String(value(r,'shift id')??'').trim():'';
      const key=shiftId ? 'id:'+shiftId : planned ? JSON.stringify([id,planned[0],planned[1],status]) : JSON.stringify([id,actual?.[0],actual?.[1],status]);
      if(seen.has(key))continue;
      seen.add(key);
      const item:ReviewHoursRow=accum.get(id)||{employee_id:id,supervisor:allowed.get(id)!,booked_hours:0,actual_hours:0,remaining_booked_hours:0,next_published_start:null,sessions:0,incomplete_actual:0,evaluated_sessions:0,published_sessions:0,future_sessions:0,no_show_sessions:0};
      if(noShow){item.no_show_sessions++;accum.set(id,item);continue;}
      item.booked_hours+=bookedHours;
      if(bookedHours) item.sessions++;
      if(status==='EVALUATED')item.evaluated_sessions++;
      if(status==='PUBLISHED' && bookedHours) item.published_sessions++;
      if(status==='PUBLISHED' && bookedHours && planned) {
        item.remaining_booked_hours+=Math.max(0,Math.min(planned[1],dayStart+86400000)-Math.max(planned[0],dayStart,nowWall))/3600000;
        if(planned[0]>nowWall) {
          item.future_sessions++;
          const start=new Date(planned[0]).toISOString().slice(0,16).replace('T',' ');
          if(!item.next_published_start || start<item.next_published_start)item.next_published_start=start;
        }
      }
      if(actual) item.actual_hours+=actualHours;
      else if(bookedHours && (as!==null||ae!==null||ad1||ad2)) item.incomplete_actual++;
      accum.set(id,item);
    }
  }
  return {rows:Array.from(accum.values()),skipped,supported};
}
