import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CURVE_EDGE_INSET, curveValueAtY, curveYOfValue } from '../lib/clip-curve.ts';
import { DEFAULT_CURVE_COLORS } from '../lib/curve-colors.ts';

const source = readFileSync(new URL('./ClipCurveOverlay.tsx', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

test('the curve is drawn inside the clip on the clip’s own time and the property’s value', () => {
  assert.match(source, /data-clip-curve-overlay=""/);
  assert.match(source, /viewBox=\{`0 0 \$\{plotW\} \$\{plotH\}`\}/);
  assert.match(source, /penSecondsAtFilmMs\(block, clip, channel, block\.startMs \+ x \/ pxPerMs\)/);
  assert.match(source, /channelValueAt\(shown, at, clip\)/);
  assert.match(source, /penFilmMsAtSecond\(block, clip, channel, at\)/);
  /* a view inset at both ends, so a value at the channel's end is not half clipped by the clip's edge; the reading is
     the one the timeline's own right-press uses (lib/clip-curve) */
  assert.match(source, /const EDGE_INSET = CURVE_EDGE_INSET;/);
  assert.match(source, /const yOfValue = \(value: number\): number => curveYOfValue\(value, plotH, channel\.min, channel\.max\);/);
  assert.match(source, /const valueAtY = \(y: number\): number => curveValueAtY\(y, plotH, channel\.min, channel\.max\);/);
});

test('a press y reads the value under it: top is the channel end, bottom its other end, the middle halfway', () => {
  assert.equal(CURVE_EDGE_INSET, 4);
  /* opacity 0..1 in a 60 px plot: the inset keeps the ends inside the clip, the middle is the middle */
  assert.equal(curveValueAtY(0, 60, 0, 1), 1);
  assert.equal(curveValueAtY(4, 60, 0, 1), 1);
  assert.equal(curveValueAtY(56, 60, 0, 1), 0);
  assert.equal(curveValueAtY(60, 60, 0, 1), 0);
  assert.ok(Math.abs(curveValueAtY(30, 60, 0, 1) - 0.5) < 1e-9, 'halfway down is half the value');
  /* and back: the drawing of a value is the inverse of that reading */
  for (const value of [0, 0.2, 0.5, 0.75, 1]) {
    assert.ok(Math.abs(curveValueAtY(curveYOfValue(value, 60, 0, 1), 60, 0, 1) - value) < 1e-9, `${value} round-trips`);
  }
  /* a dB channel reads on its own scale, not 0..1 */
  assert.equal(curveValueAtY(4, 44, -48, 12), 12);
  assert.equal(curveValueAtY(40, 44, -48, 12), -48);
});

test('selection reveals editable points without resizing the track', () => {
  assert.match(source, /curveLineVisible\(trackHeight\)/);
  assert.match(source, /if \(!\(pxPerMs > 0\) \|\| !\(width > 0\) \|\| !\(height > 0\) \|\| !curveLineVisible\(trackHeight\)\) return null;/);
  assert.match(source, /curvePointsVisible\(trackHeight\) \|\| editable/);
  assert.doesNotMatch(timeline, /CURVE_EDIT_TRACK_H/);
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
  assert.match(source, /shiftPenPoints\(channel, held\.before/);
  assert.match(source, /event\.shiftKey \? 0\.1 : 1/);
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

test('interpolation is linear, smooth or a step; per-point bezier handles are not drawn here', () => {
  assert.doesNotMatch(source, /startHandle/);
  assert.match(source, /PEN_CURVE_EASES\.map/);
  assert.match(source, /'timeline\.curve\.easeSmooth'/);
  assert.match(source, /'timeline\.curve\.easeHold'/);
});

/* 2026-12-21: no dot sits between two keyframes any more. Hovering the line between them shows an up/down arrow, and
   dragging it bends that whole segment into one curve — the keyframes keep their times and values, nothing is added. */
test('hovering between two keyframes shows the bend arrow, and dragging bends that segment', () => {
  assert.match(source, /data-clip-curve-bend=\{bend\.index\}/);
  assert.match(source, /data-clip-curve-bend-hit=""/);
  assert.match(source, /cursor: 'ns-resize'/);
  assert.match(source, /onPointerEnter=\{\(\) => setHoverBend\(bend\.index\)\}/);
  /* the arrow is drawn only under the pointer, and it is an arrow, not a circle */
  assert.match(source, /\{hot \? \(/);
  assert.match(source, /const hot = hoverBend === bend\.index;/);
  assert.doesNotMatch(source, /cy=\{bend\.y\} r=\{4\}/, 'the old knob circle is gone');
  /* the zone spans the segment, stopping short of both keyframes' own grab discs */
  assert.match(source, /const bends: \{ index: number; x: number; y: number; fraction: number; left: number; right: number \}\[\] = \[\];/);
  assert.match(source, /const fromX = xOfAt\(a\.at\) \+ HIT \+ 2;/);
  assert.match(source, /const toX = xOfAt\(b\.at\) - HIT - 2;/);
  /* dragging writes one rule on the left point: a bezier where the model has its own, the nearest name for volume/pan */
  assert.match(source, /kind: 'bend'/);
  assert.match(source, /const bend = channel\.kind === 'volume' \|\| channel\.kind === 'pan' \? 'named' : 'bezier';/);
  assert.match(source, /bendPenSegment\(held\.before, held\.index, fraction, bend\)/);
  assert.match(source, /const fraction = clamp\(held\.fraction - \(point\.y - held\.from\) \/ plotSpan, BEND_MIN \+ 0\.001, BEND_MAX - 0\.001\);/);
});

test('no curve is drawn until the clip menu asks for one', () => {
  assert.match(timeline, /const clipCurveKey: ClipCurveKey \| null = !floating \? preferred \?\? null : null;/);
  assert.doesNotMatch(timeline, /penDefault/);
  assert.doesNotMatch(timeline, /defaultKey/);
  assert.match(timeline, /const shown = prefs\.clipCurveChannels\[clipId\] \?\? null;/);
  assert.doesNotMatch(timeline, /visual \? 'opacity' : audible \? 'gainDb' : null/);
});

test('a narrow line accepts plain drags and Ctrl/⌘-clicks in select mode', () => {
  assert.match(source, /pointerEvents: 'none'/);
  assert.match(source, /\{editable \? \(\s*<path/);
  /* in the select tool an unmodified press on the line falls through to the clip (move, trim, fade, volume) */
  assert.doesNotMatch(source, /if \(!penTool\) return;/);
  assert.match(source, /for \(const x of curveSampleXs\(plotW, SAMPLE_PX\)\)/);
  assert.match(timeline, /const curveActive = block\.id === curveOwnerId/);
  assert.match(timeline, /block\.id === curveOwnerId/);
  assert.match(timeline, /editable=\{curveEditable\}/);
  assert.match(timeline, /penTool=\{false\}/);
  assert.match(timeline, /selected\[selected\.length - 1\]/);
});

test('the old strip is gone from the timeline and its tests', () => {
  assert.doesNotMatch(timeline, /PenCurveStrip/);
  assert.match(timeline, /import \{ ClipCurveOverlay \}/);
  assert.match(timeline, /<ClipCurveOverlay/);
  assert.doesNotMatch(source, /visibility:\s*hidden/);
});

test('the clip menu shows one keyframe property at a time and remembers it per clip', () => {
  assert.match(timeline, /id: 'show-clip-curves'/);
  assert.match(timeline, /checked: shown === key/);
  assert.match(timeline, /writeClipCurveChannel\(clipId, shown === key \? null : key\)/);
  assert.match(timeline, /prefs\.clipCurveChannels\[clipId\]/);
  assert.match(timeline, /const clipCurveKey: ClipCurveKey \| null/);
});

test('the clip menu is Premiere’s: Motion ▸, Opacity, Time Remapping, and no FX entry', () => {
  assert.match(timeline, /id: 'clip-curve-motion'/);
  assert.match(timeline, /row\('translate\.x'/);
  assert.match(timeline, /row\('translate\.y'/);
  assert.match(timeline, /row\('scale'/);
  assert.match(timeline, /row\('rotate'/);
  assert.match(timeline, /row\('opacity'/);
  assert.match(timeline, /id: 'clip-curve-timeRemap'/);
  assert.match(timeline, /t\('timeline\.curve\.timeRemap'\)/);
  assert.match(timeline, /row\('gainDb'/);
  /* time remapping is no longer an FX row */
  assert.doesNotMatch(timeline, /id: 'fx'/);
  assert.doesNotMatch(timeline, /startRemap\(one\)/);
});

test('the curves reuse the channel model and the pen commit key', () => {
  assert.match(timeline, /clipCurveChannel\(curveClip, keyframes, clipCurveKey/);
  assert.match(timeline, /onKeyframeEdit\(block, channel, 'history\.stepPenCurve'\)/);
  assert.match(timeline, /clipCurveChannel|penChannelOf/);
});

/* FL Studio's gestures, as the clip is drawn here: a right press puts a keyframe exactly under the pointer. */
test('a right press on the clip body adds a keyframe where the pointer is, its value read off the plot', () => {
  assert.match(source, /onContextMenu=\{\(event\) => \{\s*if \(!editable\) return;/);
  assert.match(source, /const next = insertPenPoint\(channel, points, at, valueAtY\(point\.y\), durationSec, clip\);/);
  /* the timeline's own right press reads the pointer's y, not the value the curve already plays at */
  assert.match(timeline, /const value = box && box\.height > INFO_H\s*\?\s*curveValueAtY\(e\.clientY - box\.top - INFO_H, box\.height - INFO_H, view\.channel\.min, view\.channel\.max\)/);
  assert.match(timeline, /const filmMs = snapToFrame\(msAtClientX\(e\.clientX\)\);/);
  /* the point's own disc keeps its menu: it is drawn over the band, so its press is answered first */
  assert.match(source, /onContextMenu=\{\(event\) => \{\s*event\.preventDefault\(\); event\.stopPropagation\(\);\s*setSelected\(index\);/);
});

test('the clip icon in the name strip opens the clip menu on a left press', () => {
  assert.match(timeline, /data-clip-strip-menu=""/);
  assert.match(timeline, /onClick=\{\(e\) => openStripMenu\(e, block\)\}/);
  assert.match(timeline, /const openStripMenu = React\.useCallback\(\(e: React\.MouseEvent, block: TimelineBlock\)/);
  assert.match(timeline, /\{block\.clipId && !textRow && !sticker && !laid && width > 26 \? \(\s*<button type="button" data-clip-strip-menu=""/);
});

test('the strip menu carries automation (volume, pan) and fades, as one edit each', () => {
  assert.match(timeline, /id: 'strip-automation'/);
  assert.match(timeline, /id: 'strip-fade-reset'/);
  assert.match(timeline, /id: 'strip-fade-in'/);
  assert.match(timeline, /id: 'strip-fade-out'/);
  assert.match(timeline, /prop: 'fadeCurve'/);
  assert.match(timeline, /defaultFadeEdits\(\[asFade\], 0\)/);
});

test('a pan is a curve like the volume\'s: points and all, no flat-line guard left', () => {
  assert.doesNotMatch(source, /flatPan/, 'the old one-value-for-the-clip guard is gone');
  assert.match(source, /channel\.kind === 'pan' \? \(Math\.abs\(value\) < 0\.005 \? 'C' :/);
  /* the colours are the person's now (Settings › General › Curve colours), with these as the shipped ones */
  assert.equal(DEFAULT_CURVE_COLORS.balance, '#c77dff');
  assert.match(source, /const colorOf = \(key: string\): string => curveColorOf\(curveColors, key\);/);
  assert.match(timeline, /row\('balance', t\('timeline\.curve\.pan'\)\)/);
  assert.match(source, /onContextMenu=\{\(event\) => \{\s*if \(!editable\) return;\s*event\.preventDefault\(\); event\.stopPropagation\(\);\s*const point = localPoint\(event\);\s*const at = channelAtSnappedX\(point\.x\);\s*const next = insertPenPoint/);
});

test('a right press on empty track space offers no track organisation (2026-12-21)', () => {
  /* the lane menu returns its own entries: paste, a caption, a gap — no organiser appended */
  assert.match(timeline, /if \(captionRow && onAddCaption\) \{[\s\S]*?return entries;\s*\}/);
  assert.doesNotMatch(timeline, /if \(onOrganizeTracks && hasLanes\) openLaneMenu\(e, null\);/);
  /* the organiser is still offered on a track's head and on a clip's menu */
  assert.match(timeline, /return track\.docIndex == null \? entries : withTrackOrganizer\(entries\);/);
  assert.match(timeline, /id: 'organize-tracks'/);
});
