const DAY_MS = 86_400_000;

/** Include adjacent dates so actual and planned intervals can be clipped at midnight. */
export function shiftImportRanges(startDate:string, endDate:string, maxDays=31):Array<{startDate:string;endDate:string}> {
  const parse=(value:string)=>{
    const ms=Date.parse(value+'T00:00:00Z');
    if(!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10)!==value) throw new Error('Invalid date');
    return ms;
  };
  const start=parse(startDate),end=parse(endDate);
  if(end<start || !Number.isInteger(maxDays) || maxDays<1 || (end-start)/DAY_MS+1>maxDays) throw new Error('Invalid range');
  const result:Array<{startDate:string;endDate:string}>=[];
  const last=end+DAY_MS;
  for(let cursor=start-DAY_MS;cursor<=last;cursor+=maxDays*DAY_MS){
    result.push({startDate:new Date(cursor).toISOString().slice(0,10),endDate:new Date(Math.min(last,cursor+(maxDays-1)*DAY_MS)).toISOString().slice(0,10)});
  }
  return result;
}
