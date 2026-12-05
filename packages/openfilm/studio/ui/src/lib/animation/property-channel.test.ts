/*
 * The editable channel is the arithmetic behind a curve editor and a keyframe lane: one value at a second, and the
 * edits that move, trim, copy and paste points without touching the clip that holds them.
 *
 * The easing checks pin the segment shape rather than re-deriving it: a symmetric bezier lands at the midpoint, and a
 * named `ease-in` keeps the CSS curve's fraction (the one `effects/keyframes.ts` samples).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EditableChannel, createChannel, type ChannelInit } from './property-channel.ts';
import {
  bezierEasing, presetEasing, HOLD_EASING, LINEAR_EASING,
  type PropertyChannel, type PropertyKeyframePoint,
} from './types.ts';

const channel = <V,>(
  keyframes: readonly PropertyKeyframePoint<V>[],
  extra: Omit<ChannelInit<V>, 'prop' | 'keyframes'> = {},
) => createChannel<V>({ prop: 'scale', keyframes, ...extra });

/** The curve solvers work to 1e-6, so a sampled value is compared to that, not to the last bit. */
const near = (actual: number, expected: number, message?: string): void =>
  assert.ok(Math.abs(actual - expected) < 1e-6, message ?? `${actual} is not ${expected}`);

/* 4 s of source, from its 2nd second, at 2x, starting 10 s into the film: source 2 s = clip 0 s = film 10 s */
const clip = { id: 'open', at: 10, time: [2, 6], speed: 2 };

test('linear channels hold at the ends and mix in between', () => {
  const scale = channel([{ t: 0, value: 1, easing: LINEAR_EASING }, { t: 2, value: 3, easing: LINEAR_EASING }]);
  assert.equal(scale.valueAt(-1), 1, 'before the first point the first value shows');
  assert.equal(scale.valueAt(0), 1);
  near(scale.valueAt(0.5), 1.5);
  near(scale.valueAt(1), 2);
  assert.equal(scale.valueAt(2), 3);
  assert.equal(scale.valueAt(5), 3, 'after the last point the last value holds');
  assert.equal(scale.valueAt(Number.NaN), 1, 'a non-finite second reads as the first point');
});

test('a hold segment keeps the left value until the next point', () => {
  const opacity = channel([{ t: 0, value: 1, easing: HOLD_EASING }, { t: 2, value: 0, easing: LINEAR_EASING }]);
  assert.equal(opacity.valueAt(0.5), 1);
  assert.equal(opacity.valueAt(1.999), 1);
  assert.equal(opacity.valueAt(2), 0, 'the next point is where the step lands');
});

test('a named ease-in segment keeps the CSS curve, not a straight line', () => {
  const opacity = channel([
    { t: 0, value: 0, easing: presetEasing('ease-in') },
    { t: 2, value: 10, easing: LINEAR_EASING },
  ]);
  assert.equal(opacity.valueAt(1), 3.1535681250589302);
});

test('a bezier segment uses the left out handle and the right in handle', () => {
  const scale = channel([
    { t: 0, value: 0, easing: bezierEasing({ dx: 0, dy: 0 }, { dx: 0.2, dy: 0 }) },
    { t: 2, value: 10, easing: bezierEasing({ dx: 0.8, dy: 1 }, { dx: 0.8, dy: 1 }) },
  ]);
  /* (0.2, 0) → (0.8, 1) is point-symmetric, so its halfway progress is exactly half the value */
  near(scale.valueAt(1), 5);
  /* a bezier ease-in facing a linear end finishes at (1, 1), the CSS shape of `ease-in` */
  const oneSided = channel([
    { t: 0, value: 0, easing: bezierEasing({ dx: 0.42, dy: 0 }, { dx: 0.42, dy: 0 }) },
    { t: 2, value: 10, easing: LINEAR_EASING },
  ]);
  near(oneSided.valueAt(1), 3.1535681250589302);
});

test('the channel converts its own seconds to film seconds through the clip', () => {
  const scale = channel([{ t: 0, value: 1, easing: LINEAR_EASING }, { t: 2, value: 2, easing: LINEAR_EASING }], { clip, clock: 'clip' });
  assert.equal(scale.toFilm(0), 10, 'the clip starts 10 s into the film');
  assert.equal(scale.toFilm(1), 11);
  assert.equal(scale.fromFilm(11), 1);
  assert.deepEqual(scale.pointsOnFilm().map((point) => point.t), [10, 12]);
  /* a channel on the source clock goes through the trim and the speed too */
  const source = channel([{ t: 2, value: 1, easing: LINEAR_EASING }, { t: 4, value: 2, easing: LINEAR_EASING }], { clip, clock: 'source' });
  assert.equal(source.toFilm(2), 10);
  assert.equal(source.toFilm(4), 11);
  assert.equal(source.fromFilm(11), 4);
  /* without a clip there is nothing to convert */
  assert.equal(channel([{ t: 1, value: 1, easing: LINEAR_EASING }]).toFilm(1), 1);
});

test('shift moves every point and drops the ones before the channel starts', () => {
  const input = [{ t: 0, value: 1, easing: LINEAR_EASING }, { t: 1, value: 2, easing: LINEAR_EASING }, { t: 2, value: 3, easing: LINEAR_EASING }];
  const scale = channel(input);
  scale.shift(1);
  assert.deepEqual(scale.keyframes.map((point) => point.t), [1, 2, 3]);
  scale.shift(-1);
  assert.deepEqual(scale.keyframes.map((point) => point.t), [0, 1, 2], 'the point pushed to the first frame stays');
  scale.shift(-0.5);
  assert.deepEqual(scale.keyframes.map((point) => point.t), [0.5, 1.5], 'a point before the start is dropped, not clamped');
  scale.shift(Number.NaN);
  scale.shift(0);
  assert.deepEqual(scale.keyframes.map((point) => point.t), [0.5, 1.5], 'a zero or non-finite shift changes nothing');
  assert.deepEqual(input.map((point) => point.t), [0, 1, 2], 'the caller\'s array is never written');
});

test('trim keeps the window and adds an edge point at each end', () => {
  const scale = channel([
    { t: 0, value: 0, easing: LINEAR_EASING },
    { t: 1, value: 10, easing: LINEAR_EASING },
    { t: 2, value: 20, easing: LINEAR_EASING },
  ]);
  scale.trim(0.5, 1.5);
  assert.deepEqual(scale.keyframes.map((point) => point.t), [0.5, 1, 1.5]);
  const values = scale.keyframes.map((point) => point.value);
  near(values[0]!, 5);
  near(values[1]!, 10);
  near(values[2]!, 15);
  /* a hold edge keeps the value that was on screen there */
  const opacity = channel([{ t: 0, value: 0, easing: HOLD_EASING }, { t: 2, value: 10, easing: LINEAR_EASING }]);
  opacity.trim(0.5, 1.5);
  assert.deepEqual(opacity.keyframes.map((point) => point.value), [0, 0]);
  assert.equal(opacity.keyframes[0]!.easing, HOLD_EASING);
  /* a window that is not a window is a no-op */
  opacity.trim(2, 1);
  opacity.trim(Number.NaN, 1);
  assert.deepEqual(opacity.keyframes.map((point) => point.t), [0.5, 1.5]);
});

test('clone shares nothing mutable with its source', () => {
  const scale = channel([
    { t: 0, value: { n: 1 }, easing: bezierEasing({ dx: 0.2, dy: 0 }, { dx: 0.8, dy: 1 }) },
    { t: 1, value: { n: 2 }, easing: LINEAR_EASING },
  ]);
  const copy = scale.clone();
  assert.deepEqual(copy.keyframes.map((point) => point.t), [0, 1]);
  copy.keyframes[0]!.value.n = 99;
  const handle = copy.keyframes[0]!.easing;
  if (handle.kind === 'bezier') handle.out.dx = 0.9;
  copy.enabled = false;
  copy.keyframes.push({ t: 2, value: { n: 3 }, easing: LINEAR_EASING });
  assert.equal((scale.keyframes[0]!.value as { n: number }).n, 1);
  assert.deepEqual(scale.keyframes[0]!.easing.kind === 'bezier' ? scale.keyframes[0]!.easing.out : null, { dx: 0.8, dy: 1 });
  assert.equal(scale.enabled, true);
  assert.equal(scale.keyframes.length, 2);
});

test('pasteAt pins the block to the drop point, or shifts it when not pinned', () => {
  const source = channel([
    { t: 1, value: 10, easing: HOLD_EASING },
    { t: 3, value: 30, easing: LINEAR_EASING },
  ]);
  const pinned = channel([{ t: 0, value: 1, easing: LINEAR_EASING }]);
  pinned.pasteAt(5, source, { pinToClip: true });
  assert.deepEqual(pinned.keyframes.map((point) => point.t), [5, 7], 'the copied block starts at the drop point');
  assert.deepEqual(pinned.keyframes.map((point) => point.value), [10, 30]);
  assert.equal(pinned.keyframes[0]!.easing.kind, 'hold', 'the copied easing comes with the points');

  const shifted = channel([{ t: 0, value: 1, easing: LINEAR_EASING }]);
  shifted.pasteAt(5, source, { pinToClip: false });
  assert.deepEqual(shifted.keyframes.map((point) => point.t), [6, 8], 'unpinned keeps the block\'s own spacing from `at`');

  /* an empty source changes nothing, and a non-finite drop point is refused */
  const kept = channel([{ t: 0, value: 1, easing: LINEAR_EASING }]);
  kept.pasteAt(5, channel<number>([]), { pinToClip: true });
  kept.pasteAt(Number.NaN, source, { pinToClip: true });
  assert.deepEqual(kept.keyframes.map((point) => point.t), [0]);

  /* a second paste is the same curve, and it replaces instead of stacking */
  const twice = channel([]);
  twice.pasteAt(5, source, { pinToClip: true });
  const once = twice.clone();
  twice.pasteAt(5, source, { pinToClip: true });
  assert.deepEqual(twice.keyframes, once.keyframes);
});

test('a paste copies object values, so a later edit on either side stays its own', () => {
  const source = channel([{ t: 0, value: { n: 1 }, easing: LINEAR_EASING }, { t: 1, value: { n: 2 }, easing: LINEAR_EASING }]);
  const target: PropertyChannel<{ n: number }> = new EditableChannel<{ n: number }>({ prop: 'translate.x' });
  target.pasteAt(0, source, { pinToClip: true });
  source.keyframes[0]!.value.n = 99;
  assert.equal(target.keyframes[0]!.value.n, 1);
  target.keyframes[1]!.value.n = 7;
  assert.equal(source.keyframes[1]!.value.n, 2);
});

test('a fresh channel is enabled and an empty one has no value', () => {
  const empty = channel<number>([]);
  assert.equal(empty.enabled, true);
  assert.equal(empty.valueAt(1), undefined);
  empty.enabled = false;
  assert.equal(empty.keyframes.length, 0, 'the switch is not the points');
});

test('the animation switch keeps every point, so switching back on restores the same curve', () => {
  const points = [
    { t: 0, value: 1, easing: presetEasing('ease-in') },
    { t: 1.5, value: 3, easing: LINEAR_EASING },
  ];
  const scale = channel([...points]);
  const before = scale.snapshot();
  scale.setEnabled(false);
  assert.equal(scale.enabled, false);
  assert.equal(scale.keyframes.length, 2, 'off keeps the frames');
  assert.deepEqual(scale.keyframes.map((point) => point.t), [0, 1.5]);
  assert.equal(scale.valueAt(0.75), scale.clone().valueAt(0.75), 'the curve is still readable while off');
  scale.setEnabled(true);
  assert.equal(scale.enabled, true);
  assert.deepEqual(scale.snapshot(), before);
});

test('a clear is its own operation: it hands back a snapshot one restore puts back exactly', () => {
  const scale = channel<{ n: number }>([
    { t: 0, value: { n: 1 }, easing: bezierEasing({ dx: 0.2, dy: 0 }, { dx: 0.8, dy: 1 }) },
    { t: 2, value: { n: 2 }, easing: LINEAR_EASING },
  ], { enabled: false });
  const snapshot = scale.clear();
  assert.equal(scale.keyframes.length, 0, 'every frame is gone');
  assert.equal(scale.enabled, false, 'a clear is not a switch: the animation stays off');
  assert.equal(snapshot.enabled, false);
  assert.deepEqual(snapshot.keyframes.map((point) => point.t), [0, 2], 'the snapshot holds what the clear took');

  /* the snapshot is a copy: changing the channel afterwards cannot change what undo will put back */
  scale.keyframes.push({ t: 5, value: { n: 9 }, easing: LINEAR_EASING });
  scale.restore(snapshot);
  assert.deepEqual(scale.keyframes.map((point) => point.t), [0, 2]);
  assert.deepEqual(scale.keyframes.map((point) => (point.value as { n: number }).n), [1, 2]);
  assert.equal(scale.keyframes[0]!.easing.kind, 'bezier');
  assert.equal(scale.enabled, false);
  assert.deepEqual(scale.valueAt(2), scale.clone().valueAt(2));
  /* a clear of an empty channel changes nothing and still answers with a snapshot */
  const empty = channel<number>([]);
  assert.deepEqual(empty.clear(), { enabled: true, keyframes: [] });
});
