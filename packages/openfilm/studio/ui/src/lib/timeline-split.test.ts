import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../server/ops.mjs';
import { clipSpan } from '../../../../src/film-doc.mjs';
import { curveDuration, curveWindow } from './clip-speed.ts';
import { splitHalves } from './timeline-split.ts';
import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';

const timeRemap: ClipTimeRemap = {
  clipId: 'clip', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
  keyframes: [
    { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'middle', outTime: 2, srcTime: 1, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    { id: 'end', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
  ],
};

/* A split's halves meet exactly (SPEC: clips on one track do not overlap), whatever the speed and wherever the playhead
   is (a click on the ruler puts it between milliseconds). */

/** Where a clip starts and ends on the film, in whole ms, as the timeline draws it from film.html. */
const span = (c: { at?: number; time?: number[]; speed?: number }) => {
  const start = Math.round((c.at ?? 0) * 1000);
  return [start, start + Math.round(((c.time![1] - c.time![0]) / (c.speed ?? 1)) * 1000)];
};

test('the halves of a split meet: the rest starts where the first half ends', () => {
  for (const speed of [0.5, 1, 2, 3, 0.7, 1.25]) {
    const clip = { src: 'a.mp4', id: 'slow', at: 4, time: [6, 9], ...(speed === 1 ? {} : { speed }) };
    const endMs = 4000 + Math.round((3 / speed) * 1000);
    for (const atMs of [4000 + (1845.4 / 6000) * (endMs - 4000), 4000 + 0.3 * (endMs - 4000) + 0.6, 4000 + (endMs - 4000) / 3, endMs - 1.5]) {
      const halves = splitHalves({ startMs: 4000, endMs, speed, anchor: { trimFrom: 6, parentStartMs: 0 } }, atMs, 9);
      assert.ok(halves, `speed ${speed} at ${atMs}`);
      const film = applyOps({ stage: { w: 1, h: 1 }, tracks: [{ clips: [structuredClone(clip)] }] }, [{ op: 'split', clip: 'slow', left: halves.left, right: halves.right }]);
      const [left, right] = film.tracks[0].clips as { at?: number; time?: number[]; speed?: number }[];
      assert.equal(span(left)[1], span(right)[0], `speed ${speed} at ${atMs}: ${JSON.stringify(film.tracks[0].clips)}`);
      assert.ok(Math.abs(span(right)[0] - atMs) <= Math.max(1, 1 / speed), 'the cut is at the playhead');
      assert.deepEqual(right.time?.[1], 9, 'the rest ends where the clip did');
    }
  }
});

test('a split at either end of a clip is no split', () => {
  const block = { startMs: 4000, endMs: 10000, speed: 0.5, anchor: { trimFrom: 6, parentStartMs: 0 } };
  assert.equal(splitHalves(block, 4000.4, 9), null);
  assert.equal(splitHalves(block, 9999.6, 9), null);
});

test('a clip that plays to the end of its file still does after a split', () => {
  /* a dropped video, 10.010667 s long, used whole: its length on the film is 10011 ms. The rest's end worked out from
     that was 10.011, past the file, and the film refused it */
  const halves = splitHalves({ startMs: 1000, endMs: 11_011, anchor: { trimFrom: 0, parentStartMs: 0 } }, 6000);
  assert.ok(halves);
  assert.equal(halves.right.end, undefined);
  assert.equal(halves.right.start, 5);
});

test('a curved split keeps the original end when source milliseconds round', () => {
  for (const speeds of [[0.1, 1], [1, 0.05]]) {
    const speedCurve = [{ at: 0, speed: speeds[0] }, { at: 0.299, speed: speeds[1] }];
    const duration = clipSpan({ src: 'a.wav', time: [0, 0.3], speedCurve }, 0.3).length;
    const endMs = 4000 + Math.round(duration * 1000);
    const halves = splitHalves({ startMs: 4000, endMs, speedCurve, anchor: { trimFrom: 0, parentStartMs: 0 } }, 4100, 0.3);
    assert.ok(halves);
    const right = { src: 'a.wav', at: halves.right.at, time: [halves.right.start, halves.right.end!], speedCurve: halves.right.speedCurve };
    const rightEnd = Math.round(right.at * 1000) + Math.round(clipSpan(right, 0.3).length * 1000);
    assert.equal(rightEnd, endMs, JSON.stringify({ speeds, halves }));
  }
});

test('a curved clip splits at the integrated playhead and preserves each half source-local rates', () => {
  const speedCurve = [{ at: 0, speed: 1 }, { at: 1.5, speed: 3 }];
  const duration = curveDuration(speedCurve, 3);
  const startMs = 4000;
  const block = {
    startMs,
    endMs: startMs + Math.round(duration * 1000),
    speed: 1,
    speedCurve,
    anchor: { trimFrom: 1, parentStartMs: 0 },
  };
  const atMs = startMs + Math.round((1.5 * Math.log(3) / 2) * 1000);
  const halves = splitHalves(block, atMs, 4)!;
  assert.ok(halves);
  assert.deepEqual(halves.left.speedCurve, curveWindow(speedCurve, 0, 1.5));
  assert.deepEqual(halves.right.speedCurve, curveWindow(speedCurve, 1.5, 3));
  assert.equal(halves.left.end, 2.5);
  assert.equal(halves.right.start, 2.5);
  assert.equal(halves.right.end, 4);
  const left = { src: 'a.mp4', id: 'a', at: 4, time: [1, halves.left.end], speedCurve: halves.left.speedCurve };
  const right = { src: 'a.mp4', id: 'a-b', at: halves.right.at, time: [halves.right.start, halves.right.end!], speedCurve: halves.right.speedCurve };
  const leftEnd = Math.round(left.at * 1000) + Math.round(clipSpan(left, 4).length * 1000);
  const rightStart = Math.round(right.at * 1000);
  assert.equal(leftEnd, rightStart);
  assert.equal(rightStart, atMs);
  const film = applyOps({ stage: { w: 1, h: 1 }, tracks: [{ clips: [left] }] }, [{
    op: 'split', clip: 'a', left: halves.left, right: { ...halves.right, at: 0 }, rightId: 'a-b',
  }]);
  assert.deepEqual((film.tracks[0].clips as typeof right[])[1]!.speedCurve, halves.right.speedCurve);
});

test('a reverse time-remap split keeps source windows ordered and signed motion', () => {
  const reverse: ClipTimeRemap = {
    ...timeRemap,
    reverse: true,
    keyframes: [
      { ...timeRemap.keyframes[0]!, srcTime: 4 },
      { ...timeRemap.keyframes[2]!, srcTime: 0 },
    ],
  };
  const halves = splitHalves({
    startMs: 4000, endMs: 8000, timeRemap: reverse,
    anchor: { trimFrom: 1, parentStartMs: 0 },
  }, 6500, 5);
  assert.ok(halves);
  assert.equal(halves.left.start, 2.5);
  assert.equal(halves.left.end, 5);
  assert.equal(halves.right.start, 1);
  assert.equal(halves.right.end, 2.5);
  assert.equal(halves.right.at, 6.5);
  assert.deepEqual(halves.left.timeRemap?.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 2.5 },
    { outTime: 2.5, srcTime: 0 },
  ]);
  assert.deepEqual(halves.right.timeRemap?.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 1.5 },
    { outTime: 1.5, srcTime: 0 },
  ]);
});

test('a time-remap split keeps normalized local curves and continuous source trim', () => {
  const halves = splitHalves({
    startMs: 4000, endMs: 8000, timeRemap,
    anchor: { trimFrom: 1, parentStartMs: 0 },
  }, 6500, 5);
  assert.ok(halves);
  assert.equal(halves.left.end, 2.75);
  assert.equal(halves.right.start, 2.75);
  assert.equal(halves.right.end, 5);
  assert.equal(halves.right.at, 6.5);
  assert.deepEqual(halves.left.timeRemap?.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 },
    { outTime: 2, srcTime: 1 },
    { outTime: 2.5, srcTime: 1.75 },
  ]);
  assert.deepEqual(halves.right.timeRemap?.keyframes.map(({ outTime, srcTime }) => ({ outTime, srcTime })), [
    { outTime: 0, srcTime: 0 },
    { outTime: 1.5, srcTime: 2.25 },
  ]);
  const left = { src: 'a.mp4', id: 'a', at: 4, time: [1, halves.left.end], timeRemap: halves.left.timeRemap };
  const right = { src: 'a.mp4', id: 'a-b', at: halves.right.at, time: [halves.right.start, halves.right.end!], timeRemap: halves.right.timeRemap };
  assert.equal(Math.round(clipSpan(left, 6).length * 1000), 2500);
  assert.equal(Math.round(clipSpan(right, 6).length * 1000), 1500);
  assert.equal(Math.round(left.at * 1000) + Math.round(clipSpan(left, 6).length * 1000), Math.round(right.at * 1000));
  const film = applyOps({ stage: { w: 1, h: 1 }, tracks: [{ clips: [left] }] }, [{
    op: 'split', clip: 'a', left: halves.left, right: halves.right, rightId: 'a-b',
  }]);
  const written = film.tracks[0].clips as typeof right[];
  assert.deepEqual(written[1]!.timeRemap, halves.right.timeRemap);
  assert.equal(written[0]!.speedCurve, undefined);
  assert.equal(written[1]!.speedCurve, undefined);
});
