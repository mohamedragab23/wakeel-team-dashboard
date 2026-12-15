import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import {
  SRS014_FLAG_OFF_BODY,
  isPayoutCyclesEnabled,
} from '@/lib/srs014Flags';
import { findPayoutCycleForPrep } from '@/lib/payoutCycles/store';
import { adminFeatureAllowed } from '@/lib/adminFeatureAccess';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  const decoded = verifyToken(token) as {
    role?: string;
    code?: string;
    name?: string;
    permissions?: string;
  } | null;
  const accessEq = await assertAdminApiAccess(decoded, 'equipment_liability');
  const canPrepFromCycles = adminFeatureAllowed(decoded?.permissions, 'payout_cycles');
  if (accessEq && !canPrepFromCycles) return accessEq;

  return NextResponse.json(
    { success: false, error: 'تجهيز أقساط المعدات تلقائياً متوقف. يسجل المشرف القسط يدوياً.' },
    { status: 410 }
  );

}

export async function GET(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  const decoded = verifyToken(token) as {
    role?: string;
    code?: string;
    name?: string;
    permissions?: string;
  } | null;
  const accessEq = await assertAdminApiAccess(decoded, 'equipment_liability');
  const canPrepFromCycles = adminFeatureAllowed(decoded?.permissions, 'payout_cycles');
  if (accessEq && !canPrepFromCycles) return accessEq;

  if (!isPayoutCyclesEnabled()) {
    return NextResponse.json(SRS014_FLAG_OFF_BODY, { status: 503 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const cycle = await findPayoutCycleForPrep({
      cycleId: String(searchParams.get('cycleId') || '').trim(),
      year: searchParams.get('year') ? Number(searchParams.get('year')) : undefined,
      month: searchParams.get('month') ? Number(searchParams.get('month')) : undefined,
      cycleNumber: searchParams.get('cycleNumber')
        ? Number(searchParams.get('cycleNumber'))
        : undefined,
    });
    if (!cycle) {
      return NextResponse.json({ success: false, error: 'دورة القبض غير موجودة' }, { status: 404 });
    }

    const format = String(searchParams.get('format') || 'json').trim().toLowerCase();
    if (format === 'xlsx') {
      return NextResponse.json({ success: false, error: 'التصدير القديم لا يشمل كل استقطاعات المشرفين. افتح مراجعة الاستقطاعات الجديدة لتحميل الملف الموحد.' }, { status: 410 });
    }

    const { listOutstandingIssues } = await import('@/lib/equipmentLiability/store');
    const { loadCycleDeductionExport } = await import('@/lib/equipmentDeductions/cycleSheetExport');
    const [outstanding, sheet] = await Promise.all([
      listOutstandingIssues(),
      loadCycleDeductionExport(cycle),
    ]);

    return NextResponse.json({
      success: true,
      cycle: {
        cycleId: cycle.cycleId,
        cycleNumber: cycle.cycleNumber,
        status: cycle.status,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
        payoutDate: cycle.payoutDate,
      },
      outstandingLiabilities: outstanding.length,
      sheetRows: sheet.total,
      equipmentRows: sheet.equipment,
      manualRows: sheet.manual,
      otherRows: sheet.other,
      filledFromLiabilities: sheet.filledFromLiabilities,
      excludedAutomaticEquipment: sheet.excludedAutomaticEquipment,
      note: 'هذا ملخص للسجل القديم فقط؛ ملف طلبات الموحد في مراجعة الاستقطاعات الجديدة.',
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[admin/equipment-auto-request-prep GET]', error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
