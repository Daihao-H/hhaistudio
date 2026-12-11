import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./ClipCurveOverlay.tsx', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

test('the curve is drawn inside the clip on the clip’s own time and the property’s value', () => {
  assert.match(source, /data-clip-curve-overlay=""/);
  assert.match(source, /viewBox=\{`0 0 \$\{plotW\} \$\{plotH\}`\}/);
  assert.match(source, /penSecondsAtFilmMs\(block, clip, channel, block\.startMs \+ x \/ pxPerMs\)/);
  assert.match(source, /channelValueAt\(shown, at, clip\)/);
  assert.match(source, /penFilmMsAtSecond\(block, clip, channel, at\)/);
  /* opacity 0 at the bottom, 1 at the top; dB uses the channel's own min..max */
  assert.match(source, /const range = channel\.max - channel\.min \|\| 1;/);
  assert.match(source, /\(1 - \(value - channel\.min\) \/ range\) \* plotH/);
});

test('three heights: nothing under 24 px, a line to 40, points and handles from 40', () => {
  assert.match(source, /curveLineVisible\(trackHeight\)/);
  assert.match(source, /if \(!\(pxPerMs > 0\) \|\| !\(width > 0\) \|\| !\(height > 0\) \|\| !curveLineVisible\(trackHeight\)\) return null;/);
  assert.match(source, /const showPoints = curvePointsVisible\(trackHeight\)/);
  assert.match(source, /data-clip-curve-handle=\{side\}/);
  assert.match(timeline, /CURVE_EDIT_TRACK_H/);
  assert.match(timeline, /rowH\(track\) >= CURVE_EDIT_TRACK_H/);
});

test('the pen adds a point on a click, draws a stroke, drags and Alt-deletes', () => {
  assert.match(source, /event\.ctrlKey \|\| event\.metaKey/);
  assert.match(source, /insertPenPoint\(channel, pointsOf\(channel\), at, onLine, durationSec, clip\)/);
  assert.match(source, /kind: 'draw'/);
  assert.match(source, /penStrokePoints\(target, held\.samples, durationSec, clip\)/);
  assert.match(source, /movePenPoint\(channel, held\.before, held\.index/);
  assert.match(source, /if \(event\.altKey\) \{/);
  assert.match(source, /removePenPoint\(before, index\)/);
  assert.match(source, /removePenPoint\(pointsOf\(channel\), selected\.index\)/);
});

test('a bezier handle writes cubic-bezier and Alt breaks it from its partner', () => {
  assert.match(source, /const easeText = \(bezier: Bezier\): string => `cubic-bezier\(\$\{bezier\.map/);
  assert.match(source, /if \(!alt\) \{/);
  assert.match(source, /const mirrored: Bezier = held\.side === 'out'/);
  assert.match(source, /kind: 'handle'/);
});

test('outside the pen the overlay is display only, and only the last picked clip is editable', () => {
  assert.match(source, /pointerEvents: 'none'/);
  assert.match(source, /editable \? channels\.filter\(\(channel\) => channel\.kind !== 'speed'\)\.map/);
  assert.match(timeline, /const curveOwnerId/);
  assert.match(timeline, /block\.id === curveOwnerId/);
  assert.match(timeline, /editable=\{curveEditable\}/);
  assert.match(timeline, /selected\[selected\.length - 1\]/);
});

test('the old strip is gone from the timeline and its tests', () => {
  assert.doesNotMatch(timeline, /PenCurveStrip/);
  assert.doesNotMatch(timeline, /mode === 'pen' \? \(\s*<PenCurveStrip/);
  assert.match(timeline, /import \{ ClipCurveOverlay \}/);
  assert.match(timeline, /<ClipCurveOverlay/);
  assert.doesNotMatch(source, /visibility:\s*hidden/);
});

test('the curves reuse the channel model and the pen commit key', () => {
  assert.match(timeline, /clipCurveChannels\(curveClip, keyframes/);
  assert.match(timeline, /onKeyframeEdit\(block, channel, 'history\.stepPenCurve'\)/);
  assert.match(timeline, /penChannelOf|clipCurveChannels/);
});
