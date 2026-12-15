import { buildNotificationRow, type FunnelEvent } from './funnel';
import { isAwaitingDistribution } from './pickup';
import type { RecruitmentV2Store } from './store';

/** Time the dashboard recorded activation. It may be later than actual activation. */
export function confirmationTimes(events: FunnelEvent[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const event of events) {
    if (event.type !== 'activated' || !Number.isFinite(Date.parse(event.createdAtIso))) continue;
    const old = result.get(event.candidateId);
    if (!old || Date.parse(event.createdAtIso) > Date.parse(old)) result.set(event.candidateId, event.createdAtIso);
  }
  return result;
}

export async function runDistributionEscalation(
  store: Pick<RecruitmentV2Store, 'listCandidateRows'|'listFunnelEvents'|'hasNotification'|'appendNotificationRow'>,
  adminId: string, now = new Date()
) {
  const [rows, events] = await Promise.all([store.listCandidateRows(), store.listFunnelEvents()]);
  const times = confirmationTimes(events);
  let created = 0, missingTime = 0, failures = 0;
  for (const row of rows) {
    if (!isAwaitingDistribution({activationStatus:String(row[10] ?? ''), finalAssignedSupervisorCode:String(row[36] ?? '')})) continue;
    const id = String(row[0] ?? '').trim();
    const timestamp = times.get(id);
    if (!id || !timestamp || Date.parse(timestamp) > now.getTime()) { missingTime++; continue; }
    const ageMinutes = (now.getTime() - Date.parse(timestamp)) / 60000;
    for (const threshold of [30, 120]) {
      if (ageMinutes < threshold) continue;
      const notificationId = `distribution_sla_${id}_${timestamp}_${threshold}`;
      try {
        if (await store.hasNotification(notificationId)) continue;
        await store.appendNotificationRow(buildNotificationRow({
          notificationId, targetRole:'admin', targetUserCode:adminId,
          message:`طيار بانتظار التوزيع: ${String(row[1] ?? '')} (كود ${String(row[40] ?? '')}) — ${threshold === 30 ? 'مر 30 دقيقة' : 'مرّت ساعتان'} منذ تأكيد التفعيل في الداشبورد`,
          createdAtIso:now.toISOString(),
        }));
        created++;
      } catch { failures++; }
    }
  }
  return { created, missingTime, failures };
}
