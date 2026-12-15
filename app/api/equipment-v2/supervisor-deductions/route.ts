/**
 * Equipment V2 — supervisor deductions + declaration API (Phase 3, flow 3).
 *
 * CONFIRMED by Mohamed 2026-11-30: the supervisor enters his own
 * deductions from his own account, for HIS riders only. No admin-collect
 * mode exists.
 *
 * POST: { riderCode, cycleId, deductions: [{ label, amountEgp, note? }],
 *         declaration?: { declaredDebtEgp, declaredCashPaidEgp,
 *           declaredAlreadyDeductedEgp, declaredRemainingEgp, isFinal } }
 * - The rider must be on the supervisor's roster (المناديب, supervisor
 *   code from the JWT). If the roster cannot be read, the route fails
 *   closed (503) — an unscoped write is never allowed.
 * - The cycle must exist in دورات_القبض.
 * - The declaration is COMPARED to the V2 ledger and the review is
 *   returned (matched / mismatch_pending_review). It NEVER changes the
 *   ledger: a mismatch is parked for financial review.
 *
 * GET: the supervisor's own deductions + his riders' effective declarations
 * + review items for a cycle (?cycleId=). Scoped the same way.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { extractBearerToken } from '@/lib/requestAuth';
import { verifyToken } from '@/lib/auth';
import { EquipmentV2Error } from '@/lib/equipmentV2/pricing';
import {
  buildSupervisorDeclaration,
  buildSupervisorDeductionRecord,
  reviewDeductionsForCycle,
} from '@/lib/equipmentV2/supervisorDeductions';
import {
  getV2Store,
  parsePayoutCycleRows,
  parseRosterRows,
  readPayoutCycleRows,
  readRosterRows,
  ridersForSupervisor,
} from '@/lib/equipmentV2/sheetsStoreV2';
import { appendAuditEntry } from '@/lib/equipmentV2/auditLog';
import { reviewDeclaration } from '@/lib/equipmentV2/declarations';

export const dynamic = 'force-dynamic';

type Decoded = { role?: string; code?: string; name?: string } | null;

function requireSupervisor(decoded: Decoded): { code: string; name: string } | NextResponse {
  if (!decoded || decoded.role !== 'supervisor' || !decoded.code) {
    return NextResponse.json({ success: false, error: 'المشرفون فقط' }, { status: 401 });
  }
  return { code: decoded.code, name: decoded.name ?? decoded.code };
}

async function assertRiderOnRoster(supervisorCode: string, riderCode: string): Promise<string | null> {
  // Returns an error message when the rider is NOT the supervisor's, or null when OK.
  // Throws when the roster cannot be read (fail closed).
  const rows = await readRosterRows();
  const roster = parseRosterRows(rows);
  const mine = ridersForSupervisor(roster, supervisorCode);
  if (!mine.some((r) => r.code === riderCode)) {
    return 'الطيار مش من طياريك';
  }
  return null;
}

export async function POST(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }
  const decoded = verifyToken(token) as Decoded;
  const supervisor = requireSupervisor(decoded);
  if (supervisor instanceof NextResponse) return supervisor;

  try {
    const body = await request.json().catch(() => ({}));
    const riderCode = String(body?.riderCode ?? '').trim();
    const cycleId = String(body?.cycleId ?? '').trim();
    if (!riderCode || !cycleId) {
      return NextResponse.json({ success: false, error: 'كود الطيار ودورة القبض مطلوبان' }, { status: 400 });
    }
    const rosterError = await assertRiderOnRoster(supervisor.code, riderCode);
    if (rosterError) {
      return NextResponse.json({ success: false, error: rosterError }, { status: 403 });
    }
    const cycleRows = await readPayoutCycleRows();
    const cycles = parsePayoutCycleRows(cycleRows);
    if (!cycles.some((c) => c.cycleId === cycleId)) {
      return NextResponse.json({ success: false, error: 'دورة القبض غير موجودة' }, { status: 404 });
    }

    const store = getV2Store();
    const nowIso = new Date().toISOString();
    const deductions: Array<{ label?: unknown; amountEgp?: unknown; note?: unknown }> = Array.isArray(body?.deductions) ? body.deductions : [];
    if (!deductions.length && !body?.declaration) {
      return NextResponse.json({ success: false, error: 'أدخل خصماً واحداً على الأقل أو إقراراً' }, { status: 400 });
    }
    // Validate the entire batch before writing its first row.
    const saved = deductions.map((raw: { label?: unknown; amountEgp?: unknown; note?: unknown }) =>
      buildSupervisorDeductionRecord(
        {
          riderCode,
          supervisorCode: supervisor.code,
          cycleId,
          label: String(raw?.label ?? ''),
          amountEgp: Number(raw?.amountEgp),
          note: String(raw?.note ?? ''),
        },
        supervisor.code,
        `v2-ded-${randomUUID()}`,
        nowIso,
      )
    );
    const equipment = saved.filter((record) => record.label === 'معدات');
    if (equipment.length > 1) {
      return NextResponse.json({ success: false, error: 'أدخل قسط معدات واحدًا فقط للطيار في الدورة' }, { status: 400 });
    }
    if (equipment.length) {
      const existing = await store.listSupervisorDeductions(cycleId);
      if (existing.some((record) => record.riderCode === riderCode && record.label === 'معدات')) {
        return NextResponse.json({ success: false, error: 'يوجد قسط معدات مسجل لهذا الطيار في الدورة؛ راجعه قبل الإضافة' }, { status: 409 });
      }
    }
    let declaration: ReturnType<typeof buildSupervisorDeclaration>['declaration'] | null = null;
    let review: ReturnType<typeof reviewDeclaration> | null = null;
    if (body?.declaration) {
      const d = body.declaration;
      const registry = await store.listDeclarations();
      const built = buildSupervisorDeclaration(
        {
          riderCode,
          supervisorCode: supervisor.code,
          cycleId,
          declaredDebtEgp: Number(d?.declaredDebtEgp),
          declaredCashPaidEgp: Number(d?.declaredCashPaidEgp),
          declaredAlreadyDeductedEgp: Number(d?.declaredAlreadyDeductedEgp),
          declaredRemainingEgp: Number(d?.declaredRemainingEgp),
          isFinal: d?.isFinal === true,
        },
        registry,
        supervisor.code,
        `v2-dec-${randomUUID()}`,
        nowIso,
      );
      declaration = built.declaration;
      const liability = (await store.listLiabilities()).find((l) => l.riderCode === riderCode);
      if (liability) {
        review = reviewDeclaration(declaration, liability);
      }
    }
    for (const record of saved) {
      await store.appendSupervisorDeduction(record);
    }
    if (declaration) await store.appendDeclaration(declaration);

    const audit: Parameters<typeof appendAuditEntry>[1][] = [];
    const liabilities = await store.listLiabilities();
    const liabilityId = liabilities.find((l) => l.riderCode === riderCode)?.liabilityId ?? '';
    for (const rec of saved) {
      audit.push({
        timestampIso: nowIso,
        actorUserId: supervisor.code,
        actorRole: 'supervisor',
        action: 'supervisor_deduction_recorded',
        liabilityId,
        riderCode,
        amountPiasters: rec.amountEgp * 100,
        balanceBeforePiasters: 0,
        balanceAfterPiasters: 0,
        reason: `supervisor deduction ${rec.label} ${rec.amountEgp} EGP for cycle ${cycleId}`,
      });
    }
    if (declaration) {
      audit.push({
        timestampIso: nowIso,
        actorUserId: supervisor.code,
        actorRole: 'supervisor',
        action: 'declaration_submitted',
        liabilityId,
        riderCode,
        amountPiasters: null,
        balanceBeforePiasters: 0,
        balanceAfterPiasters: 0,
        reason: `supervisor declaration ${declaration.declarationId} (${declaration.isFinal ? 'final' : 'draft'}) for cycle ${cycleId}`,
      });
    }
    if (audit.length) {
      let log = appendAuditEntry([], audit[0]);
      for (const entry of audit.slice(1)) log = appendAuditEntry(log, entry);
      await store.appendAuditEntries(log);
    }

    return NextResponse.json({
      success: true,
      deductions: saved,
      declaration,
      review: review
        ? {
            status: review.status,
            requiresFinancialApproval: review.requiresFinancialApproval,
            hasMismatch: review.diff.hasMismatch,
            fields: review.diff.fields,
          }
        : null,
      message: review?.requiresFinancialApproval
        ? 'تم الحفظ — الإقرار مخالف للدفتر وتم تحويله للمراجعة المالية (لم يتغير أي رصيد)'
        : 'تم الحفظ',
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[equipment-v2/supervisor-deductions POST]', msg);
    if (error instanceof EquipmentV2Error) {
      const status = msg.includes('not configured') ? 503 : 400;
      return NextResponse.json({ success: false, error: msg }, { status });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const token = extractBearerToken(request);
  if (!token) {
    return NextResponse.json({ success: false, error: 'غير مصرح' }, { status: 401 });
  }
  const decoded = verifyToken(token) as Decoded;
  const supervisor = requireSupervisor(decoded);
  if (supervisor instanceof NextResponse) return supervisor;

  try {
    const cycleId = new URL(request.url).searchParams.get('cycleId')?.trim() ?? '';
    const rows = await readRosterRows();
    const roster = parseRosterRows(rows);
    const myRiders = ridersForSupervisor(roster, supervisor.code);
    const myCodes = new Set(myRiders.map((r) => r.code));

    const store = getV2Store();
    const allDeductions = await store.listSupervisorDeductions(cycleId || undefined);
    const deductions = allDeductions.filter((d) => myCodes.has(d.riderCode));
    const declarations = (await store.listDeclarations()).filter((d) => myCodes.has(d.riderCode));
    const liabilities = (await store.listLiabilities()).filter((l) => myCodes.has(l.riderCode));
    const reviews = cycleId
      ? reviewDeductionsForCycle({ declarations, liabilities, cycleId })
      : [];
    const cycles = parsePayoutCycleRows(await readPayoutCycleRows());
    return NextResponse.json({
      success: true,
      riders: myRiders,
      deductions,
      declarations,
      reviews,
      cycles: cycles.map((c) => ({
        cycleId: c.cycleId,
        cycleNumber: c.cycleNumber,
        startDate: c.startDate,
        endDate: c.endDate,
        status: c.status,
      })),
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'حدث خطأ';
    console.error('[equipment-v2/supervisor-deductions GET]', msg);
    if (error instanceof EquipmentV2Error) {
      return NextResponse.json({ success: false, error: msg }, { status: 503 });
    }
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
