import { EQUIPMENT_PAYROLL_ACTUAL_HEADERS } from '@/lib/equipmentSheetConstants';
import type { VerifiedEquipmentActual } from './installments';

/** Parse only equipment-specific, confirmed reconciliation rows. Never infer
 * equipment payments from a combined wallet total or a supervisor request. */
export function parseVerifiedEquipmentActuals(rows: readonly (readonly unknown[])[]): VerifiedEquipmentActual[] {
  if (!rows.length) return [];
  const headers = rows[0].map((value) => String(value ?? '').trim());
  if (EQUIPMENT_PAYROLL_ACTUAL_HEADERS.some((name) => !headers.includes(name))) {
    throw new Error('Equipment actual evidence headers do not match; review required');
  }
  const cell = (row: readonly unknown[], name: string) => String(row[headers.indexOf(name)] ?? '').trim();
  const candidates: VerifiedEquipmentActual[] = [];
  for (const row of rows.slice(1)) {
    const id = cell(row, 'idempotencyKey');
    const actualRaw = cell(row, 'actualDeductedMilli');
    const requestedRaw = cell(row, 'requestedAmountMilli');
    const actual = Number(actualRaw);
    const requested = Number(requestedRaw);
    if (!id || !cell(row, 'reconcileId') || !cell(row, 'deductionId') ||
        !cell(row, 'equipmentIssueId') || !cell(row, 'riderCode') || !cell(row, 'cycleId') ||
        !cell(row, 'talabatReference') || !cell(row, 'actualDeductionDate') || !cell(row, 'actorCode') ||
        cell(row, 'status') !== 'APPLIED' || !/^\d+$/.test(actualRaw) || !/^\d+$/.test(requestedRaw) ||
        !Number.isSafeInteger(actual) || !Number.isSafeInteger(requested) || requested <= 0 ||
        actual > requested || actual % 10 !== 0) continue;
    candidates.push({ evidenceId: id, liabilityId: cell(row, 'equipmentIssueId'), riderCode: cell(row, 'riderCode'), cycleId: cell(row, 'cycleId'), actualPiasters: actual / 10, actualDate: cell(row, 'actualDeductionDate') });
  }
  const counts = new Map<string, number>();
  for (const item of candidates) counts.set(item.evidenceId, (counts.get(item.evidenceId) || 0) + 1);
  return candidates.filter((item) => counts.get(item.evidenceId) === 1);
}
