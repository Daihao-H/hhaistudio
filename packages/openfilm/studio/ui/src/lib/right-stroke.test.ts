import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOUBLE_RIGHT_MS, LONG_PRESS_MS, muteBrushOf, strokeArmed, strokeOf } from './right-stroke.ts';

/* ── which brush a right press on empty space would be ─────────────────────────────────────────────────────── */

test('the first press is the delete brush, a second one inside the double window the mute brush', () => {
  assert.equal(strokeOf(null, 1000), 'delete');
  assert.equal(strokeOf(1000, 1000 + DOUBLE_RIGHT_MS), 'mute', 'the very edge still counts');
  assert.equal(strokeOf(1000, 1000 + DOUBLE_RIGHT_MS + 1), 'delete');
  assert.equal(strokeOf(1000, 900), 'delete', 'a release in the future is no double either');
});

test('nothing is armed before the hold reaches its threshold', () => {
  assert.equal(strokeArmed(0), false);
  assert.equal(strokeArmed(LONG_PRESS_MS - 1), false);
  assert.equal(strokeArmed(LONG_PRESS_MS), true);
});

test('the mute brush toggles a sound and hides a picture', () => {
  assert.equal(muteBrushOf('voice', false), 'mute');
  assert.equal(muteBrushOf('sfx', true), 'unmute');
  assert.equal(muteBrushOf('music', false), 'mute');
  assert.equal(muteBrushOf('video', false), 'hide');
  assert.equal(muteBrushOf('mg', false), 'hide');
});

/* ── the timeline wires them: middle pans, the right press reaches the brushes, the body press is quiet ────── */

const timeline = readFileSync(new URL('../components/Timeline.tsx', import.meta.url), 'utf8');
const intent = readFileSync(new URL('./gesture-intent.ts', import.meta.url), 'utf8');

test('the middle button pans and the right button is nobody\'s pan', () => {
  assert.match(intent, /if \(input\.button === 1\) return 'pan';/);
  assert.match(intent, /if \(input\.button === 2\) return 'none';/);
  assert.match(timeline, /const startPan = React\.useCallback\(\(e: React\.PointerEvent\) => \{\s*if \(e\.button !== 1\) return;/);
  assert.match(timeline, /onMouseDown=\{\(e\) => \{ if \(e\.button === 1\) e\.preventDefault\(\); \}\}/, 'no autoscroll under the middle press');
});

test('the stroke starts before the press reaches clips, on empty lane space only', () => {
  assert.match(timeline, /startRightStroke\(e\);/);
  assert.match(timeline, /if \(!e\.target\.closest\('\[data-lane-index\], \.tl-scroll'\) \|\| e\.target\.closest\('\[data-block-id\]'\)\) return;/);
  assert.match(timeline, /window\.setTimeout\(arm, LONG_PRESS_MS\)/);
  assert.match(timeline, /data-right-stroke=\{rightStroke\.kind\}/);
  assert.match(timeline, /t\(rightStroke\.kind === 'delete' \? 'timeline\.brush\.delete' : 'timeline\.brush\.mute'\)/);
});

test('a delete stroke writes one edit, through the selection-aware remove, and never touches a locked track', () => {
  assert.match(timeline, /const run = onRemoveMany \? onRemoveMany\(gone\)/);
  assert.match(timeline, /tracks\.find\(\(tr\) => tr\.blocks\.some\(\(one\) => one\.id === b\.id\)\)\?\.locked/);
  assert.match(timeline, /if \(locked\.length\) setNotice\(t\('timeline\.trackLocked'\)\)/);
});

test('a mute stroke toggles the clip\'s own level and remembers what it took', () => {
  assert.match(timeline, /muteMemory\.current\.set\(b\.clipId, \{/);
  assert.match(timeline, /edits\.push\(\{ clip: b\.clipId, prop: 'volume', value: 0 \}\)/);
  assert.match(timeline, /edits\.push\(\{ clip: b\.clipId, prop: 'volume', value: back\?\.volume \?\? null \}\)/);
  assert.match(timeline, /field: 'hidden', value: !row\.hidden/, 'a picture\'s brush hides its track');
});

test('the clip body\'s right press adds a keyframe or says nothing — the property chooser is gone', () => {
  assert.match(timeline, /if \(addKeyframeOnClip\(e, block\)\) return;\s*if \(block\.clipId\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); return; \}/);
  assert.doesNotMatch(timeline, /propertyMenu|openPropertyMenu|propertyItems/);
});

test('the gain dot is a sound clip\'s own handle, not a picture\'s', () => {
  assert.match(timeline, /const pureSound = block\.kind === 'voice' \|\| block\.kind === 'sfx' \|\| block\.kind === 'music';/);
  assert.match(timeline, /data-clip-gain-dot=""/);
  assert.match(timeline, /pureSound && block\.clipId && !block\.cue && !track\.locked/);
  assert.match(timeline, /cursor-ns-resize/);
  assert.match(timeline, /shiftCurve\(curve, delta\)/, 'a loaded curve moves as a whole instead of being overwritten');
  assert.match(timeline, /volumeEdit\(block, volumeAfterDb\(base, delta\)\)/);
});
