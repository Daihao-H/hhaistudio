import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BEND_MAX, bendOfEase, bendPenSegment, bezierOfBend, dragPenPoint, insertPenPoint, normalizePenPoints,
  PEN_CURVE_EASES, penChannelOf, penCurveEnd, penFilmMsAtSecond, penSecondsAtFilmMs, penStrokePoints, removePenPoint,
  setPenEase, shiftPenPoints,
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
  assert.equal(dragPenPoint(channel, points, 0, 2, 0.2, 4, clip).points[0]!.at, 0);
  assert.equal(dragPenPoint(channel, points, 2, 1, 0.2, 4, clip).points[2]!.at, 4);
  assert.deepEqual(dragPenPoint(channel, points, 1, 2.9, 0.7, 4, clip).points[1], { at: 2.9, value: 0.7 });
});

test('a point dragged onto a neighbour replaces it, and the curve loses one point', () => {
  const channel = penChannelOf(clip, undefined, 'opacity', 4)!;
  const points = [{ at: 0, value: 1 }, { at: 1, value: 0.5 }, { at: 3, value: 0 }];
  const ontoNext = dragPenPoint(channel, points, 1, 3, 0.25, 4, clip);
  assert.deepEqual(ontoNext.points, [{ at: 0, value: 1 }, { at: 3, value: 0.25 }]);
  assert.equal(ontoNext.index, 1, 'the dragged point keeps the neighbour’s time and index');
  const ontoPrev = dragPenPoint(channel, points, 1, -1, 0.75, 4, clip);
  assert.deepEqual(ontoPrev.points, [{ at: 0, value: 0.75 }, { at: 3, value: 0 }]);
  assert.equal(ontoPrev.index, 0);
});

test('moving the whole curve shifts every value and never changes the point count', () => {
  const channel = penChannelOf(clip, undefined, 'opacity', 4)!;
  const points = [{ at: 0, value: 0.2 }, { at: 1, value: 0.6 }, { at: 4, value: 0.9 }];
  const up = shiftPenPoints(channel, points, 0.3);
  assert.equal(up.length, points.length, 'the same points, moved together');
  assert.deepEqual(up.map((point) => Math.round(point.value * 100) / 100), [0.5, 0.9, 1], 'clamped to the channel’s top');
  assert.deepEqual(up.map((point) => point.at), [0, 1, 4], 'times stay put');
  assert.deepEqual(shiftPenPoints(channel, points, -0.5).map((point) => Math.round(point.value * 100) / 100), [0, 0.1, 0.4]);
});

test('the idle baseline moves as one flat static value', () => {
  const channel = penChannelOf(clip, undefined, 'opacity', 4)!;
  const moved = shiftPenPoints(channel, channel.points, 0.1);
  assert.deepEqual(moved, [{ at: 0, value: 0.9 }, { at: 4, value: 0.9 }]);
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

test('interpolation choices are linear, smooth or a step; handles live in the time-remap view', () => {
  const opacity = penChannelOf(clip, undefined, 'opacity', 4)!;
  assert.deepEqual(PEN_CURVE_EASES, ['linear', 'ease-in-out', 'hold']);
  assert.equal(setPenEase(opacity.points, 0, 'ease-in-out')[0]!.ease, 'ease-in-out');
  assert.equal(setPenEase(opacity.points, 1, 'hold')[1]!.ease, 'hold');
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

/* FL's segment knob: the curve between two points is bent as one S, and where the model only names its curves the bend
   becomes the nearest name (the mix reads those names in ffmpeg too). */
test('a bend is one curve through the middle of its segment, and it round-trips', () => {
  const points = [{ at: 0, value: 0 }, { at: 2, value: 1 }];
  assert.equal(bezierOfBend(0.5), 'cubic-bezier(0.25, 0.5, 0.75, 0.5)');
  /* up: the curve gets there early — the middle of the bezier is 3/4 of its handle height, plus 1/8 */
  const up = bendPenSegment(points, 0, 0.8, 'bezier');
  assert.equal(up[0]!.ease, 'cubic-bezier(0.25, 0.9, 0.75, 0.9)');
  assert.equal(bendOfEase(up[0]!.ease), 0.8);
  /* the points themselves are untouched: one curve, two keyframes */
  assert.deepEqual(up.map((point) => [point.at, point.value]), [[0, 0], [2, 1]]);
  /* down: it waits, then catches up */
  assert.equal(bendPenSegment(points, 0, 0.2, 'bezier')[0]!.ease, 'cubic-bezier(0.25, 0.1, 0.75, 0.1)');
  /* back at the middle the rule is gone, not written as a straight one */
  assert.deepEqual(bendPenSegment(points, 0, 0.5, 'bezier'), [{ at: 0, value: 0 }, { at: 2, value: 1 }]);
  /* the bend cannot fold the curve back on itself */
  assert.equal(bendOfEase(bendPenSegment(points, 0, 9, 'bezier')[0]!.ease), BEND_MAX);
  /* a picture's opacity carries the same curve into film.html, where the preview and an export read it */
  const opacity = penChannelOf({ ...clip, style: 'opacity: 1' }, undefined, 'opacity', 4)!;
  const bent = bendPenSegment([{ at: 0, value: 0 }, { at: 4, value: 1 }], 0, 0.8, 'bezier');
  const write = withChannel({ ...clip, style: 'opacity: 1' }, undefined, { ...opacity, points: bent });
  assert.match(write?.keyframes?.['c--opacity'] ?? '', /animation-timing-function: cubic-bezier\(0\.25, 0\.9, 0\.75, 0\.9\)/);
});

test('a bend on a volume or pan curve is the nearest rule it can store', () => {
  const points = [{ at: 0, value: -20 }, { at: 4, value: 0 }];
  assert.equal(bendPenSegment(points, 0, 0.85, 'named')[0]!.ease, 'ease-out');
  assert.equal(bendPenSegment(points, 0, 0.15, 'named')[0]!.ease, 'ease-in');
  assert.equal(bendPenSegment(points, 0, 0.52, 'named')[0]!.ease, undefined);
  /* and that name is what the file and the ffmpeg mix read */
  const volume = penChannelOf({ ...clip, volume: 1 }, undefined, 'volume', 4)!;
  const bent = bendPenSegment([{ at: 0, value: -6 }, { at: 3.999, value: 0 }], 0, 0.85, 'named');
  const write = withChannel({ ...clip, volume: 1 }, undefined, { ...volume, points: bent });
  assert.deepEqual(write?.clip.volumeCurve, [{ at: 0, gainDb: -6, interp: 'easeOut' }, { at: 3.999, gainDb: 0 }]);
});