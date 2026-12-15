import { createHash } from 'node:crypto';
import { normalizeRiderCodeForPerformance } from '@/lib/riderCodeUtils';

/** Validate the exact submitted ID/Deduction/Reason/Contract sheet before using its components. */
export function snapshotSubmittedSheet(bytes: Uint8Array, cycleId: string, rows: Record<string, unknown>[]) {
  if (!bytes.length || bytes.length > 10 * 1024 * 1024 || !cycleId.trim() || !rows.length) throw new Error('الملف أو الدورة غير صالحة');
  const seen = new Set<string>();
  const items = rows.map((raw) => {
    const map = new Map(Object.entries(raw).map(([key,value]) => [key.trim().toLowerCase(),value]));
    const riderCode = normalizeRiderCodeForPerformance(String(map.get('id') ?? ''));
    const total = Number(map.get('deduction'));
    const contract = String(map.get('contract') ?? '').trim();
    const reason = String(map.get('reason') ?? '').trim();
    if (!riderCode || seen.has(riderCode) || !Number.isSafeInteger(total) || total <= 0 || contract.toLowerCase() !== 'wakeel' || !reason) throw new Error('صف غير صالح أو مندوب مكرر في ملف الاستقطاع');
    seen.add(riderCode);
    const parts = reason.split(/\s*\+\s*/).map((item) => {
      const match = item.trim().match(/^(.+?)\s+(\d+)$/);
      if (!match) throw new Error('سبب استقطاع لا يحتوي مكونًا ومبلغًا واضحين');
      const amountEgp = Number(match[2]);
      if (!Number.isSafeInteger(amountEgp) || amountEgp <= 0) throw new Error('مبلغ مكون غير صالح');
      return {label:match[1].trim(),amountEgp};
    });
    const sum = parts.reduce((value, part) => value + part.amountEgp, 0);
    if (!Number.isSafeInteger(sum) || sum !== total) throw new Error('مجموع الأسباب لا يطابق الاستقطاع');
    return {riderCode,totalEgp:total,components:parts};
  });
  return {cycleId:cycleId.trim(), fileSha256:createHash('sha256').update(bytes).digest('hex'), items};
}
