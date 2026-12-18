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
  /* a view inset at both ends, so a value at the channel's end is not half clipped by the clip's edge */
  assert.match(source, /const EDGE_INSET = 4;/);
  assert.match(source, /inset \+ \(1 - \(value - channel\.min\) \/ range\) \* plotSpan/);
  assert.match(source, /\(y - inset\) \/ plotSpan/);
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

/* FL's segment knob: between two keyframes there is one control, and dragging it up or down bends that whole segment into
   a single curve. It is not a pair of bezier handles on the points, and it does not add a keyframe. */
test('a knob between two keyframes bends that segment into one curve', () => {
  assert.match(source, /data-clip-curve-bend=\{bend\.index\}/);
  assert.match(source, /cursor: 'ns-resize'/);
  assert.match(source, /const bends: \{ index: number; x: number; y: number; fraction: number \}\[\] = \[\];/);
  /* the knob sits where the line crosses the segment's middle, and it is only there when the curve can be edited */
  assert.match(source, /const midAt = \(a\.at \+ b\.at\) \/ 2;/);
  assert.match(source, /if \(editable\) \{\s*for \(let i = 0; i < points\.length - 1; i \+= 1\)/);
  /* dragging writes one rule on the left point: a bezier where the model has its own, the nearest name for volume/pan */
  assert.match(source, /kind: 'bend'/);
  assert.match(source, /const bend = channel\.kind === 'volume' \|\| channel\.kind === 'pan' \? 'named' : 'bezier';/);
  assert.match(source, /bendPenSegment\(held\.before, held\.index, fraction, bend\)/);
  /* the keyframes themselves stay where they are */
  assert.match(source, /const fraction = clamp\(held\.fraction - \(point\.y - held\.from\) \/ plotSpan, BEND_MIN \+ 0\.001, BEND_MAX - 0\.001\);/);
});

/* No clip opens with a curve nobody asked for: the line comes from the clip menu's one property slot (the pen tool, which
   draws on a line, still offers the clip's own property while it is the tool in hand). */
test('no curve is drawn until the clip menu asks for one', () => {
  assert.match(timeline, /const clipCurveKey: ClipCurveKey \| null = !floating \? preferred \?\? \(\(pointed \|\| picked\) \? penDefault : null\) : null;/);
  assert.match(timeline, /const penDefault: ClipCurveKey \| null = mode === 'pen'/);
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
  assert.match(timeline, /penTool=\{mode === 'pen'\}/);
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

/* FL Studio's gestures, as the clip is drawn here: a right press on the line puts a keyframe there, and the clip's own
   top-left icon opens the clip menu on a *left* press (the right press stays the full clip menu). */
test('a right press on the line adds a keyframe there (FL Studio’s gesture)', () => {
  assert.match(source, /onContextMenu=\{\(event\) => \{\s*if \(!editable\) return;/);
  assert.match(source, /const next = insertPenPoint\(channel, points, at, valueAtY\(point\.y\), durationSec, clip\);/);
  /* the point's own disc keeps its menu: it is drawn over the band, so its press is answered first */
  assert.match(source, /onContextMenu=\{\(event\) => \{\s*event\.preventDefault\(\); event\.stopPropagation\(\);\s*setSelected\(index\);/);
});

test('the clip icon in the name strip opens the clip menu on a left press', () => {
  assert.match(timeline, /data-clip-strip-menu=""/);
  assert.match(timeline, /onClick=\{\(e\) => openStripMenu\(e, block\)\}/);
  assert.match(timeline, /const openStripMenu = React\.useCallback\(\(e: React\.MouseEvent, block: TimelineBlock\)/);
  /* it is a button of its own inside the info strip, so the clip's own press gestures are untouched */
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
  assert.match(source, /balance: '#e0a6ff'/);
  assert.match(timeline, /row\('balance', t\('timeline\.curve\.pan'\)\)/);
  /* the same right press and Ctrl/⌘ press add a pan point as a volume point now */
  assert.match(source, /onContextMenu=\{\(event\) => \{\s*if \(!editable\) return;\s*event\.preventDefault\(\); event\.stopPropagation\(\);\s*const point = localPoint\(event\);\s*const at = channelAtSnappedX\(point\.x\);\s*const next = insertPenPoint/);
});

