/**
 * Equipment V2 — liability screen view (Phase 3, flow 2).
 *
 * Permanent debt history: searching a rider code shows what he owes and
 * exactly what it is for — even years later, INCLUDING terminated riders.
 * The view merges two sources, both read-only here:
 *  - V2 liabilities (عهدة_معدات_V2): exact cash paid, Talabat-deducted,
 *    remaining, settlement status, price snapshot.
 *  - LEGACY liabilities (old عهدة_المعدات tab, read-only): original,
 *    Talabat-deducted, settlement, outstanding, status. The legacy tab has
 *    no explicit cash-paid column, so cashPaidEgp is null there with a
 *    note — never invented.
 *
 * Money units: V2 stores PIASTERS (1 EGP = 100), the legacy tab stores
 * MILLIEMES (1 EGP = 1000). The view is always in whole EGP (legacy
 * milliemes are exact multiples of 1000 in practice; values are rounded
 * to 2 decimals for display, never silently re-priced).
 */

import type { AuditEntry } from './auditLog';
import type { StoredLiability } from './sheetsStoreV2';

export type LiabilityViewEntry = {
  source: 'v2' | 'legacy';
  liabilityId: string;
  riderCode: string;
  riderName: string;
  bagType: string;
  deliveryKind: string | null;
  /** Whole EGP (2-decimal display value). */
  originalEgp: number;
  /** Null for legacy rows: the old tab does not track cash paid. */
  cashPaidEgp: number | null;
  talabatDeductedEgp: number;
  settlementEgp: number;
  remainingEgp: number;
  status: string;
  issueDate: string | null;
  activationDate: string | null;
  note: string | null;
};

export type LiabilityViewTotals = {
  originalEgp: number;
  cashPaidEgp: number;
  talabatDeductedEgp: number;
  settlementEgp: number;
  remainingEgp: number;
  entryCount: number;
};

export type LiabilityView = {
  riderCode: string;
  riderName: string | null;
  entries: LiabilityViewEntry[];
  totals: LiabilityViewTotals;
  auditEntries: AuditEntry[];
  /** False when the V2 store is not configured — view is legacy-only then. */
  v2Configured: boolean;
  legacyRowsFound: number;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function storedLiabilityToEntry(l: StoredLiability): LiabilityViewEntry {
  return {
    source: 'v2',
    liabilityId: l.liabilityId,
    riderCode: l.riderCode,
    riderName: l.riderName,
    bagType: l.bagType,
    deliveryKind: l.deliveryKind,
    originalEgp: round2(l.originalDebtPiasters / 100),
    cashPaidEgp: round2(l.cashPaidPiasters / 100),
    talabatDeductedEgp: round2(l.talabatDeductedPiasters / 100),
    settlementEgp: 0,
    remainingEgp: round2(l.remainingPiasters / 100),
    status: l.status === 'settled' ? 'مسوّاة' : 'مفتوحة',
    issueDate: l.createdAtIso ? l.createdAtIso.slice(0, 10) : null,
    activationDate: l.activationDateIso || null,
    note: null,
  };
}

/**
 * Parse one legacy عهدة_المعدات row (0-based columns, from the live tab):
 *  1 riderCode, 2 riderName, 8 bagType, 14 originalLiabilityMilli,
 *  15 outstandingMilli, 16 amountDeductedMilli, 18 status,
 *  26 settlementPaidMilli, 6 issueDate, 7 activationDate.
 * Returns null for empty/unparseable rows.
 */
export function legacyRowToEntry(row: unknown[]): LiabilityViewEntry | null {
  const cell = (i: number): string => String(row[i] ?? '').trim();
  const riderCode = cell(1);
  if (!riderCode) return null;
  const milli = (i: number): number => {
    const n = Number(String(row[i] ?? '').replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  };
  return {
    source: 'legacy',
    liabilityId: cell(0) || `legacy:${riderCode}`,
    riderCode,
    riderName: cell(2),
    bagType: cell(8),
    deliveryKind: null,
    originalEgp: round2(milli(14) / 1000),
    cashPaidEgp: null,
    talabatDeductedEgp: round2(milli(16) / 1000),
    settlementEgp: round2(milli(26) / 1000),
    remainingEgp: round2(milli(15) / 1000),
    status: cell(18),
    issueDate: cell(6) || null,
    activationDate: cell(7) || null,
    note: 'سجل قديم — المدفوع نقداً غير مسجّل في تبويب العهدة القديم',
  };
}

/**
 * Build the liability view for one rider code. Pure: callers load the rows.
 * Terminated riders are included — the legacy tab is searched as-is and
 * nothing is filtered by rider status.
 */
export function buildLiabilityView(input: {
  riderCode: string;
  v2Liabilities: StoredLiability[];
  legacyRows: unknown[][];
  auditLog: readonly AuditEntry[];
  v2Configured: boolean;
}): LiabilityView {
  const riderCode = String(input.riderCode ?? '').trim();
  const entries: LiabilityViewEntry[] = [];
  for (const l of input.v2Liabilities) {
    if (l.riderCode === riderCode) entries.push(storedLiabilityToEntry(l));
  }
  let legacyRowsFound = 0;
  for (let i = 1; i < input.legacyRows.length; i++) {
    const row = input.legacyRows[i] || [];
    if (String(row[1] ?? '').trim() !== riderCode) continue;
    const entry = legacyRowToEntry(row);
    if (!entry) continue;
    legacyRowsFound += 1;
    entries.push(entry);
  }
  const totals: LiabilityViewTotals = {
    originalEgp: 0,
    cashPaidEgp: 0,
    talabatDeductedEgp: 0,
    settlementEgp: 0,
    remainingEgp: 0,
    entryCount: entries.length,
  };
  for (const e of entries) {
    totals.originalEgp += e.originalEgp;
    totals.cashPaidEgp += e.cashPaidEgp ?? 0;
    totals.talabatDeductedEgp += e.talabatDeductedEgp;
    totals.settlementEgp += e.settlementEgp;
    totals.remainingEgp += e.remainingEgp;
  }
  totals.originalEgp = round2(totals.originalEgp);
  totals.cashPaidEgp = round2(totals.cashPaidEgp);
  totals.talabatDeductedEgp = round2(totals.talabatDeductedEgp);
  totals.settlementEgp = round2(totals.settlementEgp);
  totals.remainingEgp = round2(totals.remainingEgp);
  const riderName =
    entries.find((e) => e.riderName)?.riderName ?? null;
  const auditEntries = input.auditLog
    .filter((e) => e.riderCode === riderCode)
    .slice()
    .sort((a, b) => (a.timestampIso < b.timestampIso ? -1 : a.timestampIso > b.timestampIso ? 1 : 0));
  return {
    riderCode,
    riderName,
    entries,
    totals,
    auditEntries,
    v2Configured: input.v2Configured,
    legacyRowsFound,
  };
}
