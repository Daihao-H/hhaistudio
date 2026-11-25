import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDetachViewer, detachedStageBounds, pointerInWindow } from './stage-detach.ts';

const viewer = { x: 120, y: 90, width: 800, height: 450 };

test('a viewer drag detaches only after the pointer leaves the main window', () => {
  const main = { x: 0, y: 0, width: 1440, height: 900 };
  assert.equal(pointerInWindow({ x: 300, y: 200 }, main), true);
  assert.equal(pointerInWindow({ x: 1440, y: 200 }, main), true);
  assert.equal(pointerInWindow({ x: 1441, y: 200 }, main), false);
  assert.equal(pointerInWindow({ x: 300, y: -1 }, main), false);
});

test('the detached monitor keeps the viewer size and the pointer offset', () => {
  assert.deepEqual(detachedStageBounds(viewer, { x: 220, y: 120 }, { x: 1620, y: 260 }), {
    x: 1520, y: 230, width: 800, height: 450,
  });
});

test('viewport coordinates include a nonzero or negative main-window origin', () => {
  assert.deepEqual(detachedStageBounds(viewer, { x: 220, y: 120 }, { x: 1620, y: 260 }, { x: 482, y: 370 }), {
    x: 2002, y: 600, width: 800, height: 450,
  });
  assert.deepEqual(detachedStageBounds(viewer, { x: 220, y: 120 }, { x: 1620, y: 260 }, { x: -1200, y: -200 }), {
    x: 320, y: 30, width: 800, height: 450,
  });
});

test('only a viewer at the native Stage minimum or larger can detach', () => {
  assert.equal(canDetachViewer({ x: 0, y: 0, width: 320, height: 200 }), true);
  assert.equal(canDetachViewer({ x: 0, y: 0, width: 319, height: 200 }), false);
  assert.equal(canDetachViewer({ x: 0, y: 0, width: 320, height: 199 }), false);
  assert.equal(canDetachViewer({ x: 0, y: 0, width: Number.NaN, height: 200 }), false);
});

test('a cancelled or invalid viewer drag leaves no detached bounds', () => {
  assert.equal(detachedStageBounds(viewer, { x: 220, y: 120 }, { x: Number.NaN, y: 260 }), null);
});
