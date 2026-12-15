import { ARABIC_MONTH_NAMES, DEDUCTION_CYCLE_LABELS, DEDUCTION_IMPORT_HEADERS } from '@/lib/equipmentSheetConstants';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import type { PayoutCycle } from '@/lib/payoutCycles/types';
import type { SupervisorSheetLine, DeductionsSheetException } from './deductionsSheet';

const headers = DEDUCTION_IMPORT_HEADERS as readonly string[];
const cell = (row: unknown[], name: string) => String(row[headers.indexOf(name)] ?? '').trim();
const fold = (s: string) => s.trim().replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const code = (s: string) => normalizeRiderCodeForPerformance(s) || s.trim();

function belongs(row: unknown[], cycle: PayoutCycle): boolean {
  const id = cell(row, 'currentCycleId') || cell(row, 'originalCycleId');
  const synthetic = `manual:${cycle.year}-${String(cycle.month).padStart(2, '0')}:c${cycle.cycleNumber}`;
  if (id) return id.toLowerCase() === cycle.cycleId.toLowerCase() || id === synthetic;
  const labels = [DEDUCTION_CYCLE_LABELS.first, DEDUCTION_CYCLE_LABELS.second, DEDUCTION_CYCLE_LABELS.third, DEDUCTION_CYCLE_LABELS.fourth];
  return fold(cell(row, 'سنة')) === String(cycle.year) &&
    [fold(ARABIC_MONTH_NAMES[cycle.month - 1] || ''), String(cycle.month), String(cycle.month).padStart(2, '0')].includes(fold(cell(row, 'شهر'))) &&
    [fold(labels[cycle.cycleNumber - 1] || ''), String(cycle.cycleNumber)].includes(fold(cell(row, 'دورة_الاستقطاع')));
}

/** Preserve pending legacy requests; never guess whether overlapping entries are duplicates. */
export function mergeLegacyDeductions(rows: unknown[][], cycle: PayoutCycle, v2Lines: SupervisorSheetLine[]) {
  if (!headers.every((name, i) => String(rows[0]?.[i] ?? '').trim() === name)) {
    throw new Error('ترتيب أعمدة الاستقطاعات القديمة مختلف؛ يلزم مراجعة الشيت');
  }
  const v2Codes = new Set(v2Lines.map((line) => code(line.riderCode)));
  const blocked = new Set<string>();
  const legacy: SupervisorSheetLine[] = [];
  const exceptions: DeductionsSheetException[] = [];
  for (const row of rows.slice(1)) {
    if (!belongs(row, cycle) || cell(row, 'source') === 'auto_equipment') continue;
    const riderCode = code(cell(row, 'كود_المندوب'));
    if (!riderCode) { exceptions.push({ riderCode: '', reason: 'طلب قديم بدون كود طيار' }); continue; }
    const status = cell(row, 'status').toLowerCase();
    if (['paid', 'cancelled', 'replaced'].includes(status)) continue;
    if (v2Codes.has(riderCode)) {
      blocked.add(riderCode);
      exceptions.push({ riderCode, reason: 'طلبات قديمة وV2 لنفس الطيار والدورة؛ راجعها لمنع التكرار' });
      continue;
    }
    if (!['open', 'partially_allocated'].includes(status) || !cell(row, 'deductionId')) {
      blocked.add(riderCode);
      exceptions.push({ riderCode, reason: 'طلب قديم حالته أو هويته غير واضحة؛ يلزم المراجعة' });
      continue;
    }
    const remaining = Number(cell(row, 'remainingAmount'));
    const reason = cell(row, 'السبب');
    // The legacy obligations ledger stores milliemes, not piasters.
    if (!reason || !Number.isSafeInteger(remaining) || remaining <= 0 || remaining % 1000 !== 0) {
      blocked.add(riderCode);
      exceptions.push({ riderCode, reason: 'المتبقي في الطلب القديم غير واضح أو ليس جنيهات صحيحة' });
      continue;
    }
    legacy.push({ riderCode, amountEgp: remaining / 1000, reason });
  }
  return { lines: [...v2Lines, ...legacy].filter((line) => !blocked.has(code(line.riderCode))), exceptions, blocked: [...blocked] };
}
