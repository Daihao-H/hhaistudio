import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSelection, selectionClips, selectionFrame } from './render-ranges.mjs';
import { makeTimeRemap, timeRemapAudioSegments } from './time-remap.mjs';

test('a joined render keeps chosen order and repeats, with only the selected source frames', () => {
  const plan = renderSelection([[8.02, 8.34], [1.01, 1.21], [8.02, 8.34]], 30, 10);
  assert.equal(plan.count, 24);
  assert.equal(plan.duration, 0.8);
  assert.deepEqual(Array.from({ length: 24 }, (_, f) => selectionFrame(plan.spans, f)), [
    ...Array.from({ length: 9 }, (_, f) => 241 + f),
    ...Array.from({ length: 6 }, (_, f) => 30 + f),
    ...Array.from({ length: 9 }, (_, f) => 241 + f),
  ]);
});

test('the sound is clipped at each cut, moved to the joined clock, and keeps its speed and fade phase', () => {
  const clips = [{ file: 'voice.wav', at: 1, from: 4, to: 20, speed: 2, volume: 0.7, fade: { in: 2, out: 1, length: 8, skip: 0 } }];
  const selected = selectionClips(clips, [{ from: 5, to: 7 }, { from: 0, to: 2 }]);
  assert.deepEqual(selected.map(({ at, from, to, speed, volume, fade }) => ({ at, from, to, speed, volume, fade })), [
    { at: 0, from: 12, to: 16, speed: 2, volume: 0.7, fade: { in: 2, out: 1, length: 8, skip: 4 } },
    { at: 3, from: 4, to: 6, speed: 2, volume: 0.7, fade: { in: 2, out: 1, length: 8, skip: 0 } },
  ]);
  assert.deepEqual(selectionClips(clips, [{ from: 20, to: 22 }]), []);
});

test('a ranged remap is cropped on its output clock without changing the source trim', () => {
  const reverse = makeTimeRemap(4);
  reverse.keyframes[0].srcTime = 4;
  reverse.keyframes[1].srcTime = 0;
  const clips = [{ file: 'voice.wav', at: 1, from: 2, to: 6, timeRemap: reverse }];
  const selected = selectionClips(clips, [{ from: 1.5, to: 2.5 }]);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].at, 0);
  assert.equal(selected[0].from, 2);
  assert.equal(selected[0].to, 6);
  assert.equal(selected[0].timeRemapOffset, 0.5);
  assert.equal(selected[0].timeRemapLength, 1);
  assert.equal(selected[0].timeRemap, reverse);
  const [part] = timeRemapAudioSegments(selected[0].timeRemap, selected[0].to - selected[0].from,
    { offset: selected[0].timeRemapOffset, duration: selected[0].timeRemapLength });
  assert.equal(part.at, 0);
  assert.equal(part.length, 1);
  assert.ok(Math.abs(part.from - 3.5) < 1e-6);
  assert.ok(Math.abs(part.to - 2.5) < 1e-6);
  assert.ok(Math.abs(part.speed + 1) < 1e-6);
});

test('a ranged freeze keeps its frozen source and output duration', () => {
  const freeze = makeTimeRemap(4);
  freeze.keyframes[1].srcTime = 0;
  freeze.reverse = false;
  const clips = [{ file: 'voice.wav', at: 0, from: 0, to: 4, timeRemap: freeze }];
  const [selected] = selectionClips(clips, [{ from: 1.5, to: 2.5 }]);
  assert.equal(selected.timeRemapOffset, 1.5);
  assert.equal(selected.timeRemapLength, 1);
  assert.equal(selected.from, 0);
  assert.equal(selected.to, 4);
  assert.equal(selected.timeRemap, freeze);
  assert.deepEqual(timeRemapAudioSegments(selected.timeRemap, selected.to - selected.from,
    { offset: selected.timeRemapOffset, duration: selected.timeRemapLength }), [
    { from: 0, to: 0, at: 0, length: 1, speed: 0 },
  ]);
});

test('empty, malformed and sub-frame selections fail before drawing; ends past the film are clamped', () => {
  for (const ranges of [[], [[1, 1]], [[2, 1]], [[-1, 2]], [[0, Infinity]], [[0, 0.001]], [[5, 6]]]) {
    assert.throws(() => renderSelection(ranges, 30, 3));
  }
  assert.equal(renderSelection([[2, 9]], 30, 3).count, 30);
});
