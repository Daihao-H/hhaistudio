/** The gates on a number field: what a wheel turn and a press are allowed to do, and what they leave alone. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bumpValue, pressDrags, scrubFromDrag, snapToStep, wheelAdjust, wheelPixels,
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

test('only Alt with the left button begins a drag; a plain press stays the browser\'s', () => {
  assert.equal(pressDrags({ button: 0, altKey: false }), false, 'no Alt: the press is not a drag, so no value moves');
  assert.equal(pressDrags({ button: 0, altKey: true }), true, 'Alt: the drag moves the value');
  assert.equal(pressDrags({ button: 1, altKey: true }), false, 'the right button never drags');
  assert.equal(pressDrags({ button: 2, altKey: true }), false);
});

test('a drag behind the Alt gate moves by pixels over the step, Shift ten times coarser, and never finer', () => {
  assert.equal(scrubFromDrag(100, 12, 1, {}), 102);
  assert.equal(scrubFromDrag(100, -12, 1, {}), 98);
  assert.equal(scrubFromDrag(100, 12, 1, { shift: true }), 120);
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
