// @ts-check
/**
 * Persisted last-known VRAM: a fresh value writes through, a missing/garbled cache reads back null, and the cache is
 * only written for a positive total.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readCachedVramGb, writeCachedVramGb, hardwareCacheFile } from './hardware-cache.mjs';

function cachePath() {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-vram-'));
  return join(dir, 'hardware-cache.json');
}

test('reads back the total that was written, rounded to a tenth', () => {
  const file = cachePath();
  assert.equal(readCachedVramGb(file), null);
  writeCachedVramGb(48.04, file);
  assert.equal(readCachedVramGb(file), 48);
  writeCachedVramGb(11.64, file);
  assert.equal(readCachedVramGb(file), 11.6);
});

test('a missing or garbled cache is null, never a guessed card size', () => {
  const file = cachePath();
  assert.equal(readCachedVramGb(join(file, 'nope.json')), null);
  writeCachedVramGb(NaN, file);
  assert.equal(readCachedVramGb(file), null);
  writeCachedVramGb(0, file);
  assert.equal(readCachedVramGb(file), null);
});

test('default file sits under the Studio home', () => {
  assert.equal(hardwareCacheFile().endsWith('hardware-cache.json'), true);
});
