import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clipHitOf, discOpens, emptySpaceIntent, gestureModsOf, gestureOnMove, gestureOnPress,
  type GestureInput, type GestureMods,
} from './gesture-intent.ts';

const none: GestureMods = { mod: false, shift: false, alt: false, ctrl: false, meta: false };
const mods = (over: Partial<GestureMods> = {}): GestureMods => ({ ...none, ...over });

const press = (over: Partial<GestureInput> = {}): GestureInput => ({
  domain: 'timeline',
  hit: 'clip-body',
  mods: mods(),
  button: 0,
  mode: 'select',
  clipEditable: true,
  sfxMarquee: true,
  moved: false,
  inSelection: false,
  ...over,
});

/* ── the disc: Timeline :3759, and its three hard constraints ──────────────────────────────────────────────── */

test('⇧-click on a clip body is the disc — and only when released without dragging', () => {
  const intent = gestureOnPress(press({ mods: mods({ shift: true }) }));
  assert.equal(intent, 'disc');
  assert.equal(discOpens(intent, false), true, 'a click opens it');
  assert.equal(discOpens(intent, true), false, 'a drag does not');
  assert.equal(gestureOnMove(intent, true, mods({ shift: true })), 'drag-move', 'the move drag takes it over');
});

test('constraint 1: the press returns before drag.start — a disc never becomes a zero-pixel drag', () => {
  /* the caller must not fall through to drag.start for either press-time intent */
  const disc = gestureOnPress(press({ mods: mods({ shift: true }) }));
  const toggle = gestureOnPress(press({ mods: mods({ mod: true }) }));
  assert.ok(disc === 'disc' && toggle === 'select-toggle');
  assert.notEqual(gestureOnMove(toggle, false, mods({ mod: true })), 'drag-move');
});

test('constraint 2: ⇧ is decided before ⌘/Ctrl, so Ctrl+⇧ is the disc and ⌘/Ctrl alone is the old toggle', () => {
  assert.equal(gestureOnPress(press({ mods: mods({ shift: true }) })), 'disc');
  /* ⌘/Ctrl+⇧ is the disc too: ⇧ is decided first, whatever else is held */
  assert.equal(gestureOnPress(press({ mods: mods({ mod: true, ctrl: true, shift: true }) })), 'disc');
  /* plain ⌘/Ctrl keeps the old add-or-take-away — the escape hatch now that the disc took ⇧-click */
  assert.equal(gestureOnPress(press({ mods: mods({ mod: true, ctrl: true }) })), 'select-toggle');
});

test('constraint 3: split mode keeps its own press (⇧ cuts every track; ⌘/Ctrl opens nothing)', () => {
  assert.equal(gestureOnPress(press({ mode: 'split', mods: mods({ mod: true }) })), 'none');
  assert.equal(gestureOnPress(press({ mode: 'split', mods: mods({ shift: true }) })), 'none');
  assert.equal(discOpens('none', false), false);
});

test('locked track / read-only project: no disc, the old add-or-take-away instead (⇧ and ⌘/Ctrl alike)', () => {
  assert.equal(gestureOnPress(press({ mods: mods({ mod: true }), clipEditable: false })), 'select-toggle');
  assert.equal(gestureOnPress(press({ mods: mods({ shift: true }), clipEditable: false })), 'select-toggle');
});

/* ── the frozen paths: empty space, ruler, wheel's neighbours ───────────────────────────────────────────────── */

test('empty track space: Ctrl is the SFX box, ⇧/⌘ add, and a plain drag boxes a selection', () => {
  assert.equal(gestureOnPress(press({ hit: 'lane-empty', mods: mods({ ctrl: true }) })), 'sfx-marquee');
  /* ⇧/⌘ on empty space add to the selection, as before */
  assert.equal(gestureOnPress(press({ hit: 'lane-empty', mods: mods({ shift: true }) })), 'add-marquee');
  assert.equal(gestureOnPress(press({ hit: 'lane-empty', mods: mods({ meta: true }) })), 'add-marquee');
  /* plain empty space still boxes a marquee (a click in it seeks, inside that handler) */
  assert.equal(gestureOnPress(press({ hit: 'lane-empty' })), 'marquee');
  /* Shift+L is the alternate chord for the same SFX box */
  assert.equal(gestureOnPress(press({ hit: 'lane-empty', mods: mods({ shift: true }), sfxKey: true })), 'sfx-marquee');
  /* a host without the SFX marquee falls back to the plain box */
  assert.equal(gestureOnPress(press({ hit: 'lane-empty', mods: mods({ ctrl: true }), sfxMarquee: false })), 'marquee');
  assert.equal(emptySpaceIntent(mods({ ctrl: true }), true, false), 'sfx-marquee');
});

test('on a Mac, Ctrl (not ⌘) is still the SFX key: the marquee reads the key itself', () => {
  const macCtrl = gestureModsOf({ metaKey: false, ctrlKey: true, shiftKey: false, altKey: false }, true);
  assert.equal(macCtrl.mod, false, '⌘ is the reference key there');
  assert.equal(gestureOnPress(press({ hit: 'lane-empty', mods: macCtrl })), 'sfx-marquee');
  const macCmd = gestureModsOf({ metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }, true);
  assert.equal(macCmd.mod, true);
  assert.equal(gestureOnPress(press({ hit: 'lane-empty', mods: macCmd })), 'add-marquee', '⌘ on empty space adds');
  assert.equal(gestureOnPress(press({ mods: macCmd })), 'select-toggle', 'and on a clip keeps the old toggle');
  const macCmdShift = gestureModsOf({ metaKey: true, ctrlKey: false, shiftKey: true, altKey: false }, true);
  assert.equal(gestureOnPress(press({ mods: macCmdShift })), 'disc', '⌘+⇧ on a clip opens the disc');
  const macShiftL = gestureModsOf({ metaKey: false, ctrlKey: false, shiftKey: true, altKey: false }, true);
  assert.equal(gestureOnPress(press({ hit: 'lane-empty', mods: macShiftL, sfxKey: true })), 'sfx-marquee');
});

test('the ruler: ⌘/Ctrl refers, ⇧ marks a range, a bare press scrubs', () => {
  assert.equal(gestureOnPress(press({ hit: 'ruler', mods: mods({ mod: true }) })), 'refer-range');
  assert.equal(gestureOnPress(press({ hit: 'ruler', mods: mods({ shift: true }) })), 'range');
  assert.equal(gestureOnPress(press({ hit: 'ruler' })), 'scrub');
});

test('the playhead line is grabbed before anything else on empty space', () => {
  assert.equal(gestureOnPress(press({ hit: 'playhead', mods: mods({ mod: true }) })), 'playhead-grab');
});

/* ── handles and curves: their own presses, modifier or not ────────────────────────────────────────────────── */

test('a handle is a handle with any modifier held: no disc ever covers a trim / fade / volume / speed handle', () => {
  const held = mods({ mod: true, ctrl: true });
  assert.equal(gestureOnPress(press({ hit: 'clip-trim', mods: held })), 'trim');
  assert.equal(gestureOnPress(press({ hit: 'clip-speed', mods: held })), 'speed-trim');
  assert.equal(gestureOnPress(press({ hit: 'clip-fade', mods: held })), 'fade');
  assert.equal(gestureOnPress(press({ hit: 'clip-volume', mods: held })), 'volume');
});

test('the clip menu’s remap graph keeps its own gestures: ⌘/Ctrl-click adds a point (TimeRemapField, unchanged)', () => {
  const held = mods({ mod: true, ctrl: true });
  assert.equal(gestureOnPress(press({ hit: 'curve-point', mods: held })), 'curve-drag');
  assert.equal(gestureOnPress(press({ hit: 'curve-body', mods: held })), 'curve-insert');
  assert.equal(gestureOnPress(press({ hit: 'curve-body' })), 'curve-select');
});

test('what closest() found maps to a hit in the audit\'s priority order', () => {
  assert.equal(clipHitOf({ remapPoint: true, curveOverlay: true, clip: true }), 'curve-point');
  assert.equal(clipHitOf({ curveOverlay: true, trim: true, clip: true }), 'curve-body');
  assert.equal(clipHitOf({ trim: true, volumeLine: true, clip: true }), 'clip-trim');
  assert.equal(clipHitOf({ speedHandle: true, clip: true }), 'clip-speed');
  assert.equal(clipHitOf({ fadeHandle: true, clip: true }), 'clip-fade');
  assert.equal(clipHitOf({ volumeLine: true, clip: true }), 'clip-volume');
  assert.equal(clipHitOf({ clip: true }), 'clip-body');
  assert.equal(clipHitOf({}), 'outside');
});

/* ── the rest of the press surface ─────────────────────────────────────────────────────────────────────────── */

test('the middle button pans (its press never moves a clip — Timeline startPan)', () => {
  assert.equal(gestureOnPress(press({ button: 1 })), 'pan');
  assert.equal(gestureOnPress(press({ button: 1, hit: 'clip-body' })), 'pan');
});

test('the right button decides nothing here: the menus and the long-press brushes own it', () => {
  assert.equal(gestureOnPress(press({ button: 2 })), 'none');
  assert.equal(gestureOnPress(press({ button: 2, hit: 'clip-body' })), 'none');
});

test('the track head and anything outside the timeline mean nothing to this function', () => {
  assert.equal(gestureOnPress(press({ hit: 'head' })), 'none');
  assert.equal(gestureOnPress(press({ hit: 'outside' })), 'none');
});

test('a plain press on a clip body is a move drag, as before', () => {
  assert.equal(gestureOnPress(press()), 'drag-move');
});

test('moving never rewrites anything but the disc', () => {
  for (const intent of ['sfx-marquee', 'add-marquee', 'marquee', 'trim', 'volume', 'curve-drag', 'select-toggle', 'select-add'] as const) {
    assert.equal(gestureOnMove(intent, true, mods({ mod: true })), intent);
  }
});

/* ── the picture: one existing gesture, one new payload ─────────────────────────────────────────────────────── */

test('the preview picture: ⌘/Ctrl boxes a region (the screenshot rides on it), a bare press selects', () => {
  assert.equal(gestureOnPress(press({ domain: 'stage', hit: 'stage-surface', mods: mods({ mod: true }) })), 'stage-region');
  assert.equal(gestureOnPress(press({ domain: 'stage', hit: 'stage-layer', mods: mods({ mod: true }) })), 'stage-region');
  assert.equal(gestureOnPress(press({ domain: 'stage', hit: 'stage-layer' })), 'stage-select');
  /* the disc is a timeline gesture: the picture never yields one */
  assert.notEqual(gestureOnPress(press({ domain: 'stage', hit: 'clip-body', mods: mods({ mod: true }) })), 'disc');
});

test('modifiers are read with the platform\'s own key', () => {
  const e = { metaKey: false, ctrlKey: true, shiftKey: true, altKey: false };
  assert.deepEqual(gestureModsOf(e, false), { mod: true, shift: true, alt: false, ctrl: true, meta: false });
  assert.deepEqual(gestureModsOf(e, true), { mod: false, shift: true, alt: false, ctrl: true, meta: false });
});
