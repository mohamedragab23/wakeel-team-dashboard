/**
 * Cache invalidation for sheet tabs (walkthrough 2026-12-01, Fix 2).
 *
 * A new candidate was invisible in "جميع المتقدمين" for ~15 min because
 * loadAllCandidates reads via getSheetData('مرشحين_التعيين', true,
 * 'مرشحين_التعيين!A:BZ'), whose cache key carries the range suffix
 * (`sheet:مرشحين_التعيين::مرشحين_التعيين!A:BZ`) — and the old
 * invalidateSheetCache never cleared the Redis copy of that key.
 * Redis is unconfigured in tests, so it no-ops and the L1 assertions
 * below are what prove the prefix clear.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CACHE_KEYS, cache } from '@/lib/cache';
import { invalidateSheetCache } from '@/lib/cacheInvalidation';
import { tieredCacheGet, tieredCacheSet } from '@/lib/tieredCache';

const SHEET = 'مرشحين_التعيين';
const RANGE = `${SHEET}!A:BZ`;
const RANGE_KEY = `${CACHE_KEYS.sheetData(SHEET)}::${RANGE}`;

describe('invalidateSheetCache', () => {
  it('clears the range-suffixed sheet key (the loadAllCandidates read key)', async () => {
    await tieredCacheSet(RANGE_KEY, [['c_1', 'أحمد']], 15 * 60 * 1000);
    assert.notEqual(await tieredCacheGet(RANGE_KEY), null, 'seed must be readable before invalidation');

    await invalidateSheetCache(SHEET);

    assert.equal(await tieredCacheGet(RANGE_KEY), null, 'range-suffixed key must be gone after invalidation');
  });

  it('clears the plain base key too', async () => {
    const baseKey = CACHE_KEYS.sheetData(SHEET);
    await tieredCacheSet(baseKey, [['c_1', 'أحمد']], 15 * 60 * 1000);
    await invalidateSheetCache(SHEET);
    assert.equal(await tieredCacheGet(baseKey), null);
  });

  it('does not clear other sheets', async () => {
    const otherKey = CACHE_KEYS.sheetData('المناديب');
    await tieredCacheSet(otherKey, [['r1']], 15 * 60 * 1000);
    await tieredCacheSet(RANGE_KEY, [['c_1', 'أحمد']], 15 * 60 * 1000);
    await invalidateSheetCache(SHEET);
    assert.notEqual(await tieredCacheGet(otherKey), null, 'another sheet must survive');
    // Keep the test cache clean for other suites sharing the process.
    cache.clear(otherKey);
  });
});
