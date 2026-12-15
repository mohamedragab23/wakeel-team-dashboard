import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/cronAuth';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';
import { runActivationReactivationSync } from '@/lib/recruitmentV2/activationReactivationSync';

export const dynamic = 'force-dynamic';

/** Scheduled reconciliation for approved activation/reactivation imports. */
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ success:false, error:'Unauthorized' }, { status:401 });
  if (process.env.RECRUITMENT_ACTIVATION_SYNC_ENABLED === 'false') {
    return NextResponse.json({ success:true, disabled:true, reason:'RECRUITMENT_ACTIVATION_SYNC_ENABLED=false' });
  }
  try {
    const store = getRecruitmentV2Store();
    const summary = await runActivationReactivationSync(store);
    return NextResponse.json({ success:true, ...summary });
  } catch (error) {
    console.error('[cron/recruitment-activation-sync]', error);
    return NextResponse.json({ success:false, error:'Recruitment sync unavailable' }, { status:503 });
  }
}
