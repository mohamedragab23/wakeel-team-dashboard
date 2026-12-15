import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { getApproverConfig } from '@/lib/equipmentV2/config';
import { readFirstSheetObjects } from '@/lib/excelAdapter';
import { parsePayoutCycleRows, readPayoutCycleRows } from '@/lib/equipmentV2/sheetsStoreV2';
import { previewTalabatReport } from '@/lib/equipmentV2/talabatReportPreview';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Preview only: does not store, approve, or apply an allocation. */
export async function POST(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) return NextResponse.json({success:false,error:'غير مصرح'}, {status:401});
  const decoded = verifyToken(token);
  const denied = await assertAdminApiAccess(decoded, 'equipment_finance');
  if (denied) return denied;
  try {
    if (decoded?.role !== 'admin' || decoded.code !== getApproverConfig().mohamedUserId) return NextResponse.json({success:false,error:'المراجعة متاحة للأدمن المسؤول فقط'}, {status:403});
    const form = await request.formData();
    const file = form.get('file');
    const cycleId = String(form.get('cycleId') ?? '').trim();
    if (!(file instanceof File) || file.size === 0 || file.size > 10 * 1024 * 1024) return NextResponse.json({success:false,error:'ارفع تقريرًا صالحًا حتى 10 ميجابايت'}, {status:400});
    const cycles = parsePayoutCycleRows(await readPayoutCycleRows());
    if (!cycles.some((cycle) => cycle.cycleId === cycleId)) return NextResponse.json({success:false,error:'دورة القبض غير موجودة'}, {status:400});
    const bytes = Buffer.from(await file.arrayBuffer());
    const objects = await readFirstSheetObjects(bytes, {raw:true, dateMode:'native', defval:'', legacyXlsFallback:true});
    return NextResponse.json({success:true, data:previewTalabatReport(bytes, cycleId, objects)});
  } catch (error: unknown) {
    return NextResponse.json({success:false,error:error instanceof Error ? error.message : 'تعذرت قراءة التقرير'}, {status:400});
  }
}
