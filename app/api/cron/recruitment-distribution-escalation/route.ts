import { NextRequest, NextResponse } from 'next/server';
import postgres from 'postgres';
import { isCronAuthorized } from '@/lib/cronAuth';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';
import { runDistributionEscalation } from '@/lib/recruitmentV2/distributionEscalation';
import { getMohamedUserId } from '@/lib/recruitmentV2/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
let sql: ReturnType<typeof postgres> | undefined;
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({success:false,error:'Unauthorized'}, {status:401});
  const url = process.env.TICKETING_DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim();
  if (!url) return NextResponse.json({success:false,error:'Coordination database unavailable'}, {status:503});
  try {
    sql ??= postgres(url, {max:2, prepare:false, connect_timeout:15, idle_timeout:10});
    const result = await sql.begin(async tx => {
      const lock = await tx`SELECT pg_try_advisory_xact_lock(740219031) AS acquired`;
      if (!lock[0]?.acquired) return {busy:true, created:0, missingTime:0, failures:0};
      return {busy:false, ...await runDistributionEscalation(getRecruitmentV2Store(), getMohamedUserId())};
    });
    return NextResponse.json({success:result.failures === 0,...result}, {status:result.failures ? 503 : 200});
  } catch (error) {
    console.error('[recruitment-distribution-escalation]', error);
    return NextResponse.json({success:false,error:'Escalation unavailable'}, {status:503});
  }
}
