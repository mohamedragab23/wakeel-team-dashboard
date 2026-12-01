'use client';

import FunnelDashboard from '@/components/recruitment/FunnelDashboard';

/**
 * Phase 4 — funnel dashboard (admin + recruitment manager). Girls see
 * their own numbers on /advertising/funnel instead (they never enter
 * /recruitment/* pages).
 */
export default function FunnelPage() {
  return <FunnelDashboard />;
}
