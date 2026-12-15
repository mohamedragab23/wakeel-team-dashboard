import {getCurrentSupervisorRiders} from '@/lib/dataService';
import {riderCodesMatch} from '@/lib/riderCodeUtils';

export async function verifyRoster(row: string[], read = getCurrentSupervisorRiders) {
  const roster = await read(row[3]);
  const hits = roster.filter(r => riderCodesMatch(r.code, row[0]));
  if (hits.length !== 1 || hits[0].supervisorCode !== row[3] || hits[0].status !== 'نشط') {
    throw new Error('تمت محاولة حفظ المندوب ولم يتأكد ظهوره نشطًا مرة واحدة لدى المشرف. راجع صف المناديب قبل إعادة المحاولة.');
  }
}
