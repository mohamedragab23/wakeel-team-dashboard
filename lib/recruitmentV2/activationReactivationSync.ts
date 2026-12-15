import { ACTIVATION_STATUS_VALUE, getMohamedUserId } from './config';
import { buildImportTabClient, readImportTab } from './importTab';
import { ACTIVATED_RIDERS_IMPORT_TAB_TITLE, REACTIVATION_IMPORT_TAB_TITLE, getRecruitmentV2SpreadsheetId } from './config';
import { parseActivationImport, planActivationPreview } from './activationSyncPreview';
import { roosterContractStart } from './roosterContractStart';
import { RoosterClient } from '@/lib/rooster/RoosterClient';
import { ensurePendingNotification } from './pendingNotification';
import { buildFunnelEvent } from './funnel';
import type { RecruitmentV2Store } from './store';

export type ActivationSyncSummary = {
  matched: number; updated: number; notified: number; historical: number; review: number; skipped: number;
  errors: Array<{ candidateId: string; reason: string }>;
};

/**
 * One bounded, idempotent reconciliation pass.  It never invents a rider
 * code/date and never changes an unapproved candidate; such rows are returned
 * as review items for the recruitment manager.  Re-running the pass is safe:
 * targeted cells are only filled when empty and notifications are stable-keyed.
 */
export async function runActivationReactivationSync(store: Pick<RecruitmentV2Store, 'listCandidateRows'|'updateCandidateCells'|'hasNotification'|'appendNotificationRow'|'appendFunnelEvent'>, adminId = getMohamedUserId()): Promise<ActivationSyncSummary> {
  const client = await buildImportTabClient();
  const spreadsheetId = getRecruitmentV2SpreadsheetId();
  const [newTab, reactivationTab, rows] = await Promise.all([
    readImportTab(client, spreadsheetId, ACTIVATED_RIDERS_IMPORT_TAB_TITLE),
    readImportTab(client, spreadsheetId, REACTIVATION_IMPORT_TAB_TITLE),
    store.listCandidateRows(),
  ]);
  const preview = planActivationPreview(rows, parseActivationImport(newTab.values), parseActivationImport(reactivationTab.values));
  const out: ActivationSyncSummary = { matched:0, updated:0, notified:0, historical:0, review:0, skipped:0, errors:[] };
  for (const item of preview) {
    try {
    if (item.decision.kind === 'review') out.errors.push({candidateId:item.candidateId,reason:item.decision.reason});
    if (item.decision.kind !== 'matched') { item.decision.kind === 'review' ? out.review++ : out.skipped++; continue; }
    out.matched++;
    const row = rows.find(r => String(r[0] ?? '').trim() === item.candidateId);
    if (!row) { out.review++; out.errors.push({candidateId:item.candidateId, reason:'candidate_missing'}); continue; }
    if (String(row[10] ?? '').trim() !== ACTIVATION_STATUS_VALUE) { out.review++; out.errors.push({candidateId:item.candidateId, reason:'candidate_not_approved'}); continue; }
    const lookup = await RoosterClient.searchRiderContracts(item.decision.riderCode);
    if (!lookup.success || lookup.employees.length !== 1) { out.review++; out.errors.push({candidateId:item.candidateId, reason:lookup.success ? 'rooster_missing_or_ambiguous' : lookup.reason}); continue; }
    const contract = roosterContractStart(item.decision.riderCode, lookup.employees, String(row[23]).trim() === 'نعم');
    if (!contract.ok) { out.review++; out.errors.push({candidateId:item.candidateId, reason:contract.reason}); continue; }
    const priorCode = String(row[40] ?? '').trim();
    const priorDate = String(row[11] ?? '').trim();
    if (priorCode && priorCode !== item.decision.riderCode) { out.review++; out.errors.push({candidateId:item.candidateId, reason:'existing_code_conflict'}); continue; }
    if (priorDate && priorDate !== contract.startDate) { out.review++; out.errors.push({candidateId:item.candidateId, reason:'existing_activation_date_conflict'}); continue; }
    const cells: Record<number,string> = {};
    if (!priorCode) cells[40] = item.decision.riderCode;
    if (!priorDate) cells[11] = contract.startDate;
    if (Object.keys(cells).length) {
      await store.updateCandidateCells(item.candidateId, cells);
      await store.appendFunnelEvent(buildFunnelEvent({candidateId:item.candidateId,type:'activated',actorUserId:'recruitment-sync',actorRole:'system',governorate:String(row[24] ?? ''),note:'وقت تأكيد المطابقة تلقائيًا، وقد يختلف عن وقت التفعيل الفعلي'}));
      out.updated++;
    }
    if (!String(row[36] ?? '').trim()) {
      const created = await ensurePendingNotification(store, {candidateId:item.candidateId, candidateName:String(row[1] ?? ''), riderCode:item.decision.riderCode, governorate:String(row[24] ?? ''), adminId});
      if (created) out.notified++;
    }
    if (lookup.success && lookup.employees[0]?.contracts?.some(c => !c.currently_active)) out.historical++;
    } catch {
      out.review++;
      out.errors.push({candidateId:item.candidateId,reason:'candidate_sync_failed'});
    }
  }
  return out;
}
