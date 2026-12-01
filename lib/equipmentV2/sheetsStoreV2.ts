/**
 * Equipment V2 — Sheets storage (Phase 3).
 *
 * TWO WRITES RULES (hard):
 * 1. V2 writes go ONLY to the spreadsheet in EQUIPMENT_V2_SPREADSHEET_ID.
 *    There is NO default to the production sheet. When the env var is
 *    unset, getV2Store() throws and nothing is written anywhere.
 * 2. The OLD system tabs (عهدة_المعدات, إقرارات_سداد_معدات_مشرف,
 *    الاستقطاعات, الاستقطاعات_الفعلية) are READ-ONLY here — the liability
 *    screen reads them for permanent history, but V2 never writes a cell
 *    into them. The old engine's own writers are not called from V2.
 *
 * V2 tabs (new, created in the V2 spreadsheet — by Mohamed/ops, not code):
 *   تسليمات_معدات_V2  — delivery records (flow 1)
 *   عهدة_معدات_V2     — liabilities opened on Mohamed's approval
 *   إقرارات_معدات_V2  — supervisor declarations (append-only)
 *   خصومات_مشرف_V2    — supervisor other-deductions (append-only)
 *   سجل_تدقيق_معدات_V2 — audit log (append-only)
 *
 * The store is an interface: routes use getV2Store() (Sheets), tests use
 * InMemoryEquipmentV2Store. Row formats are explicit column lists so a
 * Sheet can be read back by hand and the format never drifts silently.
 *
 * NOTE on imports: the Google clients are lazy-imported inside the methods
 * that need them, so this module stays importable in the dependency-free
 * unit-test environment (no node_modules in this sandbox).
 */

import { EquipmentV2Error, type AdminPricingSnapshot, DEFAULT_PRICING_SNAPSHOT } from './pricing';
import { riderCodesMatch } from '@/lib/riderCodeUtils';
import type { EquipmentLiability } from './liability';
import type { SupervisorDeclaration } from './declarations';
import type { AuditEntry } from './auditLog';
import type { DeliveryRecord } from './deliveryRecording';
import {
  V2_DELIVERY_HEADERS,
  deliveryRecordToRow,
  deliveryRecordFromRow,
} from './deliveryRecording';
import type { SupervisorDeductionRecord } from './supervisorDeductions';
import {
  V2_SUPERVISOR_DEDUCTION_HEADERS,
  supervisorDeductionToRow,
  supervisorDeductionFromRow,
} from './supervisorDeductions';
import { getV2SpreadsheetId } from './config';

export const V2_TAB_DELIVERIES = 'تسليمات_معدات_V2';
export const V2_TAB_LIABILITIES = 'عهدة_معدات_V2';
export const V2_TAB_DECLARATIONS = 'إقرارات_معدات_V2';
export const V2_TAB_SUPERVISOR_DEDUCTIONS = 'خصومات_مشرف_V2';
export const V2_TAB_AUDIT = 'سجل_تدقيق_معدات_V2';

/** A V2 liability as stored: the engine record + its delivery + activation date. */
export type StoredLiability = EquipmentLiability & {
  deliveryId: string;
  activationDateIso: string;
};

export const V2_LIABILITY_HEADERS = [
  'liabilityId',
  'riderCode',
  'riderName',
  'bagType',
  'deliveryKind',
  'originalDebtPiasters',
  'cashPaidPiasters',
  'talabatDeductedPiasters',
  'remainingPiasters',
  'status',
  'approvedByUserId',
  'priceSnapshotJson',
  'createdAtIso',
  'updatedAtIso',
  'deliveryId',
  'activationDateIso',
] as const;

export const V2_DECLARATION_HEADERS = [
  'declarationId',
  'riderCode',
  'supervisorId',
  'cycleId',
  'declaredDebtPiasters',
  'declaredCashPaidPiasters',
  'declaredAlreadyDeductedPiasters',
  'declaredRemainingPiasters',
  'submittedAtIso',
  'submittedByUserId',
  'isFinal',
  'supersedesId',
] as const;

export const V2_AUDIT_HEADERS = [
  'entryId',
  'timestampIso',
  'actorUserId',
  'actorRole',
  'action',
  'liabilityId',
  'riderCode',
  'amountPiasters',
  'balanceBeforePiasters',
  'balanceAfterPiasters',
  'reason',
  'idempotencyKey',
] as const;

export function storedLiabilityToRow(l: StoredLiability): unknown[] {
  return [
    l.liabilityId,
    l.riderCode,
    l.riderName,
    l.bagType,
    l.deliveryKind,
    l.originalDebtPiasters,
    l.cashPaidPiasters,
    l.talabatDeductedPiasters,
    l.remainingPiasters,
    l.status,
    l.approvedByUserId,
    JSON.stringify(l.priceSnapshot),
    l.createdAtIso,
    l.updatedAtIso,
    l.deliveryId,
    l.activationDateIso,
  ];
}

export function storedLiabilityFromRow(row: unknown[]): StoredLiability | null {
  const cell = (i: number): string => String(row[i] ?? '').trim();
  if (!cell(0) || !cell(1)) return null;
  let snapshot: AdminPricingSnapshot = DEFAULT_PRICING_SNAPSHOT;
  try {
    const parsed = JSON.parse(cell(11) || 'null') as AdminPricingSnapshot | null;
    if (parsed && typeof parsed.bagPiasters === 'number') snapshot = parsed;
  } catch {
    // Corrupt snapshot cell: keep the defaults and let the caller see the
    // liability with its recorded amounts (never recompute from prices).
  }
  return {
    liabilityId: cell(0),
    riderCode: cell(1),
    riderName: cell(2),
    bagType: cell(3) === 'bicycle' ? 'bicycle' : 'motorcycle',
    deliveryKind: cell(4) === 'replacement' ? 'replacement' : 'new',
    originalDebtPiasters: Number(cell(5)) || 0,
    cashPaidPiasters: Number(cell(6)) || 0,
    talabatDeductedPiasters: Number(cell(7)) || 0,
    remainingPiasters: Number(cell(8)) || 0,
    status: cell(9) === 'settled' ? 'settled' : 'open',
    approvedByUserId: cell(10),
    priceSnapshot: snapshot,
    createdAtIso: cell(12),
    updatedAtIso: cell(13),
    deliveryId: cell(14),
    activationDateIso: cell(15),
  };
}

export function declarationToRow(d: SupervisorDeclaration): unknown[] {
  return [
    d.declarationId,
    d.riderCode,
    d.supervisorId,
    d.cycleId,
    d.declaredDebtPiasters,
    d.declaredCashPaidPiasters,
    d.declaredAlreadyDeductedPiasters,
    d.declaredRemainingPiasters,
    d.submittedAtIso,
    d.submittedByUserId,
    d.isFinal ? '1' : '0',
    d.supersedesId ?? '',
  ];
}

export function declarationFromRow(row: unknown[]): SupervisorDeclaration | null {
  const cell = (i: number): string => String(row[i] ?? '').trim();
  if (!cell(0) || !cell(1)) return null;
  return {
    declarationId: cell(0),
    riderCode: cell(1),
    supervisorId: cell(2),
    cycleId: cell(3),
    declaredDebtPiasters: Number(cell(4)) || 0,
    declaredCashPaidPiasters: Number(cell(5)) || 0,
    declaredAlreadyDeductedPiasters: Number(cell(6)) || 0,
    declaredRemainingPiasters: Number(cell(7)) || 0,
    submittedAtIso: cell(8),
    submittedByUserId: cell(9),
    isFinal: cell(10) === '1',
    supersedesId: cell(11) || null,
  };
}

export function auditEntryToRow(e: AuditEntry): unknown[] {
  return [
    e.entryId,
    e.timestampIso,
    e.actorUserId,
    e.actorRole,
    e.action,
    e.liabilityId,
    e.riderCode,
    e.amountPiasters ?? '',
    e.balanceBeforePiasters,
    e.balanceAfterPiasters,
    e.reason,
    e.idempotencyKey ?? '',
  ];
}

export function auditEntryFromRow(row: unknown[]): AuditEntry | null {
  const cell = (i: number): string => String(row[i] ?? '').trim();
  if (!cell(0)) return null;
  const entry: AuditEntry = {
    entryId: cell(0),
    timestampIso: cell(1),
    actorUserId: cell(2),
    actorRole: cell(3),
    action: cell(4) as AuditEntry['action'],
    liabilityId: cell(5),
    riderCode: cell(6),
    amountPiasters: cell(7) === '' ? null : Number(cell(7)),
    balanceBeforePiasters: Number(cell(8)) || 0,
    balanceAfterPiasters: Number(cell(9)) || 0,
    reason: cell(10),
  };
  if (cell(11)) entry.idempotencyKey = cell(11);
  return entry;
}

export interface EquipmentV2Store {
  listDeliveries(): Promise<DeliveryRecord[]>;
  appendDelivery(record: DeliveryRecord): Promise<void>;
  updateDelivery(record: DeliveryRecord): Promise<void>;
  listLiabilities(): Promise<StoredLiability[]>;
  appendLiability(liability: StoredLiability): Promise<void>;
  updateLiability(liability: StoredLiability): Promise<void>;
  listDeclarations(): Promise<SupervisorDeclaration[]>;
  appendDeclaration(declaration: SupervisorDeclaration): Promise<void>;
  listSupervisorDeductions(cycleId?: string): Promise<SupervisorDeductionRecord[]>;
  appendSupervisorDeduction(record: SupervisorDeductionRecord): Promise<void>;
  listAuditEntries(): Promise<AuditEntry[]>;
  appendAuditEntries(entries: readonly AuditEntry[]): Promise<void>;
}

/** In-memory store for tests and local dry-runs (no Sheets, no network). */
export class InMemoryEquipmentV2Store implements EquipmentV2Store {
  deliveries: DeliveryRecord[] = [];
  liabilities: StoredLiability[] = [];
  declarations: SupervisorDeclaration[] = [];
  supervisorDeductions: SupervisorDeductionRecord[] = [];
  auditEntries: AuditEntry[] = [];

  async listDeliveries(): Promise<DeliveryRecord[]> {
    return [...this.deliveries];
  }
  async appendDelivery(record: DeliveryRecord): Promise<void> {
    if (this.deliveries.some((d) => d.deliveryId === record.deliveryId)) {
      throw new EquipmentV2Error(`delivery ${record.deliveryId} already exists`);
    }
    this.deliveries.push(record);
  }
  async updateDelivery(record: DeliveryRecord): Promise<void> {
    const idx = this.deliveries.findIndex((d) => d.deliveryId === record.deliveryId);
    if (idx < 0) throw new EquipmentV2Error(`delivery ${record.deliveryId} not found`);
    this.deliveries[idx] = record;
  }
  async listLiabilities(): Promise<StoredLiability[]> {
    return [...this.liabilities];
  }
  async appendLiability(liability: StoredLiability): Promise<void> {
    if (this.liabilities.some((l) => l.liabilityId === liability.liabilityId)) {
      throw new EquipmentV2Error(`liability ${liability.liabilityId} already exists`);
    }
    this.liabilities.push(liability);
  }
  async updateLiability(liability: StoredLiability): Promise<void> {
    const idx = this.liabilities.findIndex((l) => l.liabilityId === liability.liabilityId);
    if (idx < 0) throw new EquipmentV2Error(`liability ${liability.liabilityId} not found`);
    this.liabilities[idx] = liability;
  }
  async listDeclarations(): Promise<SupervisorDeclaration[]> {
    return [...this.declarations];
  }
  async appendDeclaration(declaration: SupervisorDeclaration): Promise<void> {
    if (this.declarations.some((d) => d.declarationId === declaration.declarationId)) {
      throw new EquipmentV2Error(`declaration ${declaration.declarationId} already exists`);
    }
    this.declarations.push(declaration);
  }
  async listSupervisorDeductions(cycleId?: string): Promise<SupervisorDeductionRecord[]> {
    return this.supervisorDeductions.filter((d) => !cycleId || d.cycleId === cycleId);
  }
  async appendSupervisorDeduction(record: SupervisorDeductionRecord): Promise<void> {
    if (this.supervisorDeductions.some((d) => d.deductionId === record.deductionId)) {
      throw new EquipmentV2Error(`supervisor deduction ${record.deductionId} already exists`);
    }
    this.supervisorDeductions.push(record);
  }
  async listAuditEntries(): Promise<AuditEntry[]> {
    return [...this.auditEntries];
  }
  async appendAuditEntries(entries: readonly AuditEntry[]): Promise<void> {
    this.auditEntries.push(...entries);
  }
}

type SheetsTabSpec<T> = {
  tab: string;
  headers: readonly string[];
  toRow: (v: T) => unknown[];
  fromRow: (row: unknown[]) => T | null;
  idOf: (v: T) => string;
  idColumnIndex: number;
};

const DELIVERIES_SPEC: SheetsTabSpec<DeliveryRecord> = {
  tab: V2_TAB_DELIVERIES,
  headers: V2_DELIVERY_HEADERS,
  toRow: deliveryRecordToRow,
  fromRow: deliveryRecordFromRow,
  idOf: (d) => d.deliveryId,
  idColumnIndex: 0,
};

const LIABILITIES_SPEC: SheetsTabSpec<StoredLiability> = {
  tab: V2_TAB_LIABILITIES,
  headers: V2_LIABILITY_HEADERS,
  toRow: storedLiabilityToRow,
  fromRow: storedLiabilityFromRow,
  idOf: (l) => l.liabilityId,
  idColumnIndex: 0,
};

const DECLARATIONS_SPEC: SheetsTabSpec<SupervisorDeclaration> = {
  tab: V2_TAB_DECLARATIONS,
  headers: V2_DECLARATION_HEADERS,
  toRow: declarationToRow,
  fromRow: declarationFromRow,
  idOf: (d) => d.declarationId,
  idColumnIndex: 0,
};

const DEDUCTIONS_SPEC: SheetsTabSpec<SupervisorDeductionRecord> = {
  tab: V2_TAB_SUPERVISOR_DEDUCTIONS,
  headers: V2_SUPERVISOR_DEDUCTION_HEADERS,
  toRow: supervisorDeductionToRow,
  fromRow: supervisorDeductionFromRow,
  idOf: (d) => d.deductionId,
  idColumnIndex: 0,
};

const AUDIT_SPEC: SheetsTabSpec<AuditEntry> = {
  tab: V2_TAB_AUDIT,
  headers: V2_AUDIT_HEADERS,
  toRow: auditEntryToRow,
  fromRow: auditEntryFromRow,
  idOf: (e) => e.entryId,
  idColumnIndex: 0,
};

/** Sheets-backed store. Writes ONLY to the configured V2 spreadsheet. */
export class SheetsEquipmentV2Store implements EquipmentV2Store {
  constructor(private readonly spreadsheetId: string) {
    if (!spreadsheetId) {
      throw new EquipmentV2Error('V2 spreadsheet id is required');
    }
  }

  private async readTab<T>(spec: SheetsTabSpec<T>): Promise<T[]> {
    const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
    const sheets = await getSheetsClientFor('main');
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range: `${spec.tab}!A:ZZ`,
    });
    const rows = (res.data.values ?? []) as unknown[][];
    if (!rows.length) return [];
    const out: T[] = [];
    for (let i = 1; i < rows.length; i++) {
      const parsed = spec.fromRow(rows[i] || []);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  private async appendRows<T>(spec: SheetsTabSpec<T>, values: unknown[][]): Promise<void> {
    const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
    const sheets = await getSheetsClientFor('main');
    await sheets.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: `${spec.tab}!A:ZZ`,
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values },
    });
  }

  private async updateRow<T>(spec: SheetsTabSpec<T>, value: T): Promise<void> {
    const { getSheetsClientFor } = await import('@/lib/googleSheetsAuth');
    const sheets = await getSheetsClientFor('main');
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range: `${spec.tab}!A:ZZ`,
    });
    const rows = (res.data.values ?? []) as unknown[][];
    const id = spec.idOf(value);
    let sheetRow = -1;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i]?.[spec.idColumnIndex] ?? '').trim() === id) {
        sheetRow = i + 1;
        break;
      }
    }
    if (sheetRow < 0) {
      throw new EquipmentV2Error(`${spec.tab}: record ${id} not found for update`);
    }
    await sheets.spreadsheets.values.update({
      spreadsheetId: this.spreadsheetId,
      range: `${spec.tab}!A${sheetRow}:ZZ${sheetRow}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [spec.toRow(value)] },
    });
  }

  async listDeliveries(): Promise<DeliveryRecord[]> {
    return this.readTab(DELIVERIES_SPEC);
  }
  async appendDelivery(record: DeliveryRecord): Promise<void> {
    await this.appendRows(DELIVERIES_SPEC, [deliveryRecordToRow(record)]);
  }
  async updateDelivery(record: DeliveryRecord): Promise<void> {
    await this.updateRow(DELIVERIES_SPEC, record);
  }
  async listLiabilities(): Promise<StoredLiability[]> {
    return this.readTab(LIABILITIES_SPEC);
  }
  async appendLiability(liability: StoredLiability): Promise<void> {
    await this.appendRows(LIABILITIES_SPEC, [storedLiabilityToRow(liability)]);
  }
  async updateLiability(liability: StoredLiability): Promise<void> {
    await this.updateRow(LIABILITIES_SPEC, liability);
  }
  async listDeclarations(): Promise<SupervisorDeclaration[]> {
    return this.readTab(DECLARATIONS_SPEC);
  }
  async appendDeclaration(declaration: SupervisorDeclaration): Promise<void> {
    await this.appendRows(DECLARATIONS_SPEC, [declarationToRow(declaration)]);
  }
  async listSupervisorDeductions(cycleId?: string): Promise<SupervisorDeductionRecord[]> {
    const all = await this.readTab(DEDUCTIONS_SPEC);
    return cycleId ? all.filter((d) => d.cycleId === cycleId) : all;
  }
  async appendSupervisorDeduction(record: SupervisorDeductionRecord): Promise<void> {
    await this.appendRows(DEDUCTIONS_SPEC, [supervisorDeductionToRow(record)]);
  }
  async listAuditEntries(): Promise<AuditEntry[]> {
    return this.readTab(AUDIT_SPEC);
  }
  async appendAuditEntries(entries: readonly AuditEntry[]): Promise<void> {
    if (!entries.length) return;
    await this.appendRows(AUDIT_SPEC, entries.map(auditEntryToRow));
  }
}

/** The production store. Throws when EQUIPMENT_V2_SPREADSHEET_ID is unset. */
export function getV2Store(): EquipmentV2Store {
  return new SheetsEquipmentV2Store(getV2SpreadsheetId());
}

/* ------------------------------------------------------------------ */
/* READ-ONLY helpers against the MAIN (production) spreadsheet.        */
/* These only ever read — V2 never writes to the old tabs.             */
/* ------------------------------------------------------------------ */

export type RosterRider = {
  code: string;
  name: string;
  region: string;
  supervisorCode: string;
};

/**
 * Parse the المناديب roster: col 0 rider code, 1 name, 2 region, 3 supervisor code.
 */
export function parseRosterRows(rows: unknown[][]): RosterRider[] {
  const out: RosterRider[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const code = String(row[0] ?? '').trim();
    if (!code) continue;
    out.push({
      code,
      name: String(row[1] ?? '').trim(),
      region: String(row[2] ?? '').trim(),
      supervisorCode: String(row[3] ?? '').trim(),
    });
  }
  return out;
}

export function ridersForSupervisor(roster: RosterRider[], supervisorCode: string): RosterRider[] {
  const want = String(supervisorCode ?? '').trim().toUpperCase();
  return roster.filter((r) => r.supervisorCode.trim().toUpperCase() === want);
}

/**
 * P1-9 — distribution gate for equipment delivery: a rider is
 * distributed when he has a المناديب row with a non-empty supervisor
 * code. The distribution route creates/updates exactly that row, so
 * the roster IS the distribution record. A rider with no row, or a row
 * with no supervisor, must not receive equipment yet.
 */
export function findRosterRider(
  roster: readonly RosterRider[],
  riderCode: string,
): RosterRider | null {
  const want = String(riderCode ?? '').trim();
  if (!want) return null;
  return roster.find((r) => riderCodesMatch(String(r.code ?? ''), want)) ?? null;
}

export function isRiderDistributed(
  roster: readonly RosterRider[],
  riderCode: string,
): boolean {
  const rider = findRosterRider(roster, riderCode);
  return rider !== null && String(rider.supervisorCode ?? '').trim() !== '';
}

export async function readRosterRows(): Promise<unknown[][]> {
  const { getSheetData } = await import('@/lib/googleSheets');
  return getSheetData('المناديب', false);
}

export async function readLegacyLiabilityRows(): Promise<unknown[][]> {
  const { getSheetData } = await import('@/lib/googleSheets');
  return getSheetData('عهدة_المعدات', false);
}

export async function readAdminPricingRows(): Promise<unknown[][]> {
  const { getSheetData } = await import('@/lib/googleSheets');
  return getSheetData('أسعار_المعدات', false);
}

/** Payout-cycle rows: دورات_القبض — cycleId(0), year(1), month(2), cycleNumber(3), startDate(4), endDate(5), status(10). */
export function parsePayoutCycleRows(rows: unknown[][]): Array<{
  cycleId: string;
  cycleNumber: number;
  startDate: string;
  endDate: string;
  status: string;
}> {
  const out: Array<{ cycleId: string; cycleNumber: number; startDate: string; endDate: string; status: string }> = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const cycleId = String(row[0] ?? '').trim();
    const startDate = String(row[4] ?? '').trim();
    const endDate = String(row[5] ?? '').trim();
    if (!cycleId || !startDate || !endDate) continue;
    out.push({
      cycleId,
      cycleNumber: Number(row[3]) || 0,
      startDate,
      endDate,
      status: String(row[10] ?? '').trim(),
    });
  }
  return out.sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
}

export async function readPayoutCycleRows(): Promise<unknown[][]> {
  const { getSheetData } = await import('@/lib/googleSheets');
  return getSheetData('دورات_القبض', false);
}

/**
 * Parse the Admin pricing tab (أسعار_المعدات), row 1:
 * [motorcycleBox, bicycleBox, tshirt, jacket, helmet, securityCheck] in EGP.
 *
 * - Returns { ok: true, snapshot } when the row parses AND the two bag
 *   prices agree (V2 has ONE bag price — Mohamed confirmed 530 for both).
 * - Returns { ok: false, error } when the tab is present but the bag prices
 *   disagree: fail closed, do NOT guess which one to use.
 * - Returns null when the tab is missing/empty: caller falls back to the
 *   engine defaults (the single fallback authority).
 */
export function parseAdminPricingRows(
  rows: unknown[][],
): { ok: true; snapshot: AdminPricingSnapshot } | { ok: false; error: string } | null {
  if (!rows || rows.length < 2 || !rows[1]) return null;
  const num = (v: unknown): number | null => {
    if (v === undefined || v === null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(String(v).trim());
    return Number.isFinite(n) ? n : null;
  };
  const moto = num(rows[1][0]);
  const bike = num(rows[1][1]);
  const tshirt = num(rows[1][2]);
  const jacket = num(rows[1][3]);
  const security = num(rows[1][5]);
  if (moto === null || bike === null || tshirt === null || security === null) return null;
  if (moto !== bike) {
    return {
      ok: false,
      error: `Admin pricing has different bag prices (motorcycle ${moto} EGP, bicycle ${bike} EGP) — V2 uses one bag price (530 EGP for both). Fix the Admin sheet before creating liabilities.`,
    };
  }
  return {
    ok: true,
    snapshot: {
      bagPiasters: Math.round(moto * 100),
      tshirtPiasters: Math.round(tshirt * 100),
      tshirtsCount: 2,
      securityInquiryPiasters: Math.round(security * 100),
      // Jacket price (P1-8): the Admin sheet's jacket column. Absent
      // when the cell is empty — then jacket deliveries fail closed
      // in priceBreakdown until the price is set here.
      ...(jacket === null ? {} : { jacketPiasters: Math.round(jacket * 100) }),
      source: 'admin-sheet',
      capturedAtIso: new Date().toISOString(),
    },
  };
}

/** Resolve the pricing snapshot: Admin sheet when available, engine defaults otherwise. */
export async function resolveV2PricingSnapshot(): Promise<AdminPricingSnapshot> {
  try {
    const rows = await readAdminPricingRows();
    const parsed = parseAdminPricingRows(rows);
    if (parsed && !parsed.ok) throw new EquipmentV2Error(parsed.error);
    if (parsed && parsed.ok) return parsed.snapshot;
  } catch (e) {
    if (e instanceof EquipmentV2Error) throw e;
    // Unreadable pricing tab: fall back to defaults (logged by the caller).
  }
  return DEFAULT_PRICING_SNAPSHOT;
}
