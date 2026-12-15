import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertRecruitmentApiAccess } from '@/lib/recruitment/recruitmentAuth';
import {
  listNotifications,
  markNotificationRead,
} from '@/lib/recruitment/recruitmentNotifications';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
    }
    const decoded = verifyToken(token);
    const denied = await assertRecruitmentApiAccess(decoded);
    if (denied) return denied;

    const data = await listNotifications(
      String(decoded.code ?? ''),
      String(decoded.role ?? '')
    );
    const unread = data.filter((n) => !n.read).length;
    return NextResponse.json({ success: true, data, unread });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
    }
    const decoded = verifyToken(token);
    const denied = await assertRecruitmentApiAccess(decoded);
    if (denied) return denied;

    const body = await request.json();
    const id = body.id;
    if (!id) {
      return NextResponse.json({ success: false, error: 'معرف الإشعار مطلوب' }, { status: 400 });
    }
    if (!await markNotificationRead(id, String(decoded.code ?? ''), String(decoded.role ?? ''))) {
      return NextResponse.json({success:false,error:'تعذر تحديث الإشعار'}, {status:409});
    }
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
