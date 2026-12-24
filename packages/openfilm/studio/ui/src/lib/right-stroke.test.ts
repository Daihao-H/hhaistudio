import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOUBLE_RIGHT_MS, muteBrushOf, strokeOf, strokeOwnsMenu } from './right-stroke.ts';

/* ── which brush a right press on empty space would be ─────────────────────────────────────────────────────── */

test('the first press is the delete brush, a second one inside the double window the mute brush', () => {
  assert.equal(strokeOf(null, 1000), 'delete');
  assert.equal(strokeOf(1000, 1000 + DOUBLE_RIGHT_MS), 'mute', 'the very edge still counts');
  assert.equal(strokeOf(1000, 1000 + DOUBLE_RIGHT_MS + 1), 'delete');
  assert.equal(strokeOf(1000, 900), 'delete', 'a release in the future is no double either');
});

test('the brush needs no hold, and a press that painted nothing still owns no menu', () => {
  assert.equal(strokeOwnsMenu(0), false, 'a plain right click keeps its menu');
  assert.equal(strokeOwnsMenu(1), true, 'one clip painted keeps the menu shut');
  assert.equal(strokeOwnsMenu(7), true);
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
  assert.doesNotMatch(timeline, /setTimeout\(arm, LONG_PRESS_MS\)/, 'no hold before the brush arms');
  assert.match(timeline, /setRightStroke\(\{ kind, x: startX, y: startY \}\)/, 'the brush is shown on the press itself');
  assert.match(timeline, /if \(!strokeOwnsMenu\(hit\.size\)\)/, 'an unpainted press leaves the menu to the lane');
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
  /* 拖音量是「每一条各自用自己的音量 + 同一个 dB 增量」：多选时不能把各自的电平拍平成被按下那一条的；
     `base`/`baseDb` 在 pointerdown 抓一次算增量，松手时按各自当前音量落值，连续拖动不会叠加 */
  assert.match(timeline, /const base = volumeOf\(block\);/, 'the drag remembers the pressed clip\'s level');
  assert.match(timeline, /const baseDb = volumeToDb\(base\);/, 'the delta is measured from that level');
  assert.match(timeline, /volumeEdit\(one, volumeAfterDb\(volumeOf\(one\), delta\)\)/,
    'each picked sound takes the same dB step from its own level');
});
