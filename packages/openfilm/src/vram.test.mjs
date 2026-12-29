// @ts-check
/**
 * Reading the video memory: nvidia-smi's answer, the largest card when there are several, nothing when there is no
 * answer — and a model fits until proven otherwise (fail-open).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fits, parseVramGb, resolveVramGb } from './vram.mjs';

test('parses one card, in GiB, to a tenth', () => {
  assert.equal(parseVramGb('12288\n'), 12);
  assert.equal(parseVramGb('24564'), 24);
  assert.equal(parseVramGb('8192 MiB\n'), 8);
});

test('takes the largest card when there are several', () => {
  assert.equal(parseVramGb('8192\n24576\n'), 24);
});

test('says nothing when nvidia-smi said nothing usable', () => {
  assert.equal(parseVramGb(''), null);
  assert.equal(parseVramGb('N/A\n'), null);
  assert.equal(parseVramGb(undefined), null);
});

test('a model fits until the memory is known to be too small (fail-open)', () => {
  assert.equal(fits(12, 24), true);
  assert.equal(fits(12, 12), true);
  assert.equal(fits(12, 8), false);
  assert.equal(fits(12, null), true, 'unknown memory is let through');
  assert.equal(fits(0, 4), true, 'nothing needed, nothing to check');
});

test('a successful probe writes the cache and wins over the cached number', () => {
  let cached = 12;
  const read = () => cached;
  const write = (gb) => { cached = gb; };
  assert.equal(resolveVramGb('49152', null, read, write), 48);
  assert.equal(cached, 48);
});

test('a timed-out or empty probe falls back to the cached total', () => {
  const read = () => 48;
  const write = () => { throw new Error('must not write on failure'); };
  assert.equal(resolveVramGb('', new Error('timeout'), read, write), 48);
  assert.equal(resolveVramGb('N/A', null, read, write), 48);
});

test('no probe and no cache reads null', () => {
  const write = () => { throw new Error('must not write'); };
  assert.equal(resolveVramGb('', new Error('boom'), () => null, write), null);
});
