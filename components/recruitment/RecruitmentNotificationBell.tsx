'use client';

import { useDistributionQueue } from './useDistributionQueue';
import { authFetch } from '@/lib/authFetch';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

/** جرس إشعارات التعيين — يُحدَّث كل دقيقتين */
export default function RecruitmentNotificationBell() {
  const queue = useDistributionQueue();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const [failed, setFailed] = useState(false);
  const { data, isError, refetch } = useQuery({
    queryKey: ['recruitment', 'notifications'],
    queryFn: async () => {
      const res = await authFetch('/api/recruitment/notifications');
      const json = await res.json();
      if (!json.success) throw new Error('تعذر تحميل الإشعارات');
      return { data: json.data, unread: json.unread ?? 0 };
    },
    refetchInterval: 2 * 60 * 1000 });

  const unread = data?.unread ?? 0;
  const items = data?.data ?? [];

  const markRead = async (id: string) => {
    const res = await authFetch('/api/recruitment/notifications', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json' },
      body: JSON.stringify({ id }) });
    if (!res.ok || !(await res.json()).success) throw new Error();
    queryClient.invalidateQueries({ queryKey: ['recruitment', 'notifications'] });
  };

  return (
    <div className="relative mt-3">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 text-sm text-[rgba(234,240,255,0.85)] hover:text-white"
        aria-label="إشعارات التعيين"
      >
        <span>🔔</span>
        <span>إشعارات</span>
        {unread > 0 && (
          <span className="bg-[#FB7185] text-white text-xs rounded-full px-2 py-0.5 min-w-[1.25rem] text-center">
            {unread}
          </span>
        )}
      </button>
      {queue.isError ? <button onClick={()=>void queue.refetch()}>تعذر تحميل التوزيع • أعد المحاولة</button> : !!queue.data?.count && <a className="block text-sm text-amber-300" href="/recruitment/v2-distribution">بانتظار التوزيع {queue.data.count}</a>}
      {(failed || isError) && <button onClick={() => {setFailed(false); void refetch()}}>تعذر تحديث الإشعارات • إعادة المحاولة</button>}
      {open && (
        <div className="absolute start-0 top-full mt-2 z-50 w-72 max-h-64 overflow-y-auto rounded-lg border border-[rgba(255,255,255,0.12)] bg-[#0a0e18] shadow-xl p-2">
          {!!queue.data?.count && !queue.isError && <a href="/recruitment/v2-distribution" className="block p-2 text-amber-300">توزيع المفعّلين • {queue.data.count} حالة منها {queue.data.issues} لمراجعة البيانات</a>}
          {isError ? null : items.length === 0 ? (
            <p className="text-sm text-[rgba(234,240,255,0.6)] p-2">لا توجد إشعارات</p>
          ) : (
            items.map((n: { id: string; message: string; read: boolean }) => (
              <button
                key={n.id}
                type="button"
                onClick={async () => {
                  const code = n.message.match(/طيار بانتظار التوزيع.*?\(كود ([^)]+)\)/)?.[1];
                  if (!n.read) {
                    try { await markRead(n.id); } catch { setFailed(true); }
                  }
                  if (code) window.location.assign('/recruitment/v2-distribution?rider=' + encodeURIComponent(code));
                }}
                className={`w-full text-start text-sm p-2 rounded hover:bg-[rgba(255,255,255,0.06)] ${
                  n.read ? 'opacity-60' : 'font-medium'
                }`}
              >
                {n.message}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
