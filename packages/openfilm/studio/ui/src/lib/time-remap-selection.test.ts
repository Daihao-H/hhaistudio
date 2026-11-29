import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectTimeRemapPoints } from './time-remap-selection.ts';

test('keyframe selection supports toggle, additive and inclusive range selection', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(selectTimeRemapPoints(['a'], ids, 'c', { toggle: true }, 'a').ids, ['a', 'c']);
  assert.deepEqual(selectTimeRemapPoints(['a'], ids, 'd', { additive: true }, 'a').ids, ['a', 'd']);
  assert.deepEqual(selectTimeRemapPoints(['b'], ids, 'd', { range: true }, 'b').ids, ['b', 'c', 'd']);
  assert.deepEqual(selectTimeRemapPoints(['b'], ids, 'b', { range: true }, 'd').ids, ['b', 'c', 'd']);
  assert.deepEqual(selectTimeRemapPoints(['a', 'b'], ids, 'c', {}, 'a').ids, ['c']);
  assert.deepEqual(selectTimeRemapPoints(['a'], ids, 'c', { toggle: true }, 'a').anchor, 'c');
});

test('range selection falls back to a single unknown anchor and ignores unknown ids', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(selectTimeRemapPoints(['a'], ids, 'c', { range: true }, 'gone').ids, ['c']);
  assert.deepEqual(selectTimeRemapPoints(['a'], ids, 'gone', {}, 'a').ids, []);
  assert.equal(selectTimeRemapPoints(['a'], ids, 'c', {}, 'a').anchor, 'c');
});
