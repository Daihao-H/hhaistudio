import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { withChannel, type KeyframeChannel, type KeyframePoint } from './keyframe-model.ts';
import {
  diamondState, firstVolumePoints, neighbourPoints, pressedPoints, volumeTailBlocked,
} from './param-keyframe.ts';

const motion = readFileSync(new URL('../components/ClipMotionSection.tsx', import.meta.url), 'utf8');
const diamond = readFileSync(new URL('../components/KeyframeDiamond.tsx', import.meta.url), 'utf8');
const inspector = readFileSync(new URL('../components/FilmInspector.tsx', import.meta.url), 'utf8');
const fields = readFileSync(new URL('../components/inspector-fields.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('../components/ProjectView.tsx', import.meta.url), 'utf8');

const transform = (points: KeyframePoint[]): KeyframeChannel => ({
  clipId: 'clip-1', kind: 'transform', key: 'translate.x', label: 'translate x',
  min: -10_000, max: 10_000, unit: 'px', clock: 'clip', points,
});
const volume: KeyframeChannel = {
  clipId: 'clip-1', kind: 'volume', key: 'gainDb', label: 'volume',
  min: -60, max: 12, unit: 'dB', clock: 'source-local', points: [],
};

test('the diamond has three states: no channel, a channel away from the playhead, a point under it', () => {
  assert.equal(diamondState(null, 1), 'none');
  assert.equal(diamondState(transform([]), 1), 'none');
  assert.equal(diamondState(transform([{ at: 2, value: 10 }]), 1), 'some');
  assert.equal(diamondState(transform([{ at: 1, value: 10 }]), 1), 'on');
  /* a frame's rounding is still the same point */
  assert.equal(diamondState(transform([{ at: 1, value: 10 }]), 1.0005), 'on');
});

test('the arrows go to the keyframes on either side of the playhead, and nowhere at the ends', () => {
  const channel = transform([{ at: 0, value: 0 }, { at: 1, value: 5 }, { at: 2, value: 9 }]);
  assert.deepEqual(neighbourPoints(channel, 1.2), { prev: { at: 1, value: 5 }, next: { at: 2, value: 9 } });
  assert.deepEqual(neighbourPoints(channel, 0), { prev: null, next: { at: 1, value: 5 } });
  assert.deepEqual(neighbourPoints(channel, 2), { prev: { at: 1, value: 5 }, next: null });
  assert.deepEqual(neighbourPoints(channel, 1), { prev: { at: 0, value: 0 }, next: { at: 2, value: 9 } });
  assert.deepEqual(neighbourPoints(null, 1), { prev: null, next: null });
});

test('a press makes the channel, adds a point, or takes the point at the playhead away', () => {
  const made = pressedPoints(null, 7, 1.5);
  assert.deepEqual(made, [{ at: 1.5, value: 7 }]);
  assert.deepEqual(pressedPoints(transform([{ at: 0, value: 0 }, { at: 2, value: 2 }]), 7, 1.5), [
    { at: 0, value: 0 }, { at: 1.5, value: 7 }, { at: 2, value: 2 },
  ]);
  assert.deepEqual(pressedPoints(transform([{ at: 0, value: 0 }, { at: 1, value: 5 }, { at: 2, value: 2 }]), 7, 1), [
    { at: 0, value: 0 }, { at: 2, value: 2 },
  ]);
});

test("a volume's first keyframe pins the level at the source start and puts the target at the playhead", () => {
  assert.deepEqual(firstVolumePoints(0.5, -6, 10), [{ at: 0, value: -6 }, { at: 0.5, value: -6 }]);
  /* the playhead on the source's first instant: the target moves a millisecond, the smallest second the curve writes */
  assert.deepEqual(firstVolumePoints(0, -6, 10), [{ at: 0, value: -6 }, { at: 0.001, value: -6 }]);
  /* never at the end the model refuses */
  assert.deepEqual(firstVolumePoints(10, -6, 10), [{ at: 0, value: -6 }, { at: 9.999, value: -6 }]);
});

test("a volume keyframe is off inside the source's last frame", () => {
  assert.equal(volumeTailBlocked(9, 10, 25), false);
  assert.equal(volumeTailBlocked(9.97, 10, 25), true);
  assert.equal(volumeTailBlocked(10, 10, 25), true);
  assert.equal(volumeTailBlocked(12, 10, 25), true);
  /* the rate unknown: a second is the frame */
  assert.equal(volumeTailBlocked(9.5, 10, 0), true);
  /* no source length: nothing can be keyed */
  assert.equal(volumeTailBlocked(0.5, 0, 25), true);
});

test('the model refuses an empty volume curve, so clearing it takes the field away instead', () => {
  const clip = { id: 'clip-1', volumeCurve: [{ at: 0, gainDb: 0 }, { at: 1, gainDb: -3 }] };
  assert.equal(withChannel(clip, undefined, { ...volume, points: [] }), null);
  assert.equal(withChannel(clip, undefined, { ...volume, points: [{ at: 0, value: 0 }] }), null);
  /* the inspector's clear writes the field away: one edit, one undo (ProjectView) */
  assert.match(project, /volumeCurveEdit\(clip\.id, null\)/);
});

test('the five parameter rows end in the diamond, and the field writes the point at the playhead', () => {
  assert.match(inspector, /motionChannels\(clip, keyframes\.keyframes\)/);
  assert.match(inspector, /channelValueAt\(channel, at, clip\)/);
  assert.match(inspector, /<KeyframeDiamond/);
  assert.match(inspector, /'translate\.x', 0, 'translate x'/);
  assert.match(inspector, /'translate\.y', 0, 'translate y'/);
  assert.match(inspector, /diamond\('scale', 1, 'scale'/);
  assert.match(inspector, /'rotate', 0, 'rotate'/);
  assert.match(inspector, /Math\.abs\(point\.at - at\) > 0\.001/);
  assert.match(inspector, /setKeyframeSelection/);
  assert.match(diamond, /<Diamond/);
  assert.match(diamond, /data-param-keyframe=/);
  assert.match(diamond, /commit\(\{ \.\.\.\(channel \?\? empty\), points \}\)/);
});

test('a double-click on a number puts the parameter back to its value', () => {
  assert.match(fields, /onDoubleClick=\{/);
  assert.match(fields, /onReset\(\)/);
  assert.match(inspector, /onReset: \(\) => writeX\(0\)/);
  assert.match(inspector, /onReset: \(\) => writePoint\(scaleChannel, 1\)/);
  assert.match(inspector, /onReset: \(\) => writePoint\(rotateChannel, 0\)/);
});

test("clearing a parameter's animation is a menu entry that asks first and writes through the same undo", () => {
  assert.match(diamond, /param-keyframe-clear/);
  assert.match(diamond, /onSelect: \(\) => setAsking\(true\)/);
  assert.match(diamond, /<ConfirmDialog/);
  assert.match(diamond, /onClear\?\.\(\)/);
  assert.match(inspector, /onClear: \(\) => keyframes\.commit\(loc, \{ \.\.\.channel, points: \[\] \}\)/);
});

test('the animation switch is in the right-click menu, not a second icon on the row', () => {
  assert.match(diamond, /param-keyframe-switch/);
  assert.match(diamond, /<Power/);
  assert.match(diamond, /opacity-30/);
  assert.match(inspector, /onToggle: \(\) => keyframes\.commit\(loc, \{ \.\.\.channel, enabled: channel\.enabled === false \}\)/);
});

test('the motion section keeps its preset cards and duration, without the duplicate transform fields', () => {
  assert.doesNotMatch(motion, /NumField/);
  assert.doesNotMatch(motion, /data-transform-keyframe=/);
  assert.match(motion, /SliderField/);
  assert.match(motion, /data-motion-card=/);
});

test('ProjectView supplies the parameter diamond host: the clip, the film keyframes, the playhead, one write', () => {
  assert.match(project, /keyframes: film\.film\?\.keyframes/);
  assert.match(project, /filmSeconds: timeMs \/ 1000/);
  assert.match(project, /keyframeCommitRef\.current\(block, channel\)/);
  assert.match(project, /paramKeyframes=\{paramKeyframes\}/);
  assert.match(project, /keyframeClip: \(loc\) =>/);
  assert.match(project, /commitKeyframe: \(loc, channel\) =>/);
  /* a cleared animation leaves no declarations: the write removes the attribute instead of sending "" */
  assert.match(project, /prop === 'style' && value === '' \? null : value/);
});
