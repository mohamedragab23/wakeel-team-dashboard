const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyRecentAuthFailure: classify } = require('./auth-failure-classifier.cjs');
const now = Date.parse('2026-12-19T13:30:00Z');
const event = (message, extra = {}, minutes = 1) => JSON.stringify({ ts: new Date(now - minutes * 60_000).toISOString(), message, ...extra });
test('recognizes expired login even when the final error is a network failure', () => {
  assert.equal(classify([event('rooster_live_deep_refresh_failed', { reason: 'okta_login_form_required' }, 3), event('rooster_live_sync_failed', { error: 'fetch failed' })].join('\n'), now), true);
});
test('does not renew for network errors alone', () => {
  assert.equal(classify(event('rooster_live_sync_failed', { error: 'fetch failed' }), now), false);
});
test('successful sync clears older authentication failures', () => {
  assert.equal(classify([event('rooster_live_sync_failed', { error: '401 unauthorized' }, 3), event('rooster_live_sync_ok')].join('\n'), now), false);
});
test('ignores stale failures and malformed log lines', () => {
  assert.equal(classify('partial line\n' + event('rooster_live_deep_refresh_failed', { reason: 'okta_login_form_required' }, 31), now), false);
});
