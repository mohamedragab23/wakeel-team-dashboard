/**
 * Equipment V2 — idempotency / double-payment prevention (fresh rebuild, Phase 1).
 *
 * Every cash payment and every Talabat deduction carries an idempotency key.
 * Applying the same key twice is a NO-OP that reports a duplicate — it can
 * never double-charge a rider. The store is deliberately small and
 * in-memory; the persistence layer (Sheets/DB) must enforce the same keys
 * when this engine is wired to storage.
 */

export type IdempotencyResult<T> = {
  duplicate: boolean;
  /** The result of the first application (returned again on duplicates). */
  result: T;
};

/** Deterministic key builders — one key per real-world money movement. */
export function cashPaymentKey(liabilityId: string, receiptRef: string): string {
  return `cash:${liabilityId}:${receiptRef}`;
}

export function talabatDeductionKey(liabilityId: string, cycleId: string, fileRef: string): string {
  return `talabat:${liabilityId}:${cycleId}:${fileRef}`;
}

export function deliveryKey(riderCode: string, deliveryRef: string): string {
  return `delivery:${riderCode}:${deliveryRef}`;
}

/**
 * In-memory idempotency store. Holds the RESULT of each applied key so a
 * retry returns the original outcome instead of re-running the operation.
 */
export class IdempotencyStore {
  private readonly seen = new Map<string, unknown>();

  has(key: string): boolean {
    return this.seen.has(key);
  }

  size(): number {
    return this.seen.size;
  }

  /**
   * Run `fn` once per key. If the key was already applied, `fn` is NOT
   * called and the stored result is returned with `duplicate: true`.
   */
  applyOnce<T>(key: string, fn: () => T): IdempotencyResult<T> {
    if (!key || typeof key !== 'string') {
      throw new Error('idempotency key must be a non-empty string');
    }
    if (this.seen.has(key)) {
      return { duplicate: true, result: this.seen.get(key) as T };
    }
    const result = fn();
    this.seen.set(key, result);
    return { duplicate: false, result };
  }

  /** Test/support helper: forget a key (never use to re-charge a rider). */
  forget(key: string): void {
    this.seen.delete(key);
  }
}
