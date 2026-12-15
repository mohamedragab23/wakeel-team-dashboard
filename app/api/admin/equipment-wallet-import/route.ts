/**
 * Legacy wallet import metadata. Unsafe direct application is disabled;
 * use the read-only wallet preview while allocation is reviewed.
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { TALABAT_WALLET_SOURCE_COLUMNS } from '@/lib/equipmentDeductions/talabatWalletSource';
import {
  isAutoEquipmentDeductionsEnabled,
  isSrs014FinancialApplyEnabled,
} from '@/lib/srs014Flags';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function auth(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) {
    return { error: NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 }) };
  }
  const decoded = verifyToken(token) as {
    role?: string;
    permissions?: string;
    code?: string;
    name?: string;
  } | null;
  const access = await assertAdminApiAccess(decoded, 'equipment_liability');
  if (access) return { error: access };
  return { decoded };
}

export async function GET(request: NextRequest) {
  const a = await auth(request);
  if ('error' in a && a.error) return a.error;

  return NextResponse.json({
    success: true,
    sourceColumns: TALABAT_WALLET_SOURCE_COLUMNS,
    mapping: {
      REQUESTED_AMOUNT: TALABAT_WALLET_SOURCE_COLUMNS.requested,
      ACTUAL_AMOUNT: TALABAT_WALLET_SOURCE_COLUMNS.actual,
      internalActualField: 'actualWalletDeductionMilli',
    },
    safety: {
      financialApplyEnabled: isSrs014FinancialApplyEnabled(),
      autoRequestEnabled: isAutoEquipmentDeductionsEnabled(),
      walletMutationsByUs: false,
      ledgerMoneyMutations: false,
      payrollExecution: false,
    },
  });
}

export async function POST(request: NextRequest) {
  const a = await auth(request);
  if ('error' in a && a.error) return a.error;

  // The legacy import assigns the entire wallet total to one equipment
  // request. Disable it until reviewed allocations can be applied safely.
  return NextResponse.json(
    { success: false, error: 'التطبيق المباشر متوقف. استخدم معاينة المطابقة للمراجعة.' },
    { status: 409 }
  );

}
