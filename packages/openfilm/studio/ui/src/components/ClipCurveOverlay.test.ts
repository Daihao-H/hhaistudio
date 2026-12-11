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

test('three heights: nothing under 24 px, a line to 40, points from 40', () => {
  assert.match(source, /curveLineVisible\(trackHeight\)/);
  assert.match(source, /if \(!\(pxPerMs > 0\) \|\| !\(width > 0\) \|\| !\(height > 0\) \|\| !curveLineVisible\(trackHeight\)\) return null;/);
  assert.match(source, /const showPoints = curvePointsVisible\(trackHeight\) && !idle;/);
  assert.match(timeline, /CURVE_EDIT_TRACK_H/);
  assert.match(timeline, /rowH\(track\) >= CURVE_EDIT_TRACK_H/);
});

test('a property with no keyframes is a draggable idle baseline, and shows no points', () => {
  assert.match(source, /data-clip-curve-idle=\{idle \? '' : undefined\}/);
  assert.match(source, /stroke=\{idle \? 'var\(--tl-curve-idle\)' : colorOf\(channel\.key\)\}/);
  assert.match(timeline, /curveView\.idle/);
  assert.match(timeline, /clipCurveChannel\(curveClip, keyframes, clipCurveKey/);
  assert.match(source, /!idle/);
});

test('the pen adds a point on Ctrl-click, ⇧-draws a stroke, drags and Alt-deletes', () => {
  assert.match(source, /event\.ctrlKey \|\| event\.metaKey/);
  assert.match(source, /insertPenPoint\(channel, points, at, onLine, durationSec, clip\)/);
  assert.match(source, /kind: 'draw'/);
  assert.match(source, /penStrokePoints\(channel, held\.samples, durationSec, clip\)/);
  assert.match(source, /event\.shiftKey/);
  assert.match(source, /dragPenPoint\(channel, held\.before, held\.index, at, valueAtY\(point\.y\)/);
  assert.match(source, /if \(event\.altKey\) \{/);
  assert.match(source, /removePenPoint\(before, index\)/);
  assert.match(source, /removePenPoint\(points, selected\)/);
});

test('a plain drag on the line moves the whole curve, point count unchanged', () => {
  assert.match(source, /kind: 'shift'/);
  assert.match(source, /shiftPenPoints\(channel, held\.before, valueAtY\(point\.y\) - held\.baseline\)/);
  assert.match(source, /JSON\.stringify\(next\) !== JSON\.stringify\(held\.before\)/);
});

test('a dragged keyframe snaps to frames and replaces the point it lands on', () => {
  assert.match(source, /snapToFrame\(filmMsAtX\(x\), fps\)/);
  assert.match(source, /held\.index = moved\.index/);
  assert.match(source, /dragPenPoint/);
});

test('hovering a keyframe says its time, parameter and value', () => {
  assert.match(source, /timeText\(point\.at\)[\s\S]*?labelOf\(\)[\s\S]*?valueText\(point\.value\)/);
  assert.match(source, /const timeText = \(at: number\): string => `\$\{at\.toFixed\(2\)\}s`;/);
});

test('interpolation is linear, smooth or a step; bezier handles are not drawn here', () => {
  assert.doesNotMatch(source, /data-clip-curve-handle/);
  assert.doesNotMatch(source, /startHandle/);
  assert.match(source, /PEN_CURVE_EASES\.map/);
  assert.match(source, /'timeline\.curve\.easeSmooth'/);
  assert.match(source, /'timeline\.curve\.easeHold'/);
});

test('outside the pen the overlay is display only, and only the last picked clip is editable', () => {
  assert.match(source, /pointerEvents: 'none'/);
  assert.match(source, /\{editable \? \(\s*<path/);
  assert.match(timeline, /const curveOwnerId/);
  assert.match(timeline, /const curvePen = mode === 'pen'/);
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

test('the clip menu shows one keyframe property at a time and remembers it per clip', () => {
  assert.match(timeline, /id: 'show-clip-curves'/);
  assert.match(timeline, /checked: shown === choice\.id/);
  assert.match(timeline, /writeClipCurveChannel\(clipId, shown === choice\.id \? null : choice\.id\)/);
  assert.match(timeline, /prefs\.clipCurveChannels\[clipId\]/);
  assert.match(timeline, /const clipCurveKey: ClipCurveKey \| null/);
});

test('the curves reuse the channel model and the pen commit key', () => {
  assert.match(timeline, /clipCurveChannel\(curveClip, keyframes, clipCurveKey/);
  assert.match(timeline, /onKeyframeEdit\(block, channel, 'history\.stepPenCurve'\)/);
  assert.match(timeline, /clipCurveChannel|penChannelOf/);
});
