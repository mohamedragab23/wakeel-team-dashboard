const test = require('node:test');
const assert = require('node:assert/strict');
const { nextDelay } = require('./live-scheduler.cjs');

test('Live Rooster sync retries promptly after a failed request', () => {
  assert.equal(nextDelay(true, 0), 60_000);
  assert.equal(nextDelay(false, 1), 120_000);
  assert.equal(nextDelay(false, 2), 240_000);
  assert.equal(nextDelay(false, 100), 3_600_000);
});
