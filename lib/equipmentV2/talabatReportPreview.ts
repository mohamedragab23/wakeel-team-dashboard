import { createHash } from 'node:crypto';
import { parseAdminExcelRows } from '@/lib/deductionsReconcile';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';
import { egpToPiasters } from './amounts';

/** Read-only report snapshot. A successful parse alone never approves payments. */
export function previewTalabatReport(bytes: Uint8Array, cycleId: string, objects: Record<string, unknown>[]) {
  if (!cycleId.trim()) throw new Error('دورة القبض مطلوبة');
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('حجم التقرير غير صالح');
  if (!objects.length) throw new Error('التقرير فارغ');
  const parsed = parseAdminExcelRows(objects);
  if (parsed.errors.length) throw new Error('التقرير يحتوي صفوفًا غير صالحة؛ يرجى مراجعة الملف بالكامل');
  const seen = new Set<string>();
  const rows = parsed.rows.map((row) => {
    const riderCode = normalizeRiderCodeForPerformance(row.riderId);
    if (!riderCode || seen.has(riderCode)) throw new Error('يوجد كود مندوب فارغ أو مكرر؛ التقرير يحتاج مراجعة');
    seen.add(riderCode);
    // A positive wallet entry may be a credit rather than a deduction.
    // Do not silently convert its sign into a payment against equipment.
    if (row.walletDeduction > 0) throw new Error('يوجد مبلغ موجب في تقرير المحفظة؛ يلزم مراجعة معناه قبل المطابقة');
    const actualEgp = Math.abs(row.walletDeduction);
    const actualPiasters = egpToPiasters(actualEgp);
    return { riderCode, actualEgp: actualPiasters / 100, originalWalletEgp: row.walletDeduction };
  });
  return { cycleId: cycleId.trim(), reportSha256: createHash('sha256').update(bytes).digest('hex'), rows, mode:'PREVIEW_ONLY' as const };
}
