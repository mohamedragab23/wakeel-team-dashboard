import { NextResponse } from 'next/server';
import { isTicketingDbConfigured } from '@/lib/ticketing/db/client';
import { isTransientConnectionError, retryTransientConnection, TicketRequestConflict } from '@/lib/ticketing/requestReliability';

export function ticketingDbUnavailableResponse(): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: 'نظام التذاكر غير مهيأ — يرجى ضبط TICKETING_DATABASE_URL وتشغيل migrate:ticketing',
    },
    { status: 503 }
  );
}

export function wrapTicketingHandler<T extends (...args: never[]) => Promise<NextResponse>>(
  handler: T
): T {
  return (async (...args: Parameters<T>) => {
    if (!isTicketingDbConfigured()) {
      return ticketingDbUnavailableResponse();
    }
    try {
      const request = args[0] as { method?: string } | undefined;
      // Safe to retry read-only requests once after a dropped DB connection.
      // Mutations remain single-attempt here and keep their idempotency rules.
      if (request?.method === 'GET') {
        return await retryTransientConnection(() => handler(...args));
      }
      return await handler(...args);
    } catch (err) {
      console.error('[ticketing]', err);
      if (err instanceof TicketRequestConflict) {
        return NextResponse.json({success:false,error:'تم إرسال طلب بهذا المعرف ببيانات مختلفة. راجع قائمة طلباتي قبل إنشاء طلب جديد.'}, {status:409});
      }
      if (isTransientConnectionError(err)) {
        const request = args[0] as { method?: string } | undefined;
        const error = request?.method === 'GET'
          ? 'تعذر تحميل بيانات التذكرة مؤقتًا. أعد المحاولة بعد لحظات.'
          : 'تعذر الاتصال بنظام الطلبات مؤقتًا. بياناتك ما زالت في الصفحة؛ حاول الإرسال مرة أخرى بنفس البيانات.';
        return NextResponse.json({success:false,error}, {status:503});
      }
      const safeMessages = new Set(['التذكرة غير موجودة','غير مصرح','لا يمكن تعديل طلب مغلق','لا يمكن الرد على طلب مغلق','غير مصرح بعرض هذا الطلب','ملف فارغ','الحد الأقصى 16 ميجابايت لكل ملف','نوع الملف غير مسموح (PDF, PNG, JPG فقط)','امتداد الملف غير مسموح']);
      if (err instanceof Error && safeMessages.has(err.message)) {
        return NextResponse.json({success:false,error:err.message}, {status:400});
      }
      return NextResponse.json({ success: false, error: 'تعذر إتمام العملية. راجع طلباتك وحاول مرة أخرى.' }, { status: 500 });
    }
  }) as T;
}
