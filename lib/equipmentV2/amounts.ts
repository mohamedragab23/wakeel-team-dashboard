/** Convert non-negative EGP to integer piasters without silently rounding fractions of a piaster. */
export function egpToPiasters(amount: number): number {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) throw new Error('مبلغ غير صالح');
  const scaled = amount * 100;
  const rounded = Math.round(scaled);
  if (!Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > 1e-7) throw new Error('المبلغ يجب أن يحتوي على منزلتين عشريتين بحد أقصى');
  return rounded;
}

export function isEgpAmount(value: unknown): value is number {
  if (typeof value !== 'number') return false;
  try { egpToPiasters(value); return true; } catch { return false; }
}
