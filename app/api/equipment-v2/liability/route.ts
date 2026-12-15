/**
 * Equipment V2 — liability screen API (Phase 3, flow 2).
 *
 * GET /api/equipment-v2/liability?riderCode=652049
 *
 * Admin only, behind the independent 'equipment_liability' permission.
 * Permanent debt history: the view merges V2 liabilities with the LEGACY
 * liability tab (read-only) — a rider-code search shows original debt,
 * cash paid, Talabat-deducted, remaining, settlement status, and the full
 * audit log, INCLUDING terminated riders (no status filtering anywhere).
 * Fail-closed: if the legacy read fails, the route answers 500 instead of
 * a partial "no debt" view. When the V2 store is not configured yet, the
 * view is legacy-only and says so (v2Configured: false).
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { EquipmentV2Error } from '@/lib/equipmentV2/pricing';
import { buildLiabilityView } from '@/lib/equipmentV2/liabilityView';
import type { AuditEntry } from '@/lib/equipmentV2/auditLog';
import { listAllAllocations } from '@/lib/equipmentV2/postgresAllocationStore';
import { getTicketingSql } from '@/lib/ticketing/db/client';
import { approvedLiabilityView } from '@/lib/equipmentV2/approvedLiabilityView';
import {
  getV2Store,
  readLegacyLiabilityRows,
  type StoredLiability,
} from '@/lib/equipmentV2/sheetsStoreV2';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }
  const decoded = verifyToken(token) as { role?: string; code?: string; name?: string } | null;
  const access = await assertAdminApiAccess(decoded, 'equipment_liability');
  if (access) return access;

  const riderCode = new URL(request.url).searchParams.get('riderCode')?.trim() ?? '';
  if (!riderCode) {
    return NextResponse.json({ success: false, error: 'كود الطيار مطلوب' }, { status: 400 });
  }

  try {
    // Legacy history is the permanent record — a failed read must not look like "no debt".
    const legacyRows = await readLegacyLiabilityRows();

    let v2Liabilities: StoredLiability[] = [];
    let auditEntries: AuditEntry[] = [];
    let v2Configured = true;
    try {
      const store = getV2Store();
      v2Liabilities = await store.listLiabilities();
      auditEntries = await store.listAuditEntries();
      const allocations = await listAllAllocations(getTicketingSql());
      v2Liabilities = v2Liabilities.map((liability) => approvedLiabilityView(liability,allocations.map((item)=>item.approval)));
    } catch (e) {
      if (e instanceof EquipmentV2Error && e.message.includes('EQUIPMENT_V2_SPREADSHEET_ID')) {
        v2Configured = false;
      } else {
        throw e;
      }
    }

    const view = buildLiabilityView({
      riderCode,
      v2Liabilities,
      legacyRows,
      auditLog: auditEntries,
      v2Configured,
    });
    return NextResponse.json({ success: true, view });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[equipment-v2/liability GET]', msg);
    // Fail closed — never report an empty history as success when a read failed.
    return NextResponse.json(
      { success: false, error: msg || 'فشل قراءة العهد — لم يتم إرجاع بيانات فارغة' },
      { status: 500 },
    );
  }
}
