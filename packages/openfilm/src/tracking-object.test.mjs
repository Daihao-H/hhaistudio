import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LOCK_MODES, addPoint, lockMode, negativeGrid, normalizeObjectLock, objectPoints, promptForFrame, rectOf, removePoint, setHeld, setMode,
} from './tracking-object.mjs';

const person = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
const held = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };

test('the three locking modes, and none else', () => {
  assert.deepEqual(LOCK_MODES, ['person-only', 'person+held', 'custom']);
  for (const mode of LOCK_MODES) assert.equal(lockMode(mode), mode);
  assert.throws(() => lockMode('person'), /person-only, person\+held, custom/);
});

test('a lock is complete: person-only, no region, no points when nothing is said', () => {
  assert.deepEqual(normalizeObjectLock({}), { mode: 'person-only', rect: null, held: null, points: [] });
  assert.throws(() => normalizeObjectLock(null), /a lock with a mode/);
  assert.throws(() => normalizeObjectLock({ mode: 'both' }), /mode/);
});

test('a region stays inside the frame', () => {
  assert.deepEqual(rectOf({ x: 0.1, y: 0.2, w: 0.5, h: 0.6 }), { x: 0.1, y: 0.2, w: 0.5, h: 0.6 });
  assert.equal(rectOf(null), null);
  assert.throws(() => rectOf({ x: 0.8, y: 0, w: 0.4, h: 1 }), /inside the frame/);
  assert.throws(() => rectOf({ x: -0.1, y: 0, w: 0.2, h: 0.2 }), /0 to 1/);
  assert.throws(() => rectOf({ x: 0, y: 0, w: 0, h: 0.2 }), /above 0/);
  assert.throws(() => normalizeObjectLock({ points: [{ x: 0.5 }] }), /points\[0\]/);
});

test('negative points are a grid inside the held region, named and kept off its edge', () => {
  const grid = negativeGrid(held, 3, 3);
  assert.equal(grid.length, 9);
  assert.deepEqual(grid.map((point) => point.id), [
    'held-0-0', 'held-0-1', 'held-0-2',
    'held-1-0', 'held-1-1', 'held-1-2',
    'held-2-0', 'held-2-1', 'held-2-2',
  ]);
  for (const point of grid) {
    assert.equal(point.kind, 'negative');
    assert.equal(point.source, 'held');
    assert.ok(point.x > held.x && point.x < held.x + held.w, String(point.x));
    assert.ok(point.y > held.y && point.y < held.y + held.h, String(point.y));
  }
  assert.deepEqual(negativeGrid(held, 1, 1), [{ x: 0.5, y: 0.5, kind: 'negative', id: 'held-0-0', source: 'held' }]);
});

test('person-only tells the held object apart with negative points', () => {
  const lock = normalizeObjectLock({ mode: 'person-only', rect: person, held });
  assert.equal(objectPoints(lock).length, 9);
  const prompt = promptForFrame(lock);
  /* the box's two corners, then nine negatives */
  assert.deepEqual(prompt.labels.slice(0, 2), [2, 3]);
  assert.deepEqual(prompt.labels.slice(2), Array(9).fill(0));
  assert.deepEqual(prompt.points.slice(0, 2), [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }]);
  assert.deepEqual(prompt.rect, person);
});

test('person+held keeps the held object with one positive point', () => {
  const lock = normalizeObjectLock({ mode: 'person+held', rect: person, held });
  assert.deepEqual(objectPoints(lock), [{ x: 0.5, y: 0.5, kind: 'positive', id: 'held-center', source: 'held' }]);
  const prompt = promptForFrame(lock);
  assert.deepEqual(prompt.labels, [2, 3, 1]);
});

test('custom uses only the person’s own points, whatever region is drawn', () => {
  const lock = normalizeObjectLock({ mode: 'custom', rect: person, held, points: [{ x: 0.5, y: 0.5 }] });
  assert.deepEqual(objectPoints(lock), []);
  const prompt = promptForFrame(lock);
  assert.deepEqual(prompt.labels, [2, 3, 1]);
  assert.deepEqual(prompt.points, [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }, { x: 0.5, y: 0.5 }]);

  const negative = normalizeObjectLock({ mode: 'custom', points: [{ x: 0.6, y: 0.6, kind: 'negative' }] });
  assert.deepEqual(promptForFrame(negative).labels, [0]);
});

test('a propagating frame is prompted with the padding point alone — the memory carries the object', () => {
  const lock = normalizeObjectLock({ mode: 'person+held', rect: person, held });
  assert.deepEqual(promptForFrame(lock, { propagating: true }), { points: [{ x: 0, y: 0 }], labels: [-1], rect: null });
});

test('a lock with nothing to point at is refused', () => {
  assert.throws(() => promptForFrame(normalizeObjectLock({ mode: 'custom' })), /needs a box or a point/);
});

test('points are added and removed by name, and modes and regions change without touching the old lock', () => {
  const lock = normalizeObjectLock({ mode: 'person-only', rect: person });
  const one = addPoint(lock, { x: 0.3, y: 0.3 });
  const two = addPoint(one, { x: 0.4, y: 0.4, kind: 'negative' });
  assert.deepEqual(two.points.map((point) => [point.id, point.kind]), [['user-1', 'positive'], ['user-2', 'negative']]);
  assert.equal(lock.points.length, 0, 'the old lock is untouched');
  assert.deepEqual(removePoint(two, 'user-1').points.map((point) => point.id), ['user-2']);
  assert.equal(removePoint(two, 'nothing').points.length, 2);

  /* a name already taken is not used twice */
  const clash = addPoint(one, { x: 0.6, y: 0.6, id: 'user-1' });
  assert.deepEqual(clash.points.map((point) => point.id), ['user-1', 'user-2']);

  assert.equal(setMode(lock, 'custom').mode, 'custom');
  assert.equal(lock.mode, 'person-only');
  assert.deepEqual(setHeld(lock, held).held, held);
  assert.equal(setHeld(lock, held).rect, lock.rect);
});

test('a sent point is the person’s own: its name trimmed, a missing kind positive, a missing name numbered', () => {
  const lock = normalizeObjectLock({
    mode: 'custom',
    points: [
      { x: 0.1, y: 0.2, kind: 'negative', id: '  tip  ' },
      { x: 0.3, y: 0.4 },
      { x: 0.5, y: 0.6, id: '   ' },
    ],
  });
  assert.deepEqual(lock.points, [
    { x: 0.1, y: 0.2, kind: 'negative', id: 'tip', source: 'user' },
    { x: 0.3, y: 0.4, kind: 'positive', id: 'user-2', source: 'user' },
    { x: 0.5, y: 0.6, kind: 'positive', id: 'user-3', source: 'user' },
  ]);
  assert.throws(() => normalizeObjectLock({ points: [{ x: 0.5, y: 0.5, kind: 'maybe' }] }), /positive or negative/);
  assert.throws(() => normalizeObjectLock({ points: { x: 0.5 } }), /list of points/);
});

test('a region on the frame’s very edge is kept there, and a region past it by a rounding hair is trimmed', () => {
  assert.deepEqual(rectOf({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  const trimmed = rectOf({ x: 0.5, y: 0.5, w: 0.5 + 5e-7, h: 0.5 + 5e-7 });
  assert.equal(trimmed?.w, 0.5);
  assert.equal(trimmed?.h, 0.5);
  assert.throws(() => rectOf('box'), /x, y, w and h are needed/);
});

test('a grid rounds its columns and rows, and always holds at least one point', () => {
  assert.deepEqual(negativeGrid(held, 2.4, 1).map((point) => point.id), ['held-0-0', 'held-0-1']);
  assert.deepEqual(negativeGrid(held, 0, 0), [{ x: 0.5, y: 0.5, kind: 'negative', id: 'held-0-0', source: 'held' }]);
});

test('the mode-derived point comes before the person’s own, and a negative stays negative', () => {
  const lock = normalizeObjectLock({
    mode: 'person+held',
    rect: person,
    held,
    points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9, kind: 'negative' }],
  });
  const prompt = promptForFrame(lock);
  assert.deepEqual(prompt.labels, [2, 3, 1, 1, 0]);
  assert.deepEqual(prompt.points.slice(2), [{ x: 0.5, y: 0.5 }, { x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }]);
});

test('without a held region the modes place nothing themselves', () => {
  assert.deepEqual(objectPoints(normalizeObjectLock({ mode: 'person-only', rect: person })), []);
  assert.deepEqual(objectPoints(normalizeObjectLock({ mode: 'person+held', rect: person })), []);
});

test('a region or a mode can be cleared or refused', () => {
  const lock = normalizeObjectLock({ mode: 'person-only', rect: person, held });
  assert.equal(setHeld(lock, null).held, null);
  assert.throws(() => setMode(lock, 'person'), /person-only, person\+held, custom/);
  assert.throws(() => addPoint(lock, { x: 0.5, y: 0.5, kind: 'unsure' }), /positive or negative/);
  assert.equal(lock.points.length, 0, 'a refused point leaves the lock as it was');
});
