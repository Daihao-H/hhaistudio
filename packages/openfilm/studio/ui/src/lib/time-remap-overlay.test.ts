import assert from 'node:assert/strict';
import test from 'node:test';
import { makeTimeRemap, moveTimeRemapHandle } from '../../../../src/time-remap.mjs';
import { remapAtPointer, remapGeometry, timeRemapBlockEligibility, timeRemapSourceLength, type RemapPointHit } from './time-remap-overlay.ts';

const sourceLength = 4;

test('timeline remap geometry maps output X and source Y and draws cubic handles', () => {
  const remap = moveTimeRemapHandle(makeTimeRemap(sourceLength, 0.5), 0, 'out', { dx: 2, dy: 0.25 }, sourceLength);
  const geometry = remapGeometry(remap, 200, 80, sourceLength);
  assert.equal(geometry.points[0].x, 0);
  assert.equal(geometry.points[0].y, 72);
  assert.equal(geometry.points[1].x, 200);
  assert.equal(geometry.points[1].y, 8);
  assert.match(geometry.path, /^M 0 72 C /);
  assert.equal(geometry.points[0].handles.out.x, 50);
  assert.equal(geometry.points[0].handles.out.y, 68);
});

test('at 100% with no keyframes the curve starts and ends on the clip edges', () => {
  const geometry = remapGeometry(makeTimeRemap(sourceLength), 320, 70, sourceLength);
  assert.equal(geometry.duration, sourceLength);
  assert.deepEqual(geometry.plot, { left: 0, top: 8, width: 320, height: 54 });
  assert.equal(geometry.points[0].x, 0);
  assert.equal(geometry.points[1].x, 320);
  assert.equal(geometry.points[0].y, 62);
  assert.equal(geometry.points[1].y, 8);
  assert.equal(geometry.path, 'M 0 62 L 320 8');
});

test('timeline remap geometry can leave horizontal room for extending the output endpoint', () => {
  const remap = makeTimeRemap(sourceLength);
  const geometry = remapGeometry(remap, 200, 80, sourceLength, 5);
  assert.equal(geometry.duration, 5);
  assert.equal(geometry.points[1].x, 160, 'the current endpoint is not pinned to the right edge');
  assert.deepEqual(remapAtPointer(200, 8, 200, 80, sourceLength, geometry.duration), { outTime: 5, srcTime: 4 });
});

test('timeline remap block eligibility requires one writable decoded video with a finite source trim', () => {
  const base = { kind: 'video', clipId: 'a', loc: 'film.html#0.0', src: 'a.mp4', trimTo: 6000, sourceDurMs: 8000, inMs: 1000 };
  assert.equal(timeRemapSourceLength(base), 5);
  assert.deepEqual(timeRemapBlockEligibility(base, false), { ok: true, sourceLength: 5 });
  assert.deepEqual(timeRemapBlockEligibility(base, true), { ok: false, sourceLength: 5, reason: 'locked' });
  assert.deepEqual(timeRemapBlockEligibility({ ...base, src: 'a.png' }, false), { ok: false, sourceLength: 5, reason: 'static' });
  assert.deepEqual(timeRemapBlockEligibility({ ...base, kind: 'voice' }, false), { ok: false, sourceLength: 5, reason: 'kind' });
  assert.deepEqual(timeRemapBlockEligibility({ ...base, sourceDurMs: undefined, trimTo: undefined }, false), { ok: false, sourceLength: 0, reason: 'decode' });
  assert.deepEqual(timeRemapBlockEligibility({ ...base, trimTo: 1000 }, false), { ok: false, sourceLength: 0, reason: 'decode' });
});

test('timeline remap pointer values are clamped to the graph and hit testing selects the nearest point', () => {
  const remap = makeTimeRemap(sourceLength);
  const geometry = remapGeometry(remap, 200, 80, sourceLength);
  assert.deepEqual(remapAtPointer(500, -20, 200, 80, sourceLength), { outTime: 4, srcTime: 4 });
  assert.deepEqual(remapAtPointer(200, 8, 200, 80, sourceLength, 8), { outTime: 8, srcTime: 4 });
  const hit: RemapPointHit | null = geometry.points.reduce<RemapPointHit | null>((nearest, point) => {
    const distance = Math.hypot(point.x - 200, point.y - 8);
    return !nearest || distance < nearest.distance ? { id: point.id, distance } : nearest;
  }, null);
  assert.deepEqual(hit, { id: 'end', distance: 0 });
});
