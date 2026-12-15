/**
 * Equipment V2 — dry-run final sheet generation API (Phase 3, flow 4).
 *
 * POST /api/equipment-v2/dry-run-sheet
 * Body: { cycleId }
 *
 * DRY-RUN ONLY. The response is the final Talabat sheet
 * (ID | Deduction | Reason | Contract) for review, plus the equipment
 * report and the declaration review list. NOTHING is posted, applied, or
 * written to any sheet by this route — Mohamed reviews the output and
 * uploads the sheet to Talabat's form by hand.
 * Any request that tries to apply (body.apply === true) is refused with
 * 400: Financial Apply stays OFF until 2 clean dry-run cycles with
 * matching totals + Mohamed's review each cycle (agreed 2026-11-29).
 */
import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { EquipmentV2Error } from '@/lib/equipmentV2/pricing';
import { buildDryRunSheet } from '@/lib/equipmentV2/dryRun';
import {
  getV2Store,
  parsePayoutCycleRows,
  readPayoutCycleRows,
} from '@/lib/equipmentV2/sheetsStoreV2';
import { appendAuditEntry } from '@/lib/equipmentV2/auditLog';
import { supervisorDeductionToSheetLine } from '@/lib/equipmentV2/supervisorDeductions';
import type { PayoutCycleRef } from '@/lib/equipmentV2/installments';
import { getSheetDataOrThrow } from '@/lib/googleSheets';
import { SHEET_EQUIPMENT_PAYROLL_ACTUAL, SHEET_DEDUCTIONS_IMPORT } from '@/lib/equipmentSheetConstants';
import { rowToPayoutCycle } from '@/lib/payoutCycles/store';
import { mergeLegacyDeductions } from '@/lib/equipmentV2/legacyDeductionMerge';
import { parseVerifiedEquipmentActuals } from '@/lib/equipmentV2/actualEvidence';
import { listAllAllocations } from '@/lib/equipmentV2/postgresAllocationStore';
import { getTicketingSql } from '@/lib/ticketing/db/client';

export const dynamic = 'force-dynamic';

/** GET: list payout cycles (for the cycle picker). Admin only. */
export async function GET(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }
  const decoded = verifyToken(token) as { role?: string; code?: string; name?: string } | null;
  const access = await assertAdminApiAccess(decoded, 'equipment_finance');
  if (access) return access;
  try {
    const cycleRows = await readPayoutCycleRows();
    const cycles: PayoutCycleRef[] = parsePayoutCycleRows(cycleRows).map((c) => ({
      cycleId: c.cycleId,
      cycleNumber: c.cycleNumber,
      startDate: c.startDate,
      endDate: c.endDate,
    }));
    return NextResponse.json({ success: true, cycles });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[equipment-v2/dry-run-sheet GET]', msg);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }
  const decoded = verifyToken(token) as { role?: string; code?: string; name?: string } | null;
  const access = await assertAdminApiAccess(decoded, 'equipment_finance');
  if (access) return access;

  try {
    const body = await request.json().catch(() => ({}));
    if (body?.apply === true) {
      return NextResponse.json(
        {
          success: false,
          error: 'التطبيق المالي مقفول — هذه النقطة تجريبية (dry-run) فقط. لا يوجد أي خصم يُنفَّذ من هنا.',
        },
        { status: 400 },
      );
    }
    const cycleId = String(body?.cycleId ?? '').trim();
    if (!cycleId) {
      return NextResponse.json({ success: false, error: 'دورة القبض مطلوبة' }, { status: 400 });
    }

    const cycleRows = await readPayoutCycleRows();
    const cycles: PayoutCycleRef[] = parsePayoutCycleRows(cycleRows).map((c) => ({
      cycleId: c.cycleId,
      cycleNumber: c.cycleNumber,
      startDate: c.startDate,
      endDate: c.endDate,
    }));
    if (!cycles.some((c) => c.cycleId === cycleId)) {
      return NextResponse.json({ success: false, error: 'دورة القبض غير موجودة' }, { status: 404 });
    }

    const store = getV2Store();
    const liabilities = await store.listLiabilities();
    const declarations = await store.listDeclarations();
    const supervisorRecords = await store.listSupervisorDeductions(cycleId);
    const supervisorLines = supervisorRecords.map(supervisorDeductionToSheetLine);
    const rawCycle = cycleRows.find((row) => String(row?.[0] ?? '').trim() === cycleId);
    const fullCycle = rawCycle ? rowToPayoutCycle(rawCycle, 0) : null;
    if (!fullCycle) throw new Error('بيانات دورة القبض غير مكتملة');
    const legacyRows = await getSheetDataOrThrow(SHEET_DEDUCTIONS_IMPORT, false);
    const merged = mergeLegacyDeductions(legacyRows, fullCycle, supervisorLines);
    // Read-only equipment-specific reconciliation; no ledger or wallet mutation.
    const actualRows = await getSheetDataOrThrow(SHEET_EQUIPMENT_PAYROLL_ACTUAL, false);
    const storedAllocations = await listAllAllocations(getTicketingSql());
    const actuals = [...parseVerifiedEquipmentActuals(actualRows), ...storedAllocations.map((record) => record.approval)];

    const result = buildDryRunSheet({
      cycleId,
      cycles,
      liabilities,
      supervisorLines: merged.lines,
      declarations,
      actuals,
    });
    result.sheet.exceptions.push(...merged.exceptions);

    // Best-effort audit trail for the dry-run itself (a failed audit write
    // must not fail the review output — the dry-run writes nothing else).
    try {
      const audit = appendAuditEntry([], {
        timestampIso: new Date().toISOString(),
        actorUserId: decoded?.code ?? '',
        actorRole: 'admin',
        action: 'dry_run_generated',
        liabilityId: '',
        riderCode: '',
        amountPiasters: result.sheet.totals.grandTotal * 100,
        balanceBeforePiasters: 0,
        balanceAfterPiasters: 0,
        reason: `dry-run sheet for cycle ${cycleId}: ${result.sheet.totals.riderCount} riders, ${result.sheet.totals.grandTotal} EGP, ${result.sheet.exceptions.length} exceptions`,
      });
      await store.appendAuditEntries(audit);
    } catch (auditError) {
      console.error('[equipment-v2/dry-run-sheet] audit append failed (dry-run still returned):', auditError);
    }

    return NextResponse.json({
      success: true,
      mode: 'dry-run',
      result,
      note: 'تجريبي فقط — لم يُنفَّذ أي خصم ولم يُكتب أي شيء في شيت الاستقطاع. راجع الشيت وقائمة الاستثناءات قبل أي رفع يدوي.',
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[equipment-v2/dry-run-sheet POST]', msg);
    if (error instanceof EquipmentV2Error) {
      const status = msg.includes('not configured') ? 503 : 400;
      return NextResponse.json({ success: false, error: msg }, { status });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
