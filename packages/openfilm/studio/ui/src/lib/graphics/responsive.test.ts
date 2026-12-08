/**
 * M4-3: the rules that keep a layer where it belongs — pinned to another layer, pinned to the clip's time.
 *
 * What this file pins (TR-M4-3.1):
 *   - the **parent's transform**: a layer pinned to a layer that moved follows it;
 *   - **each of the pin edges**: left, right, centre, top, bottom — and what is not pinned stays;
 *   - the **trim** of a clip: a layer pinned to the clip's time keeps its own place in the source;
 *   - **no loop and no drift**: a cycle is reported, and resolving twice gives the same boxes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipTrimShift, pinOrder, resolveResponsive, type ResponsiveLayer } from './responsive.ts';
import type { PinEdge } from './scene.ts';

/** A layer, its box, and the edges it is pinned by. */
const layer = (id: string, x: number, y: number, w: number, h: number, pin?: { to: string; edges: PinEdge[]; time?: boolean; at?: number }): ResponsiveLayer => ({
  id,
  box: { x, y, w, h },
  ...(pin ? { responsive: { pinToLayerId: pin.to, pinEdges: pin.edges, pinToClipTime: pin.time === true, ...(pin.at != null ? { clipTimeMs: pin.at } : {}) } } : {}),
});

test('a layer pinned to a layer that moved follows it', () => {
  const layers = [layer('card', 100, 100, 400, 200), layer('caption', 120, 120, 200, 40, { to: 'card', edges: ['left', 'top'] })];
  const boxes = resolveResponsive(layers, { card: { before: { x: 100, y: 100, w: 400, h: 200 }, after: { x: 150, y: 100, w: 400, h: 200 } } });
  assert.deepEqual(boxes.caption, { x: 170, y: 120, w: 200, h: 40 }, 'the caption moved with the card');
  assert.deepEqual(boxes.card, { x: 150, y: 100, w: 400, h: 200 });
});

test('a layer pinned on both sides is stretched with the layer it is pinned to', () => {
  const layers = [layer('card', 100, 100, 400, 200), layer('band', 120, 120, 360, 40, { to: 'card', edges: ['left', 'right'] })];
  const boxes = resolveResponsive(layers, { card: { before: { x: 100, y: 100, w: 400, h: 200 }, after: { x: 100, y: 100, w: 500, h: 200 } } });
  assert.equal(boxes.band!.w, 460, 'the band is as wide as the card is now');
  assert.equal(boxes.band!.x, 120, 'its left edge stays where it was');
});

test('each pin edge holds its own side, and what is not pinned stays', () => {
  const before = { x: 100, y: 100, w: 400, h: 200 };
  const after = { x: 100, y: 100, w: 400, h: 260 };
  /* the right edge: the layer's right stays against the parent's right */
  const right = resolveResponsive([layer('p', 100, 100, 400, 200), layer('c', 200, 150, 100, 50, { to: 'p', edges: ['right'] })], { p: { before, after } });
  assert.equal(right.c!.x, 200, 'the parent grew downwards: the right edge did not move');
  /* the bottom edge: the layer's bottom follows */
  const bottom = resolveResponsive([layer('p', 100, 100, 400, 200), layer('c', 200, 150, 100, 50, { to: 'p', edges: ['bottom'] })], { p: { before, after } });
  assert.equal(bottom.c!.y, 210, 'the layer followed the parent’s bottom edge down');
  /* the centre: the layer stays in the middle of the parent */
  const centre = resolveResponsive([layer('p', 100, 100, 400, 200), layer('c', 200, 150, 100, 50, { to: 'p', edges: ['center'] })], { p: { before, after } });
  assert.equal(centre.c!.y, 180, 'the parent grew by 60 downwards: its centre moved by half of that');
  /* nothing pinned: the layer stays exactly where it was */
  const free = resolveResponsive([layer('p', 100, 100, 400, 200), layer('c', 200, 150, 100, 50, { to: 'p', edges: [] })], { p: { before, after } });
  assert.deepEqual(free.c, { x: 200, y: 150, w: 100, h: 50 });
});

test('a layer pinned to the clip’s time keeps its own place in the source when the clip is trimmed', () => {
  const layers = [
    layer('free', 0, 0, 10, 10),
    layer('pinned', 0, 0, 10, 10, { to: 'pinned', edges: [], time: true, at: 2000 }),
  ];
  /* the clip's head moved 500 ms later: the layer sat 2 s of the clip's own time, so it sits 1.5 s of it now */
  const shifted = clipTrimShift(layers, 500);
  assert.equal(shifted.free, undefined, 'a layer that is not pinned to the time keeps its own place');
  assert.deepEqual(shifted, { pinned: 1500 });
  /* nothing trimmed: nothing moves */
  assert.deepEqual(clipTrimShift(layers, 0), {});
});

test('a cycle of pins is reported, not followed', () => {
  const layers = [
    layer('a', 0, 0, 10, 10, { to: 'b', edges: ['left'] }),
    layer('b', 0, 0, 10, 10, { to: 'a', edges: ['left'] }),
  ];
  const { order, cycles } = pinOrder(layers);
  assert.equal(cycles.length, 1, 'the cycle is named');
  assert.deepEqual([...cycles[0]!].sort(), ['a', 'b']);
  assert.equal(order.length, 2, 'both layers are still resolved — once each');
  /* and the resolution does not loop: it answers */
  const boxes = resolveResponsive(layers, { a: { before: { x: 0, y: 0, w: 10, h: 10 }, after: { x: 5, y: 0, w: 10, h: 10 } } });
  assert.equal(Object.keys(boxes).length, 2);
  /* the layers in the cycle keep the boxes they have: the change to `a` is that change, and nothing else */
  assert.deepEqual(boxes.a, { x: 5, y: 0, w: 10, h: 10 }, 'the layer that was changed moved once — not twice');
  assert.deepEqual(boxes.b, { x: 0, y: 0, w: 10, h: 10 }, 'the layer in the cycle did not follow the cycle');
});

test('the resolution does not drift: resolving the same change twice gives the same boxes', () => {
  const layers = [layer('card', 100, 100, 400, 200), layer('caption', 120, 120, 200, 40, { to: 'card', edges: ['left', 'top'] })];
  const change = { card: { before: { x: 100, y: 100, w: 400, h: 200 }, after: { x: 150, y: 130, w: 400, h: 200 } } };
  const once = resolveResponsive(layers, change);
  const twice = resolveResponsive(layers, change);
  assert.deepEqual(once, twice, 'the same change gives the same answer');
  /* and a settled scene does not drift: resolving it again, with nothing changed, moves nothing */
  const settled = layers.map((l) => ({ ...l, box: once[l.id]! }));
  assert.deepEqual(resolveResponsive(settled, {}), once, 'nothing drifts');
});
