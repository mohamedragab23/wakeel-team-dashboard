import type { RoosterEmployeeRaw, RoosterContract } from '@/lib/rooster/riderMerge';

type ContractResult = { ok:true; startDate:string; contractId?: string } | { ok:false; reason:string };
/**
 * Resolve the Wakeel contract start from Rooster.  Active contracts are
 * preferred; `includeHistorical` is used only for a returning rider whose
 * active roster record is empty.  We still fail closed on ambiguous records.
 */
export function roosterContractStart(code: string, employees: RoosterEmployeeRaw[], includeHistorical = false): ContractResult {
  const matching = employees.filter(e => String(e.id) === code.trim());
  if (matching.length !== 1) return {ok:false, reason:'employee_missing_or_ambiguous'};
  const employee = matching[0];
  const all: RoosterContract[] = [...(employee.contracts || [])];
  if (employee.active_contract && !all.some(c => c.id === employee.active_contract?.id)) all.push(employee.active_contract);
  const wakeelAll = all.filter(c => /wakeel|الوكيل/i.test(`${c.contract?.name || ''} ${c.contract?.company_name || ''}`));
  const active = wakeelAll.filter(c => c.currently_active);
  const wakeel = active.length === 1 ? active : (includeHistorical && active.length === 0 ? wakeelAll : []);
  if (wakeel.length !== 1) return {ok:false, reason:'wakeel_contract_missing_or_ambiguous'};
  const raw = String(wakeel[0].start_at || wakeel[0].start || '').trim();
  let date: string;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) date = raw;
  else {
    const d = new Date(raw);
    if (Number.isNaN(d.valueOf()) || !/(?:Z|[+-]\d\d:\d\d)$/i.test(raw)) return {ok:false, reason:'invalid_contract_start'};
    const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);
    const value = (type:string) => parts.find(p => p.type === type)?.value || '';
    date = `${value('year')}-${value('month')}-${value('day')}`;
  }
  const parsed = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0,10) !== date) return {ok:false, reason:'invalid_contract_start'};
  return {ok:true, startDate:date};
}
