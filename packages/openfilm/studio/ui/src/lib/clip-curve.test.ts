import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURVE_EDIT_TRACK_H, CURVE_FULL_TRACK_H, CURVE_MIN_TRACK_H,
  clipCurveChannel, curveLineVisible, curvePointsVisible,
} from './clip-curve.ts';
import type { ChannelClip } from './keyframe-model.ts';

const clip: ChannelClip = { id: 'c', src: 'a.mp4', time: [0, 4], at: 0, style: 'opacity: .8' };

test('a row draws no curve under 24 px, a line up to 40, and points from 40', () => {
  assert.equal(CURVE_MIN_TRACK_H, 24);
  assert.equal(CURVE_FULL_TRACK_H, 40);
  assert.equal(CURVE_EDIT_TRACK_H, 40);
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
