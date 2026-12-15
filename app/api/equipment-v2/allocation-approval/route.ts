import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { getApproverConfig } from '@/lib/equipmentV2/config';
import { getV2Store, parsePayoutCycleRows, readPayoutCycleRows } from '@/lib/equipmentV2/sheetsStoreV2';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { readFirstSheetObjects } from '@/lib/excelAdapter';
import { snapshotSubmittedSheet } from '@/lib/equipmentV2/submittedSheetSnapshot';
import { previewTalabatReport } from '@/lib/equipmentV2/talabatReportPreview';
import { allocationFromReports } from '@/lib/equipmentV2/allocationFromReports';
import { persistReviewedAllocation } from '@/lib/equipmentV2/allocationPersistence';
import { postgresAllocationStore, listLiabilityAllocations } from '@/lib/equipmentV2/postgresAllocationStore';
import { reviewedLiabilitySummary } from '@/lib/equipmentV2/actualAllocationReview';
import { computeRemaining } from '@/lib/equipmentV2/liability';
import { getTicketingSql } from '@/lib/ticketing/db/client';
import { isEgpAmount } from '@/lib/equipmentV2/amounts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const token=extractBearerToken(request);
  if (!token) return NextResponse.json({success:false,error:'غير مصرح'},{status:401});
  const actor=verifyToken(token);
  const denied=await assertAdminApiAccess(actor,'equipment_finance');
  if (denied) return denied;
  try {
    if (actor?.role !== 'admin' || actor.code !== getApproverConfig().mohamedUserId) return NextResponse.json({success:false,error:'السجل متاح للأدمن المسؤول فقط'},{status:403});
    const code=normalizeRiderCodeForPerformance(request.nextUrl.searchParams.get('riderCode') || '');
    if (!code) return NextResponse.json({success:false,error:'كود الطيار مطلوب'},{status:400});
    const liabilities=(await getV2Store().listLiabilities()).filter((item)=>normalizeRiderCodeForPerformance(item.riderCode)===code);
    const sql=getTicketingSql();
    const records=(await Promise.all(liabilities.map((liability)=>listLiabilityAllocations(sql,liability.liabilityId)))).flat();
    return NextResponse.json({success:true,data:records.map((record)=>({cycleId:record.approval.cycleId,liabilityId:record.approval.liabilityId,actualDate:record.approval.actualDate,approvedAt:record.approval.approvedAt,actualTotalEgp:record.actualTotalEgp,distribution:record.distribution}))});
  } catch {
    return NextResponse.json({success:false,error:'تعذر قراءة سجل الاعتمادات'},{status:500});
  }
}

export async function POST(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) return NextResponse.json({success:false,error:'غير مصرح'}, {status:401});
  const actor = verifyToken(token);
  const denied = await assertAdminApiAccess(actor, 'equipment_finance');
  if (denied) return denied;
  try {
    const approver = getApproverConfig().mohamedUserId;
    if (actor?.role !== 'admin' || actor.code !== approver) return NextResponse.json({success:false,error:'الاعتماد متاح للأدمن المسؤول فقط'}, {status:403});
    const form = await request.formData();
    const submittedFile = form.get('submittedFile');
    const reportFile = form.get('reportFile');
    const cycleId = String(form.get('cycleId') ?? '').trim();
    const riderCode = normalizeRiderCodeForPerformance(String(form.get('riderCode') ?? ''));
    const date = String(form.get('actualDate') ?? '').trim();
    const distributionRaw = String(form.get('componentAllocationsEgp') ?? '');
    let distribution: unknown;
    try { distribution = JSON.parse(distributionRaw); } catch { throw new Error('حدد توزيع كل سبب'); }
    if (!(submittedFile instanceof File) || !(reportFile instanceof File) || !submittedFile.size || !reportFile.size || submittedFile.size > 10485760 || reportFile.size > 10485760 || !Array.isArray(distribution) || distribution.length > 50 || !distribution.every(isEgpAmount)) throw new Error('ارفع الملفين وأدخل توزيعًا صحيحًا');
    const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || Number.isNaN(Date.parse(date))) throw new Error('تاريخ تقرير الخصم غير صالح');
    const cycles = parsePayoutCycleRows(await readPayoutCycleRows());
    const cycle = cycles.find((item) => item.cycleId === cycleId);
    if (!cycle || date < cycle.startDate) throw new Error('الدورة أو تاريخ التقرير غير صالح');
    const liabilities = await getV2Store().listLiabilities();
    const candidates = liabilities.filter((item) => normalizeRiderCodeForPerformance(item.riderCode) === riderCode && computeRemaining(item) > 0);
    if (candidates.length !== 1) throw new Error('العهدة غير موجودة أو متعددة؛ يلزم المراجعة');
    const liability = candidates[0];
    if (liability.status !== 'open' || liability.remainingPiasters !== computeRemaining(liability)) throw new Error('رصيد العهدة غير متطابق؛ يلزم المراجعة');
    const submittedBytes = Buffer.from(await submittedFile.arrayBuffer());
    const reportBytes = Buffer.from(await reportFile.arrayBuffer());
    const options = {raw:true,dateMode:'native' as const,defval:'',legacyXlsFallback:true};
    const [submittedRows, reportRows] = await Promise.all([readFirstSheetObjects(submittedBytes,options),readFirstSheetObjects(reportBytes,options)]);
    const submitted = snapshotSubmittedSheet(submittedBytes,cycleId,submittedRows);
    const actual = previewTalabatReport(reportBytes,cycleId,reportRows);
    const record = allocationFromReports({submitted,actual,liability:{liabilityId:liability.liabilityId,riderCode:liability.riderCode,remainingPiasters:liability.remainingPiasters},riderLiabilities:candidates,componentAllocationsEgp:distribution,actorCode:actor.code,requiredApprover:approver,confirmed:form.get('confirmed') === 'true',confirmedCompleteComponents:form.get('confirmedCompleteComponents') === 'true',actualDate:date,approvedAt:new Date().toISOString()});
    const sql = getTicketingSql();
    const result = await persistReviewedAllocation(postgresAllocationStore(sql),record);
    const allocations = await listLiabilityAllocations(sql,liability.liabilityId);
    const summary = reviewedLiabilitySummary({liabilityId:liability.liabilityId,riderCode:normalizeRiderCodeForPerformance(liability.riderCode),originalPiasters:liability.originalDebtPiasters,cashPaidPiasters:liability.cashPaidPiasters + liability.talabatDeductedPiasters,allocations:allocations.map((item)=>item.approval)});
    return NextResponse.json({success:true,result,summary,totalTalabatPaidPiasters:liability.talabatDeductedPiasters + summary.talabatPaidPiasters,distribution:record.distribution});
  } catch (error: unknown) {
    console.error('[equipment-v2/allocation-approval]', error instanceof Error ? error.name : 'error');
    return NextResponse.json({success:false,error:'تعذر اعتماد التوزيع. راجع الملفين والدورة والعهدة، أو اطلب مراجعة السجلات.'},{status:400});
  }
}
