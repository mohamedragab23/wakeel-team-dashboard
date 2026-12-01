/**
 * governorates.test.ts — the governorates list must stay client-safe.
 *
 * Regression guard for the Netlify build failure (deploy 6b0e07a6,
 * 2026-12-01): the 'use client' pages import INTAKE_GOVERNORATES from
 * ./governorates, so that module must never gain an import (any import
 * of a server module here would drag next/headers into the client
 * bundle again). tsx tests cannot catch the webpack error directly, so
 * the source is asserted import-free instead.
 */
import { strict as assert } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { INTAKE_GOVERNORATES, canonicalGovernorate } from './governorates';

test('INTAKE_GOVERNORATES is exactly the 3 hiring governorates, no Giza', () => {
  assert.deepEqual([...INTAKE_GOVERNORATES], ['الإسكندرية', 'القاهرة', 'المنصورة']);
});

test('canonicalGovernorate maps spelling variants to the canonical name', () => {
  assert.equal(canonicalGovernorate('الاسكندرية'), 'الإسكندرية');
  assert.equal(canonicalGovernorate('  الإسكندرية  '), 'الإسكندرية');
  assert.equal(canonicalGovernorate('القاهره'), 'القاهرة');
  assert.equal(canonicalGovernorate('المنصوره'), 'المنصورة');
  assert.equal(canonicalGovernorate('القاهرة'), 'القاهرة');
  assert.equal(canonicalGovernorate(''), '');
});

test('canonicalGovernorate leaves unknown governorates unchanged (still displayable)', () => {
  assert.equal(canonicalGovernorate('الجيزة'), 'الجيزة');
  assert.equal(canonicalGovernorate('أسيوط'), 'أسيوط');
});

test('governorates.ts has no imports — it must stay client-safe', () => {
  const src = readFileSync(new URL('./governorates.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m, 'governorates.ts must not import anything');
  assert.doesNotMatch(src, /require\(/, 'governorates.ts must not require anything');
});
