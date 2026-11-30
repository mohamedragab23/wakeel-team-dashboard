'use client';

import FunnelDashboard from '@/components/recruitment/FunnelDashboard';

/**
 * Phase 4 — the advertising girl's own funnel numbers. The API forces
 * the scope to her own user id server-side; she sees only her own
 * applicants, never anyone else's.
 */
export default function GirlFunnelPage() {
  return <FunnelDashboard />;
}
