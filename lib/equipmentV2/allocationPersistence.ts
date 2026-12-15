import type { allocationFromReports } from './allocationFromReports';

export type AllocationRecord = ReturnType<typeof allocationFromReports>;
export type AtomicAllocationStore = {
  /** Must be atomic across all processes; unique by liabilityId + cycleId. */
  insertOnce(record: AllocationRecord): Promise<'inserted' | 'exists_same' | 'exists_conflict'>;
};

/** Persist an approval without touching a liability, wallet, or Talabat. */
export async function persistReviewedAllocation(store: AtomicAllocationStore, record: AllocationRecord) {
  const result = await store.insertOnce(record);
  if (result === 'exists_conflict') throw new Error('يوجد اعتماد مختلف للعهدة والدورة؛ يلزم التصحيح والمراجعة');
  if (result !== 'inserted' && result !== 'exists_same') throw new Error('تعذر التأكد من حفظ الاعتماد');
  return {saved:true, duplicate:result === 'exists_same', financialApply:false, walletMutated:false, liabilityMutated:false} as const;
}
