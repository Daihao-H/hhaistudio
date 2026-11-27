import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyTimeRemap, makeTimeRemap, pasteTimeRemap, pasteTimeRemapPoints } from '../../../../src/time-remap.mjs';
import {
  clearTimeRemapClipboard,
  deserializeTimeRemapClipboard,
  deserializeTimeRemapPointsClipboard,
  getTimeRemapClipboard,
  readTimeRemapClipboard,
  readTimeRemapPointsClipboard,
  subscribeTimeRemapClipboard,
  writeTimeRemapClipboard,
  writeTimeRemapPointsClipboard,
} from './time-remap-clipboard.ts';

const curve = {
  ...makeTimeRemap(4),
  clipId: 'source',
  enable: false,
  interpMode: 'optical' as const,
  audioFollow: true,
  keyframes: [
    { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0.4, dy: 0.2 }, inType: 'linear' as const, outType: 'bezier' as const },
    { id: 'middle', outTime: 1.5, srcTime: 1, inHandle: { dx: 0.2, dy: -0.1 }, outHandle: { dx: 0.3, dy: 0.4 }, inType: 'bezier' as const, outType: 'bezier' as const },
    { id: 'end', outTime: 4, srcTime: 4, inHandle: { dx: 0.5, dy: -0.3 }, outHandle: { dx: 0, dy: 0 }, inType: 'bezier' as const, outType: 'linear' as const },
  ],
};

test('the point clipboard is isolated, JSON-safe, reactive, and preserves source/handle scaling', () => {
  clearTimeRemapClipboard();
  let changes = 0;
  const unsubscribe = subscribeTimeRemapClipboard(() => { changes += 1; });
  const payload = structuredClone({ version: 1 as const, sourceLength: 4, keyframes: [curve.keyframes[0]!, curve.keyframes[1]!] });
  assert.equal(writeTimeRemapPointsClipboard(payload), true);
  assert.equal(changes, 1);
  payload.keyframes[0]!.srcTime = 99;
  payload.keyframes[0]!.outHandle.dy = 99;
  const read = readTimeRemapPointsClipboard();
  assert.equal(read?.keyframes[0]?.srcTime, 0);
  assert.equal(read?.keyframes[0]?.outHandle.dy, 0.2);
  read!.keyframes[0]!.srcTime = 88;
  assert.equal(readTimeRemapPointsClipboard()?.keyframes[0]?.srcTime, 0, 'callers cannot mutate the store');

  const target = makeTimeRemap(4);
  const pasted = pasteTimeRemapPoints(target, readTimeRemapPointsClipboard(), 2, { atOutTime: 0.75 });
  assert.deepEqual(pasted.remap.keyframes.map((point) => point.outTime), [0, 0.75, 2.25, 4]);
  assert.equal(pasted.remap.keyframes[1]?.srcTime, 0);
  assert.equal(pasted.remap.keyframes[2]?.srcTime, 0.5);
  assert.equal(pasted.remap.keyframes[2]?.inHandle.dy, -0.05);
  assert.ok(pasted.addedIds.every((id) => !['start', 'middle', 'end'].includes(id)));
  assert.equal(getTimeRemapClipboard().curve, null);
  unsubscribe();
});

test('whole-curve copy keeps settings but paste retains the target clip identity', () => {
  clearTimeRemapClipboard();
  assert.equal(writeTimeRemapClipboard(copyTimeRemap(curve, 4)), true);
  const target = { ...makeTimeRemap(2), clipId: 'target', interpMode: 'nearest' as const };
  const copied = readTimeRemapClipboard();
  assert.equal(copied?.interpMode, 'optical');
  const pasted = pasteTimeRemap(target, copied, 2);
  assert.equal(pasted.clipId, 'target');
  assert.equal(pasted.enable, false);
  assert.equal(pasted.interpMode, 'optical');
  assert.equal(pasted.audioFollow, true);
  assert.equal(pasted.keyframes[1]?.srcTime, 0.5);
  assert.ok(pasted.keyframes.every((point) => !['start', 'middle', 'end'].includes(point.id)));
});

test('malformed serialized and object payloads are ignored without destroying a valid copy', () => {
  clearTimeRemapClipboard();
  for (const malformed of [
    '', '{', 'null', '[]', '{}',
    JSON.stringify({ version: 2, sourceLength: 4, keyframes: [curve.keyframes[1]] }),
    JSON.stringify({ version: 1, sourceLength: 0, keyframes: [curve.keyframes[1]] }),
    JSON.stringify({ version: 1, sourceLength: 4, keyframes: [{ ...curve.keyframes[1], outHandle: { dx: 0, dy: null } }] }),
  ]) {
    assert.equal(deserializeTimeRemapPointsClipboard(malformed), null);
    assert.equal(deserializeTimeRemapClipboard(malformed), null);
  }
  assert.equal(writeTimeRemapPointsClipboard({ version: 1, sourceLength: 4, keyframes: [] }), false);
  assert.equal(writeTimeRemapClipboard({ ...curve, audioFollow: 'yes' }), false);
  assert.equal(getTimeRemapClipboard().points, null);
  assert.equal(getTimeRemapClipboard().curve, null);
  assert.equal(writeTimeRemapPointsClipboard({ version: 1, sourceLength: 4, keyframes: [curve.keyframes[1]] }), true);
  assert.equal(writeTimeRemapClipboard({ ...curve, reverse: 'false' }), false);
  assert.ok(readTimeRemapPointsClipboard(), 'a refused write leaves the previous valid copy alone');
});
