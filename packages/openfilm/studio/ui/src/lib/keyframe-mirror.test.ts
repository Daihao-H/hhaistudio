import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeTimeRemap } from '../../../../src/time-remap.mjs';
import { volumeChannelOf, timeRemapChannelOf, channelsOf, type ChannelClip } from './keyframe-model.ts';
import { clipWindowOf, flipEase, mirrorChannelPoints, mirrorClipKeyframes, mirrorClipOps } from './keyframe-mirror.ts';

const near = (actual: number | undefined, expected: number, slack = 0.002) => {
  assert.ok(actual != null && Math.abs(actual - expected) <= slack, `${actual} is not ${expected}`);
};

/** A sound clip: two seconds in, four seconds of its source on the film, loudness keyed in it. */
const sound = (): ChannelClip => ({
  id: 'voice',
  at: 2,
  time: [10, 14.5],
  volumeCurve: [
    { at: 0.5, gainDb: -6, interp: 'linear' },
    { at: 3, gainDb: 0, interp: 'easeIn' },
  ],
});

test('the clip window is where its source runs out on the film', () => {
  const window = clipWindowOf(sound());
  assert.ok(window);
  near(window.start, 2);
  near(window.end, 6.5);
});

test('a volume curve is mirrored in time and keeps its values', () => {
  const clip = sound();
  const channel = volumeChannelOf(clip);
  assert.ok(channel);
  const points = mirrorChannelPoints(clip, channel);
  assert.equal(points.length, 2);
  /* 0.5 s into the source and 3 s into it, turned over across the clip: 4 and 1.5 seconds in, in that order */
  near(points[0].at, 1.5);
  assert.equal(points[0].value, 0);
  near(points[1].at, 4);
  assert.equal(points[1].value, -6);
  /* a rule that leaves a point becomes one that arrives at it */
  assert.equal(points[0].ease, 'ease-out');
});

test('mirroring twice gives the keys back, to the millisecond', () => {
  const clip = sound();
  const channel = volumeChannelOf(clip);
  assert.ok(channel);
  const once = mirrorChannelPoints(clip, channel);
  const twice = mirrorChannelPoints(clip, { ...channel, points: once });
  assert.deepEqual(
    twice.map((point) => [point.at, point.value, point.ease]),
    channel.points.map((point) => [point.at, point.value, point.ease]),
  );
});

test('a time remap channel mirrors on the clip clock', () => {
  const clip: ChannelClip = { id: 'shot', at: 1, time: [0, 4], timeRemap: makeTimeRemap(4) };
  const channel = timeRemapChannelOf(clip);
  assert.ok(channel);
  assert.equal(channel.clock, 'clip');
  const points = mirrorChannelPoints(clip, channel);
  assert.equal(points.length, channel.points.length);
  /* the same values at mirrored seconds, in ascending order */
  assert.ok(points.every((point, index) => index === 0 || point.at >= points[index - 1]!.at));
  near(points[0].at, channel.points[0]!.at);
});

test('eases turn over and the ones without a direction stay as they are', () => {
  assert.equal(flipEase('ease-in'), 'ease-out');
  assert.equal(flipEase('ease-out'), 'ease-in');
  assert.equal(flipEase('ease-in-out'), 'ease-in-out');
  assert.equal(flipEase('linear'), 'linear');
  assert.equal(flipEase('hold'), 'hold');
  assert.equal(flipEase(undefined), undefined);
  /* reflected through its own box: (1−x2, 1−y2, 1−x1, 1−y1) */
  assert.equal(flipEase('cubic-bezier(0.1, 0.7, 0.3, 1)'), 'cubic-bezier(0.7, 0, 0.9, 0.3)');
});

test('one clip is one write: the fields it keys, and nothing else', () => {
  const clip = sound();
  const mirror = mirrorClipKeyframes(clip, undefined);
  assert.ok(mirror);
  assert.ok(Array.isArray(mirror.fields.volumeCurve));
  const ops = mirrorClipOps(clip, undefined);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].op, 'props');
  const edits = (ops[0] as { edits: Array<{ clip: string; prop: string }> }).edits;
  assert.equal(edits[0].clip, 'voice');
  assert.equal(edits[0].prop, 'volumeCurve');
});

test('a clip that keys nothing has nothing to reverse', () => {
  const plain: ChannelClip = { id: 'plain', at: 0, time: [0, 3] };
  assert.equal(channelsOf(plain).length, 0);
  assert.equal(mirrorClipKeyframes(plain), null);
  assert.deepEqual(mirrorClipOps(plain), []);
});

test('a stored volume curve is carried out to the clip’s own ends, or the model drops it', () => {
  /* film.html pins a gain curve to the source's first frame and stops it inside the out point: turning one over
     swaps those two ends, so both have to be carried out flat or the write is refused */
  const clip: ChannelClip = {
    id: 'line', at: 0, time: [0, 4],
    volumeCurve: [{ at: 0, gainDb: -6 }, { at: 3, gainDb: 0, interp: 'easeIn' }],
  };
  const mirror = mirrorClipKeyframes(clip);
  const curve = mirror?.fields.volumeCurve as Array<{ at: number; gainDb: number }> | undefined;
  assert.ok(curve, 'the curve is written, not dropped');
  assert.equal(curve[0]!.at, 0, 'a stored curve has to start on the source’s first frame');
  assert.equal(curve[0]!.gainDb, 0, 'it starts where the old curve ended');
  assert.equal(curve.at(-1)!.gainDb, -6, 'and it ends where the old curve started');
  assert.ok(curve.at(-1)!.at < 4, `it stops inside the clip: ${curve.at(-1)!.at}`);
});
