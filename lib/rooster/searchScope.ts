import { riderCodesMatch } from '@/lib/riderCodeUtils';
import type { RoosterEmployeeRaw } from './riderMerge';

export function isWakeelSearchRider(employee: RoosterEmployeeRaw, dashboardRiders: readonly {code:string}[]): boolean {
  const contracts = (employee.active_contract ? [employee.active_contract] : (Array.isArray(employee.contracts) ? employee.contracts.filter((contract) => contract.currently_active) : []))
    .filter(Boolean)
    .map((item) => `${item?.contract?.name || ''} ${item?.contract?.company_name || ''}`.trim())
    .filter(Boolean);
  return contracts.some((name) => /wakeel|الوكيل/i.test(name)) || (!contracts.length && dashboardRiders.some((rider) => riderCodesMatch(rider.code,String(employee.id))));
}
