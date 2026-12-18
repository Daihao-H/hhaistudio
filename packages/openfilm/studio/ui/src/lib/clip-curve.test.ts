import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURVE_FULL_TRACK_H, CURVE_MIN_TRACK_H,
  clipCurveChannel, curveLineVisible, curvePointsVisible, curveSampleXs,
} from './clip-curve.ts';
import { TIME_REMAP_SPEED_KEY, type ChannelClip } from './keyframe-model.ts';

const clip: ChannelClip = { id: 'c', src: 'a.mp4', time: [0, 4], at: 0, style: 'opacity: .8' };

test('a row draws no curve under 24 px, a line up to 40, and points from 40', () => {
  assert.equal(CURVE_MIN_TRACK_H, 24);
  assert.equal(CURVE_FULL_TRACK_H, 40);
  assert.equal(curveLineVisible(23), false);
  assert.equal(curveLineVisible(24), true);
  assert.equal(curvePointsVisible(24), false);
  assert.equal(curvePointsVisible(39), false);
  assert.equal(curvePointsVisible(40), true);
});

test('a property with no keyframes still gets a flat line at the value the clip plays at', () => {
  const opacity = clipCurveChannel(clip, undefined, 'opacity', 4);
  assert.ok(opacity);
  assert.equal(opacity.idle, true, 'no keyframes: an idle baseline, not an edited curve');
  assert.equal(opacity.channel.key, 'opacity');
  assert.deepEqual(opacity.channel.points, [{ at: 0, value: 0.8 }, { at: 4, value: 0.8 }]);
  assert.equal(opacity.channel.min, 0);
  assert.equal(opacity.channel.max, 1);

  const volume = clipCurveChannel({ ...clip, volume: 0.5 }, undefined, 'gainDb', 4);
  assert.equal(volume?.idle, true);
  assert.equal(volume?.channel.min, -60);
  assert.equal(volume?.channel.max, 12);
  assert.deepEqual(volume?.channel.points, [{ at: 0, value: -6.020599913279624 }, { at: 3.999, value: -6.020599913279624 }]);

  const moved = clipCurveChannel(clip, undefined, 'translate.x', 4);
  assert.equal(moved?.idle, true);
  assert.deepEqual(moved?.channel.points, [{ at: 0, value: 0 }, { at: 4, value: 0 }]);
  assert.equal(moved?.channel.unit, 'px');
  assert.equal(clipCurveChannel(clip, undefined, 'scale', 4)?.channel.points[0]!.value, 1);
});

test('a keyframed property draws its own channel, not a baseline', () => {
  const keyed: ChannelClip = { ...clip, volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3, gainDb: -6 }] };
  const view = clipCurveChannel(keyed, undefined, 'gainDb', 4);
  assert.equal(view?.idle, false);
  assert.deepEqual(view?.channel.points, [{ at: 0, value: 0 }, { at: 3, value: -6 }]);
});

test('the line spans exactly the clip width: its last sample sits on the right edge', () => {
  /* the clip drawn 673 px wide: the path starts at 0 and ends at 673, not at the last 3-px step before it */
  const xs = curveSampleXs(673, 3);
  assert.equal(xs[0], 0);
  assert.equal(xs.at(-1), 673);
  assert.equal(xs.filter((x) => x === 673).length, 1, 'the right edge is sampled once');
  assert.deepEqual(curveSampleXs(2), [0, 2], 'a clip narrower than the step still gets both edges');
});

test('time remapping is a speed line at the clip’s own speed, never a diagonal', () => {
  const view = clipCurveChannel(clip, undefined, 'timeRemap', 4);
  assert.ok(view);
  assert.equal(view.idle, true, 'no remap yet: one flat line at the speed it plays at');
  assert.equal(view.channel.key, TIME_REMAP_SPEED_KEY);
  assert.equal(view.channel.unit, '%');
  assert.equal(view.channel.min, 0);
  assert.deepEqual(view.channel.points, [{ at: 0, value: 100 }, { at: 4, value: 100 }]);
  /* a 2x clip is still one flat line, at 200%, from its left edge to its right edge */
  const fast = clipCurveChannel({ ...clip, speed: 2 }, undefined, 'timeRemap', 2);
  assert.deepEqual(fast?.channel.points, [{ at: 0, value: 200 }, { at: 2, value: 200 }]);
  assert.equal(fast?.channel.points.at(-1)!.at, 2, 'the line ends where the clip ends');
});

test('a remapped clip’s band reads its stored curve, and the one slot still shows one channel', () => {
  const remapped: ChannelClip = {
    ...clip,
    timeRemap: {
      clipId: 'c', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
      keyframes: [
        { id: 'a', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
        { id: 'b', outTime: 2, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      ],
    },
  };
  const view = clipCurveChannel(remapped, undefined, 'timeRemap', 2);
  assert.equal(view?.idle, false);
  assert.deepEqual(view?.channel.points, [{ at: 0, value: 200 }, { at: 2, value: 200 }]);
  /* asking for another property at the same time returns that property alone: the slot is mutual */
  assert.equal(clipCurveChannel(remapped, undefined, 'opacity', 2)?.channel.key, 'opacity');
});

test('the pan slot: a flat line at the clip’s balance (the centre when it has none), or its panCurve', () => {
  const flat = clipCurveChannel(clip, undefined, 'balance', 4);
  assert.ok(flat);
  assert.equal(flat.idle, true);
  assert.equal(flat.channel.kind, 'pan');
  assert.equal(flat.channel.min, -1);
  assert.equal(flat.channel.max, 1);
  assert.equal(flat.channel.clock, 'source-local', 'a written pan curve runs on the source clock');
  /* the flat line runs to one millisecond before the source ends, as a written curve's points do */
  assert.deepEqual(flat.channel.points, [{ at: 0, value: 0 }, { at: 3.999, value: 0 }]);
  /* a clip panned left draws its own channel, still without keyframes */
  const panned = clipCurveChannel({ ...clip, panner: { balance: -0.4 } }, undefined, 'balance', 4);
  assert.equal(panned?.idle, false);
  assert.deepEqual(panned?.channel.points, [{ at: 0, value: -0.4 }]);
  /* a pan curve draws as a curve, with its own points and the interp of each segment */
  const curved = clipCurveChannel({ ...clip, panCurve: [{ at: 0, value: -1 }, { at: 2, value: 1, interp: 'hold' }] }, undefined, 'balance', 4);
  assert.equal(curved?.idle, false);
  assert.equal(curved?.channel.clock, 'source-local');
  assert.deepEqual(curved?.channel.points, [{ at: 0, value: -1 }, { at: 2, value: 1, ease: 'hold' }]);
});

test('one slot: asking for a different property returns only that property', () => {
  const both: ChannelClip = {
    ...clip,
    volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3, gainDb: -6 }],
    speedCurve: [{ at: 0, speed: 1 }, { at: 4, speed: 2 }],
  };
  assert.equal(clipCurveChannel(both, undefined, 'gainDb', 4)?.channel.key, 'gainDb');
  assert.equal(clipCurveChannel(both, undefined, 'opacity', 4)?.channel.key, 'opacity');
  assert.equal(clipCurveChannel({ ...clip, id: '' }, undefined, 'opacity', 4), null, 'a clip with no id cannot be named');
});
