import { createHash } from 'node:crypto';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { approveEquipmentAllocation } from './actualAllocationReview';
import { egpToPiasters } from './amounts';
import type { snapshotSubmittedSheet } from './submittedSheetSnapshot';
import type { previewTalabatReport } from './talabatReportPreview';

/** Only call with server-parsed snapshots, server-loaded liability and server-authenticated actor. */
export function allocationFromReports(input: {
  submitted: ReturnType<typeof snapshotSubmittedSheet>;
  actual: ReturnType<typeof previewTalabatReport>;
  liability: {liabilityId:string;riderCode:string;remainingPiasters:number};
  /** All outstanding liabilities for this rider; duplicates require manual review. */
  riderLiabilities: readonly {liabilityId:string;riderCode:string}[];
  componentAllocationsEgp: number[];
  actorCode: string;
  requiredApprover: string;
  confirmed: boolean;
  confirmedCompleteComponents: boolean;
  actualDate: string;
  approvedAt: string;
}) {
  const {submitted, actual, liability} = input;
  if (!submitted.cycleId || submitted.cycleId !== actual.cycleId) throw new Error('الدورتان مختلفتان');
  const code = normalizeRiderCodeForPerformance(liability.riderCode);
  const matches = input.riderLiabilities.filter((item) => normalizeRiderCodeForPerformance(item.riderCode) === code);
  if (matches.length !== 1 || matches[0].liabilityId !== liability.liabilityId) throw new Error('للمندوب أكثر من عهدة أو العهدة غير مؤكدة؛ يلزم المراجعة');
  const requestRow = submitted.items.find((row) => row.riderCode === code);
  const actualRow = actual.rows.find((row) => row.riderCode === code);
  if (!liability.liabilityId || !code || !requestRow || !actualRow) throw new Error('العهدة أو المندوب غير موجود في الملفين');
  const equipment = requestRow.components.filter((component) => component.label === 'معدات');
  if (equipment.length !== 1) throw new Error('يجب وجود مكون معدات واحد وواضح في الملف');
  const equipmentRequestedEgp = equipment[0].amountEgp;
  if (!Array.isArray(input.componentAllocationsEgp) || input.componentAllocationsEgp.length !== requestRow.components.length) throw new Error('حدد توزيع كل مكون');
  const distribution = requestRow.components.map((component,index) => {
    const paidEgp = input.componentAllocationsEgp[index];
    if (egpToPiasters(paidEgp) > egpToPiasters(component.amountEgp)) throw new Error('توزيع غير صالح لأحد الأسباب');
    return {label:component.label,requestedEgp:component.amountEgp,paidEgp};
  });
  if (distribution.reduce((total,item) => total + egpToPiasters(item.paidEgp),0) !== egpToPiasters(actualRow.actualEgp)) throw new Error('مجموع التوزيع لا يساوي خصم طلبات الفعلي');
  const equipmentAllocatedEgp = distribution.find((item) => item.label === 'معدات')!.paidEgp;
  if (!Number.isSafeInteger(liability.remainingPiasters) || liability.remainingPiasters < 0 || egpToPiasters(equipmentAllocatedEgp) > liability.remainingPiasters) throw new Error('السداد يتجاوز المتبقي على العهدة');
  const identity = createHash('sha256').update(JSON.stringify([liability.liabilityId,submitted.cycleId])).digest('hex');
  const approval = approveEquipmentAllocation({
    evidenceId:identity, liabilityId:liability.liabilityId, riderCode:code, cycleId:submitted.cycleId,
    actualTotalEgp:actualRow.actualEgp, equipmentRequestedEgp,
    otherRequestedEgp:requestRow.totalEgp-equipmentRequestedEgp,
    equipmentAllocatedEgp, actualDate:input.actualDate,
    reportReference:actual.reportSha256, approvedBy:input.actorCode, requiredApprover:input.requiredApprover,
    approvedAt:input.approvedAt, confirmed:input.confirmed, confirmedCompleteComponents:input.confirmedCompleteComponents,
  });
  return {approval, submittedSha256:submitted.fileSha256, actualSha256:actual.reportSha256, requestedEgp:requestRow.totalEgp, actualTotalEgp:actualRow.actualEgp, baseOutstandingPiasters:liability.remainingPiasters, distribution};
}
