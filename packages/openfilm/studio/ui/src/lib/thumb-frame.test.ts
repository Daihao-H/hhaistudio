import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overridesToken, thumbnailCells } from './thumb-frame.ts';
import { curveSourceMs } from './curve-timing.ts';

test('curved thumbnail cells sample the shared source mapping while staying on the film grid', () => {
  const block = {
    startMs: 10_200, endMs: 11_082.639477, inMs: 2000, trimTo: 4000, speed: 9,
    speedCurve: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }],
  };
  const sourceAt = (filmMs: number) => curveSourceMs(block, filmMs)!;
  const thumbs = new Map([[2000, 'a'], [2411, 'b'], [3152, 'c']]);
  const cells = thumbnailCells({ thumbs, startMs: 2000, endMs: 4000, pxPerMs: 1, thumbWidthPx: 300,
    curve: { startMs: block.startMs, endMs: block.endMs, sourceAt } });
  assert.deepEqual(cells.map((cell) => cell.left), [0, 300, 600]);
  assert.deepEqual(cells.map((cell) => Math.round(cell.sourceMs)), [2000, 2411, 3152]);
  assert.deepEqual(cells.map((cell) => cell.url), ['a', 'b', 'c']);
});

test('a page clip\'s overrides give its thumbnails a token: none without a layer\'s, another for another change', () => {
  assert.equal(overridesToken(undefined), '');
  assert.equal(overridesToken([]), '');
  assert.equal(overridesToken([{ fade: [0.5, 0.5] }]), '', 'its fades alone change no picture');
  const moved = overridesToken([{ at: '#title', t: [10, 0] }]);
  assert.ok(moved);
  assert.equal(overridesToken([{ at: '#title', t: [10, 0] }]), moved, 'the same changes, the same token');
  assert.notEqual(overridesToken([{ at: '#title', t: [20, 0] }]), moved);
  assert.notEqual(overridesToken([{ at: '#title', t: [10, 0], style: { fontSize: '90px' } }]), moved);
});
