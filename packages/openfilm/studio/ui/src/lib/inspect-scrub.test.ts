/** The gates on a number field: what a wheel turn and a press are allowed to do, and what they leave alone. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bumpValue, dragTravel, pressDrags, pressResets, scrubFromDrag, scrubFromMove, snapToStep, wheelAdjust, wheelPixels,
} from './inspect-scrub.ts';

test('a wheel turn over a field without the focus is not the field\'s: no step, and nothing to prevent', () => {
  for (const dy of [-120, -1, 1, 120]) {
    assert.equal(wheelAdjust(false, dy, 1), null, `dy ${dy} over an unfocused field`);
  }
  /* and no travel at all is nobody's */
  assert.equal(wheelAdjust(true, 0, 1), null);
});

test('a wheel turn over the focused field steps it: up is up, and Shift is ten times coarser', () => {
  assert.equal(wheelAdjust(true, -100, 1), 1);
  assert.equal(wheelAdjust(true, 100, 1), -1);
  assert.equal(wheelAdjust(true, -100, 0.5), 0.5);
  assert.equal(wheelAdjust(true, -100, 1, { shift: true }), 10);
  assert.equal(wheelAdjust(true, 100, 2, { shift: true }), -20);
  /* Alt is the drag gate now, never a finer wheel step */
  assert.equal(wheelAdjust(true, -100, 1, { shift: false }), 1);
});

test('wheel travel is read in pixels however the platform counted it', () => {
  assert.equal(wheelPixels({ deltaY: -3 }), -3);
  assert.equal(wheelPixels({ deltaY: -3, deltaMode: 0 }), -3);
  assert.equal(wheelPixels({ deltaY: -3, deltaMode: 1 }), -48);
  assert.equal(wheelPixels({ deltaY: 1, deltaMode: 2 }), 400);
});

test('the left button alone begins a drag; Alt only makes it finer, or resets on a press that stays put', () => {
  assert.equal(pressDrags({ button: 0, altKey: false }), true, 'no Alt needed since 2026-12-23');
  assert.equal(pressDrags({ button: 0, altKey: true }), true);
  assert.equal(pressDrags({ button: 1 }), false, 'the middle button never drags a number');
  assert.equal(pressDrags({ button: 2 }), false, 'nor the right one');
  assert.equal(pressResets({ altKey: true }), true, 'Alt + a press that does not travel puts the default back');
  assert.equal(pressResets({ altKey: false }), false);
  assert.equal(pressResets({}), false);
});

test('a drag reads both axes: right and up raise the value, left and down lower it', () => {
  assert.equal(dragTravel(12, 0), 12);
  assert.equal(dragTravel(-12, 0), -12);
  assert.equal(dragTravel(0, -12), 12, 'up is up');
  assert.equal(dragTravel(0, 12), -12, 'down is down');
  assert.equal(dragTravel(6, 6), 0, 'a diagonal does not count twice');
  assert.equal(scrubFromMove(100, 0, -12, 1), 102, 'a vertical drag moves the same as a sideways one');
  assert.equal(scrubFromMove(100, 12, 0, 1), 102);
});

test('a drag moves by pixels over the step: Shift ten times coarser, Alt ten times finer', () => {
  assert.equal(scrubFromDrag(100, 12, 1, {}), 102);
  assert.equal(scrubFromDrag(100, -12, 1, {}), 98);
  assert.equal(scrubFromDrag(100, 12, 1, { shift: true }), 120);
  assert.equal(scrubFromDrag(100, 60, 1, { alt: true }), 101, 'Alt is the fine gear now');
  /* the value stays on the step's own grid */
  assert.equal(snapToStep(100.4, 1), 100);
  assert.equal(scrubFromDrag(0, 3, 0.5, {}), 0.5);
});

test('a press of + or − moves the field one step on, an empty field from zero', () => {
  assert.equal(bumpValue(10, 1), 11);
  assert.equal(bumpValue(10, -1), 9);
  assert.equal(bumpValue(10, -0.5), 9.5);
  assert.equal(bumpValue(undefined, 1), 1);
  assert.equal(bumpValue(undefined, -2), -2);
});
