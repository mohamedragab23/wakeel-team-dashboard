import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { reviewedLiabilitySummary, type ReviewedEquipmentAllocation } from './actualAllocationReview';
import type { StoredLiability } from './sheetsStoreV2';

/** Project confirmed payments for display only; the sheet liability is unchanged. */
export function approvedLiabilityView(liability: StoredLiability, allocations: readonly ReviewedEquipmentAllocation[]): StoredLiability {
  const review = reviewedLiabilitySummary({liabilityId:liability.liabilityId,riderCode:normalizeRiderCodeForPerformance(liability.riderCode),originalPiasters:liability.originalDebtPiasters,cashPaidPiasters:liability.cashPaidPiasters+liability.talabatDeductedPiasters,allocations});
  return {...liability,talabatDeductedPiasters:liability.talabatDeductedPiasters+review.talabatPaidPiasters,remainingPiasters:review.remainingPiasters,status:review.settled ? 'settled' : 'open'};
}
