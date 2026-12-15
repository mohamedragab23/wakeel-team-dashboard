import { withSheetWriteLock } from '@/lib/upstashRest';
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { adminFeatureAllowed, parseLimitedFeatures } from '@/lib/adminFeatureAccess';
import { resetRecruitmentManagerData } from '@/lib/recruitment/recruitmentService';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const token = extractBearerToken(request);
    if (!token) return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
    const decoded = verifyToken(token);
    if (decoded.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'هذه العملية متاحة للأدمن فقط' }, { status: 403 });
    }
    const limited = parseLimitedFeatures(decoded.permissions);
    if (limited !== null && !adminFeatureAllowed(decoded.permissions, 'recruitment')) {
      return NextResponse.json({ success: false, error: 'لا تملك صلاحية التعيينات' }, { status: 403 });
    }

    const body = await request.json();
    if (body.confirmed !== true || (body.clearAll != null && typeof body.clearAll !== 'boolean')) {
      return NextResponse.json({ success: false, error: 'تأكيد العملية مطلوب' }, { status: 400 });
    }
    const clearAll = body.clearAll === true;
    const managerCode = String(body.managerCode ?? '').trim();
    if (!clearAll && !managerCode) {
      return NextResponse.json(
        { success: false, error: 'اكتب كود مسؤول التعيينات أولاً' },
        { status: 400 }
      );
    }

    const result = await withSheetWriteLock('recruitment-reset', () => resetRecruitmentManagerData({ managerCode, clearAll, actorCode: decoded.code, actorName: decoded.name ?? decoded.code }));
    return NextResponse.json({ success: true, data: result });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
