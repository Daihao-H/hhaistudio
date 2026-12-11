import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURVE_EDIT_TRACK_H, CURVE_FULL_TRACK_H, CURVE_MIN_TRACK_H,
  clipCurveChannels, curveLineVisible, curvePointsVisible,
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

test('outside the pen a clip shows only the curves it already has', () => {
  assert.deepEqual(clipCurveChannels(clip, undefined, 4, null), []);
  const withCurves: ChannelClip = {
    ...clip,
    volumeCurve: [{ at: 0, gainDb: 0 }, { at: 3, gainDb: -6 }],
    speedCurve: [{ at: 0, speed: 1 }, { at: 4, speed: 2 }],
  };
  assert.deepEqual(clipCurveChannels(withCurves, undefined, 4, null).map((channel) => channel.key), ['gainDb', 'speed']);
});

test('the pen gets a flat channel to click, at the values the clip plays at', () => {
  const opacity = clipCurveChannels(clip, undefined, 4, ['opacity']);
  assert.equal(opacity.length, 1);
  assert.equal(opacity[0]!.key, 'opacity');
  assert.deepEqual(opacity[0]!.points, [{ at: 0, value: 0.8 }, { at: 4, value: 0.8 }]);
  assert.equal(opacity[0]!.min, 0);
  assert.equal(opacity[0]!.max, 1);

  const volume = clipCurveChannels({ ...clip, volume: 0.5 }, undefined, 4, ['volume']);
  assert.equal(volume[0]!.key, 'gainDb');
  assert.equal(volume[0]!.min, -60);
  assert.equal(volume[0]!.max, 12);
});

test('a clip with picture and sound gets both pen channels, and its speed curve stays a display', () => {
  const both: ChannelClip = { ...clip, speedCurve: [{ at: 0, speed: 1 }, { at: 4, speed: 2 }] };
  assert.deepEqual(clipCurveChannels(both, undefined, 4, ['opacity', 'volume']).map((channel) => channel.key), ['opacity', 'gainDb', 'speed']);
});
