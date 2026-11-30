import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  IdempotencyStore,
  cashPaymentKey,
  talabatDeductionKey,
  deliveryKey,
} from '@/lib/equipmentV2/idempotency';

describe('equipment V2 idempotency', () => {
  it('same key twice is a no-op duplicate; the operation runs once', () => {
    const store = new IdempotencyStore();
    let calls = 0;
    const key = cashPaymentKey('L-1', 'receipt-001');
    const first = store.applyOnce(key, () => {
      calls += 1;
      return { applied: 10000 };
    });
    const second = store.applyOnce(key, () => {
      calls += 1;
      return { applied: 10000 };
    });
    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.deepEqual(second.result, { applied: 10000 });
    assert.equal(calls, 1);
  });

  it('different keys are independent operations', () => {
    const store = new IdempotencyStore();
    const a = store.applyOnce(cashPaymentKey('L-1', 'receipt-001'), () => 'a');
    const b = store.applyOnce(cashPaymentKey('L-1', 'receipt-002'), () => 'b');
    const c = store.applyOnce(talabatDeductionKey('L-1', 'C1', 'file-1'), () => 'c');
    assert.equal(a.duplicate, false);
    assert.equal(b.duplicate, false);
    assert.equal(c.duplicate, false);
    assert.equal(store.size(), 3);
  });

  it('key builders are deterministic and namespaced', () => {
    assert.equal(cashPaymentKey('L-1', 'r1'), cashPaymentKey('L-1', 'r1'));
    assert.notEqual(cashPaymentKey('L-1', 'r1'), cashPaymentKey('L-2', 'r1'));
    assert.notEqual(cashPaymentKey('L-1', 'r1'), talabatDeductionKey('L-1', 'C1', 'r1'));
    assert.equal(deliveryKey('652049', 'd1'), 'delivery:652049:d1');
  });

  it('rejects empty keys', () => {
    const store = new IdempotencyStore();
    assert.throws(() => store.applyOnce('', () => 1));
  });
});
