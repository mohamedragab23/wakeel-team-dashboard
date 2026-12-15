import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { getApproverConfig } from '@/lib/equipmentV2/config';
import { parsePayoutCycleRows, readPayoutCycleRows } from '@/lib/equipmentV2/sheetsStoreV2';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { readFirstSheetObjects } from '@/lib/excelAdapter';
import { snapshotSubmittedSheet } from '@/lib/equipmentV2/submittedSheetSnapshot';
import { previewTalabatReport } from '@/lib/equipmentV2/talabatReportPreview';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Preview the exact two uploaded files. Does not approve or write. */
export async function POST(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) return NextResponse.json({success:false,error:'غير مصرح'}, {status:401});
  const actor = verifyToken(token);
  const denied = await assertAdminApiAccess(actor, 'equipment_finance');
  if (denied) return denied;
  try {
    if (actor?.role !== 'admin' || actor.code !== getApproverConfig().mohamedUserId) return NextResponse.json({success:false,error:'المراجعة متاحة للأدمن المسؤول فقط'}, {status:403});
    const form = await request.formData();
    const sent = form.get('submittedFile'); const report = form.get('reportFile');
    const cycleId = String(form.get('cycleId') ?? '').trim();
    const riderCode = normalizeRiderCodeForPerformance(String(form.get('riderCode') ?? ''));
    if (!(sent instanceof File) || !(report instanceof File) || !sent.size || !report.size || sent.size > 10485760 || report.size > 10485760 || !riderCode) throw new Error('ارفع الملفين وحدد الطيار');
    if (!parsePayoutCycleRows(await readPayoutCycleRows()).some((cycle) => cycle.cycleId === cycleId)) throw new Error('الدورة غير موجودة');
    const sentBytes=Buffer.from(await sent.arrayBuffer()); const actualBytes=Buffer.from(await report.arrayBuffer());
    const options={raw:true,dateMode:'native' as const,defval:'',legacyXlsFallback:true};
    const [sentRows,actualRows]=await Promise.all([readFirstSheetObjects(sentBytes,options),readFirstSheetObjects(actualBytes,options)]);
    const submitted=snapshotSubmittedSheet(sentBytes,cycleId,sentRows);
    const actual=previewTalabatReport(actualBytes,cycleId,actualRows);
    const item=submitted.items.find((row)=>row.riderCode===riderCode);
    const paid=actual.rows.find((row)=>row.riderCode===riderCode);
    if (!item || !paid || item.components.filter((component)=>component.label==='معدات').length !== 1) throw new Error('الطيار أو مكون المعدات غير واضح في الملفين');
    return NextResponse.json({success:true,data:{cycleId,riderCode,requestedEgp:item.totalEgp,actualEgp:paid.actualEgp,components:item.components,submittedSha256:submitted.fileSha256,reportSha256:actual.reportSha256}});
  } catch (error: unknown) {
    return NextResponse.json({success:false,error:error instanceof Error ? error.message : 'تعذرت المعاينة'}, {status:400});
  }
}
