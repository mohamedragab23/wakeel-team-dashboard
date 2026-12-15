import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/cronAuth';
import { ACTIVATED_RIDERS_IMPORT_TAB_TITLE, REACTIVATION_IMPORT_TAB_TITLE, getRecruitmentV2SpreadsheetId } from '@/lib/recruitmentV2/config';
import { buildImportTabClient, readImportTab } from '@/lib/recruitmentV2/importTab';
import { parseActivationImport, planActivationPreview } from '@/lib/recruitmentV2/activationSyncPreview';
import { getRecruitmentV2Store } from '@/lib/recruitmentV2/store';

export const dynamic = 'force-dynamic';
/** Preview only. No changes to candidate data, no notification and no equipment debt. */
export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ success:false, error:'Unauthorized' }, {status:401});
  try {
    const client = await buildImportTabClient();
    const spreadsheetId = getRecruitmentV2SpreadsheetId();
    const [newTab, reactivationTab, candidates] = await Promise.all([
      readImportTab(client, spreadsheetId, ACTIVATED_RIDERS_IMPORT_TAB_TITLE),
      readImportTab(client, spreadsheetId, REACTIVATION_IMPORT_TAB_TITLE),
      getRecruitmentV2Store().listCandidateRows(),
    ]);
    const preview = planActivationPreview(candidates, parseActivationImport(newTab.values), parseActivationImport(reactivationTab.values));
    const counts = { matched:0, review:0, not_found:0 };
    for (const item of preview) counts[item.decision.kind]++;
    return NextResponse.json({success:true, mode:'preview', counts});
  } catch {
    return NextResponse.json({success:false, error:'Unable to read or validate import tabs'}, {status:503});
  }
}
