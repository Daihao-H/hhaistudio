import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDetachViewer, detachedStageBounds, pointerInWindow, watchViewerDockTarget } from './stage-detach.ts';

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

test('the Viewer dock target refreshes on position-only style changes and window moves', () => {
  let reports = 0;
  let resizeCallback: (() => void) | null = null;
  let mutationCallback: (() => void) | null = null;
  let observed: Element | null = null;
  let disconnected = 0;
  const listeners = new Map<string, Set<() => void>>();
  class Observer {
    observe(target: Element) { observed = target; }
    disconnect() { disconnected += 1; }
  }
  class Resize extends Observer {
    constructor(callback: () => void) { super(); resizeCallback = callback; }
  }
  class Mutation extends Observer {
    constructor(callback: () => void) { super(); mutationCallback = callback; }
  }
  const targetWindow = {
    addEventListener(type: string, listener: () => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
  };
  const element = {} as Element;
  const stop = watchViewerDockTarget(element, () => { reports += 1; }, targetWindow as unknown as Window, {
    resize: Resize,
    mutation: Mutation,
  });
  assert.equal(observed, element);
  (mutationCallback as unknown as () => void)();
  (resizeCallback as unknown as () => void)();
  for (const listener of listeners.get('resize') ?? []) listener();
  for (const listener of listeners.get('move') ?? []) listener();
  assert.equal(reports, 4);
  stop();
  assert.equal(disconnected, 2);
  assert.equal(listeners.get('resize')?.size, 0);
  assert.equal(listeners.get('move')?.size, 0);
});
