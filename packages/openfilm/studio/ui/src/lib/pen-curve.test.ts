import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  insertPenPoint, movePenPoint, normalizePenPoints, penChannelOf, penCurveEnd, penEasesOf,
  penFilmMsAtSecond, penSecondsAtFilmMs, penStrokePoints, removePenPoint, setPenEase,
} from './pen-curve.ts';
import { withChannel, type ChannelClip } from './keyframe-model.ts';
import { makeTimeRemap } from '../../../../src/time-remap.mjs';

const clip: ChannelClip = { id: 'c', src: 'a.mp4', time: [0, 4], at: 0, style: 'opacity: .8' };

test('pen channels are flat adapters until drawn and use the clip’s current look', () => {
  const opacity = penChannelOf(clip, undefined, 'opacity', 4)!;
  assert.deepEqual(opacity.points, [{ at: 0, value: 0.8 }, { at: 4, value: 0.8 }]);
  assert.equal(opacity.clock, 'clip');
  const volume = penChannelOf({ ...clip, volume: 0.5 }, undefined, 'volume', 4)!;
  assert.deepEqual(volume.points, [{ at: 0, value: -6.020599913279624 }, { at: 3.999, value: -6.020599913279624 }]);
  assert.equal(volume.clock, 'source-local');
  assert.equal(penCurveEnd(volume, 4, clip), 3.999);
});

test('a stroke is normalized, bounded and extended to protected endpoints', () => {
  const channel = penChannelOf(clip, undefined, 'opacity', 4)!;
  const points = penStrokePoints(channel, [{ at: 1.2, value: 0.2 }, { at: 2, value: 2 }, { at: 1, value: 0.4 }], 4, clip);
  assert.deepEqual(points, [
    { at: 0, value: 0.4 }, { at: 1, value: 0.4 }, { at: 1.2, value: 0.2 }, { at: 2, value: 1 }, { at: 4, value: 1 },
  ]);
  assert.equal(normalizePenPoints(channel, [], 4, clip).length, 0);
});

test('point dragging protects endpoints and neighbour order', () => {
  const channel = penChannelOf(clip, undefined, 'opacity', 4)!;
  const points = [{ at: 0, value: 1 }, { at: 1, value: 0.5 }, { at: 3, value: 0 }];
  assert.equal(movePenPoint(channel, points, 0, 2, 0.2, 4, clip)[0]!.at, 0);
  assert.equal(movePenPoint(channel, points, 2, 1, 0.2, 4, clip)[2]!.at, 4);
  assert.deepEqual(movePenPoint(channel, points, 1, 2.9, 0.7, 4, clip)[1], { at: 2.9, value: 0.7 });
});

test('Ctrl-click insertion and Delete share explicit endpoint rules', () => {
  const channel = penChannelOf(clip, undefined, 'volume', 4)!;
  const points = channel.points as { at: number; value: number }[];
  assert.equal(insertPenPoint(channel, points, 0, -10, 4, clip), null);
  assert.equal(insertPenPoint(channel, points, 3.999, -10, 4, clip), null);
  const added = insertPenPoint(channel, points, 2, -12, 4, clip)!;
  assert.equal(added.length, 3);
  assert.equal(removePenPoint(added, 0), null);
  assert.equal(removePenPoint(added, 2), null);
  assert.deepEqual(removePenPoint(added, 1), points);
});

test('interpolation choices match what each existing model can write', () => {
  const opacity = penChannelOf(clip, undefined, 'opacity', 4)!;
  const volume = penChannelOf({ ...clip, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3, gainDb: 0 }] }, undefined, 'volume', 4)!;
  assert.deepEqual(penEasesOf(opacity), ['linear', 'ease-in', 'ease-out', 'ease-in-out']);
  assert.deepEqual(penEasesOf(volume), ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'hold']);
  assert.equal(setPenEase(opacity.points, 0, 'ease-out')[0]!.ease, 'ease-out');
});

test('volume pen timing honours timeRemap in both directions', () => {
  const timeRemap = { ...makeTimeRemap(8, 2), clipId: 'c' };
  const remapped: ChannelClip = { ...clip, time: [0, 8], at: 10, timeRemap };
  const block = { startMs: 10_000, endMs: 14_000, inMs: 0, trimTo: 8000, sourceDurMs: 8000, timeRemap };
  const channel = penChannelOf(remapped, undefined, 'volume', 4)!;
  assert.ok(Math.abs(penSecondsAtFilmMs(block, remapped, channel, 11_000) - 2) < 1e-6);
  assert.ok(Math.abs(penSecondsAtFilmMs(block, remapped, channel, 12_000) - 4) < 1e-6);
  assert.ok(Math.abs(penFilmMsAtSecond(block, remapped, channel, 2) - 11_000) < 1e-6);
  assert.ok(Math.abs(penFilmMsAtSecond(block, remapped, channel, 4) - 12_000) < 1e-6);
});

test('pen commits reuse volumeCurve and motion.opacity without a second document model', () => {
  const volume = penChannelOf({ ...clip, volume: 1 }, undefined, 'volume', 4)!;
  const volumeWrite = withChannel({ ...clip, volume: 1 }, undefined, { ...volume, points: [
    { at: 0, value: -6, ease: 'ease-in' }, { at: 3.999, value: 0 },
  ] });
  assert.deepEqual(volumeWrite?.clip.volumeCurve, [{ at: 0, gainDb: -6, interp: 'easeIn' }, { at: 3.999, gainDb: 0 }]);

  const opacity = penChannelOf(clip, undefined, 'opacity', 4)!;
  const opacityWrite = withChannel(clip, undefined, { ...opacity, points: [{ at: 0, value: 0 }, { at: 4, value: 1 }] });
  assert.match(opacityWrite?.clip.style ?? '', /animation: c--opacity 4s linear both/);
  assert.match(opacityWrite?.keyframes?.['c--opacity'] ?? '', /opacity: 0/);
  assert.match(opacityWrite?.keyframes?.['c--opacity'] ?? '', /opacity: 1/);
});
