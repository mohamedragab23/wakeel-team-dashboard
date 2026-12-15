import { ensureSheetExists, ensureHeaderRow, getSheetDataOrThrow, appendToSheet, updateSheetRow } from '@/lib/googleSheets';
/**
 * SRS-014 Phase 4D.5 — gated HTTP shell for production financial apply.
 *
 * FEATURE_SRS014_FINANCIAL_APPLY_ENABLED defaults OFF → ZERO mutations.
 * Approved production function: runProductionFinancialApplyLine (lib).
 * Not connected to cron / Auto REQUEST / legacy paid-on-cron.
 */

import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { assertAdminApiAccess } from '@/lib/adminApiAccess';
import { adminHasPermission } from '@/lib/adminPermissions';
import {
  isSrs014FinancialApplyEnabled,
  SRS014_FLAG_OFF_BODY,
} from '@/lib/srs014Flags';
import {
  createLiveFinancialApplyPorts,
  financialApplyObservability,
  runProductionFinancialApplyLine,
  validateProductionFinancialApplyPeriodCycleId,
} from '@/lib/equipmentDeductions/financialApplyProduction';
import { authorizeProductionFinancialApply } from '@/lib/equipmentDeductions/financialApplyAuthorization';
import { createSheetsObligationLedgerStore } from '@/lib/equipmentDeductions/requestPersistence';
import { createSheetsEvidenceApplyStore } from '@/lib/equipmentDeductions/evidenceApplySheets';
import { checkManagerCompareDualGate } from '@/lib/equipmentDeductions/managerCompare';
import type { ManagerCompareCycleScope } from '@/lib/equipmentDeductions/managerCompare';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';



export async function POST(request: NextRequest) {
  try {
    const token = extractBearerToken(request);
    if (!token) {
      return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
    }
    const decoded = verifyToken(token);
    if (!decoded || decoded.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'المديرون فقط' }, { status: 401 });
    }

    const dr = await assertAdminApiAccess(decoded, 'deductions_reconcile');
    if (dr) return dr;
    if (!adminHasPermission(decoded, 'deductions_verify')) {
      return NextResponse.json(
        {
          success: false,
          error:
            'لا تملك صلاحية تطبيق الاستقطاع المالي. أضف: deductions_verify أو استقطاعات_ادمن',
        },
        { status: 403 }
      );
    }

    // Hard gate: default OFF ⇒ zero financial mutations (no Sheets/wallet/ledger touched).
    if (!isSrs014FinancialApplyEnabled()) {
      return NextResponse.json(
        { ...SRS014_FLAG_OFF_BODY, phase: '4D.5', path: 'deductions-financial-apply' },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      evidenceIdentityKey?: string;
      reconcileBatchId?: string;
      deductionId?: string;
      period?: string;
      cycleId?: string;
      /** Non-authoritative — ignored for authorization (4D.5.2). */
      managerConfirmed?: boolean;
    } | null;

    if (!body?.evidenceIdentityKey || !body?.deductionId || !body?.reconcileBatchId) {
      return NextResponse.json(
        { success: false, error: 'evidenceIdentityKey, deductionId, reconcileBatchId required' },
        { status: 400 }
      );
    }

    const meta = validateProductionFinancialApplyPeriodCycleId(
      String(body.period ?? ''),
      String(body.cycleId ?? '')
    );
    if (!meta.ok) {
      return NextResponse.json(
        { success: false, error: meta.reason, reason: meta.reason },
        { status: 400 }
      );
    }

    const dualGate = checkManagerCompareDualGate(decoded);
    const evidenceStore = await createSheetsEvidenceApplyStore();

    // Route-level check (UX). Production entry re-validates independently (4D.5.4).
    const auth = await authorizeProductionFinancialApply({
      evidenceStore,
      evidenceIdentityKey: body.evidenceIdentityKey,
      deductionId: body.deductionId,
      dualGateSatisfied: dualGate.ok,
      requestManagerConfirmed: body.managerConfirmed,
    });

    if (!auth.ok) {
      return NextResponse.json(
        {
          success: false,
          outcome: 'rejected',
          reason: auth.reason,
          evidenceIdentityKey: auth.evidenceIdentityKey,
          deductionId: auth.deductionId,
          fileValidationStatus: auth.fileValidationStatus,
          managerConfirmed: auth.managerConfirmed ?? false,
        },
        { status: 403 }
      );
    }

    const obligationStore = await createSheetsObligationLedgerStore({
      ensureSheetExists,
      ensureHeaderRow,
      getSheetDataOrThrow,
      appendToSheet,
      updateSheetRow,
    });
    const ports = await createLiveFinancialApplyPorts({ evidenceStore, obligationStore });

    // Production entry enforces auth + period/cycle again; body gates are non-authoritative.
    const result = await runProductionFinancialApplyLine({
      evidenceIdentityKey: auth.evidenceIdentityKey,
      reconcileBatchId: body.reconcileBatchId,
      deductionId: auth.deductionId,
      dualGateSatisfied: dualGate.ok,
      actor: {
        code: String((decoded as { code?: string }).code || 'admin'),
        name: String((decoded as { name?: string }).name || 'admin'),
      },
      period: meta.period,
      cycleId: meta.cycleId,
      ports,
    });

    return NextResponse.json({
      success: result.outcome === 'financially_applied' || result.outcome === 'idempotent_already_applied',
      result: {
        outcome: result.outcome,
        reason: result.reason,
        observability: financialApplyObservability(result),
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[deductions-financial-apply]', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
