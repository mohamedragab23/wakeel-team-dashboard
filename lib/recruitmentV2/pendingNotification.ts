import { buildPendingDistributionNotificationRow } from './funnel';
import type { RecruitmentV2Store } from './store';

/** A retry-safe notification for an activated candidate awaiting assignment. */
export async function ensurePendingNotification(
  store: Pick<RecruitmentV2Store, 'hasNotification' | 'appendNotificationRow'>,
  input: { candidateId: string; candidateName: string; riderCode: string; governorate?: string; adminId: string }
): Promise<boolean> {
  const candidateId = input.candidateId.trim();
  if (!candidateId) throw new Error('معرف المرشح مطلوب للإشعار');
  const notificationId = `pending_distribution_${candidateId}`;
  if (await store.hasNotification(notificationId)) return false;
  await store.appendNotificationRow(buildPendingDistributionNotificationRow({
    notificationId,
    candidateName: input.candidateName,
    riderCode: input.riderCode,
    governorate: input.governorate,
    mohamedUserId: input.adminId,
  }));
  return true;
}
