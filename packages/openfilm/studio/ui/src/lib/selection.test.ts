import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SelectionModel } from './selection.ts';

const list = ['a', 'b', 'c', 'd', 'e'];
const picked = (model: SelectionModel) => [...model.ids].sort();

test('a plain click picks that one alone, and it becomes the anchor', () => {
  const model = new SelectionModel(list);
  model.click('b');
  assert.deepEqual(picked(model), ['b']);
  assert.equal(model.anchor, 'b');
  model.click('d');
  assert.deepEqual(picked(model), ['d']);
  assert.equal(model.anchor, 'd');
});

test('Ctrl/⌘ toggles one without touching the rest, and moves the anchor', () => {
  const model = new SelectionModel(list);
  model.click('b');
  model.click('d', { ctrl: true });
  assert.deepEqual(picked(model), ['b', 'd']);
  assert.equal(model.anchor, 'd');
  model.click('b', { ctrl: true });
  assert.deepEqual(picked(model), ['d']);
  assert.equal(model.anchor, 'b');
});

test('Shift picks from the anchor to the click, either way round', () => {
  const model = new SelectionModel(list);
  model.click('b');
  model.click('d', { shift: true });
  assert.deepEqual(picked(model), ['b', 'c', 'd']);
  /* the anchor stays where it was: a further Shift-click extends from b again */
  model.click('c', { shift: true });
  assert.deepEqual(picked(model), ['b', 'c']);
  model.click('a', { shift: true });
  assert.deepEqual(picked(model), ['a', 'b']);
  assert.equal(model.anchor, 'b');
});

test('Ctrl+Shift adds the range to what was chosen', () => {
  const model = new SelectionModel(list);
  model.click('a');
  model.click('e', { ctrl: true });
  model.click('c', { ctrl: true, shift: true });
  assert.deepEqual(picked(model), ['a', 'c', 'd', 'e']);
});

test('Shift with no anchor picks just the one clicked', () => {
  const model = new SelectionModel(list);
  model.click('c', { shift: true });
  assert.deepEqual(picked(model), ['c']);
  assert.equal(model.anchor, 'c');
});

test('a marquee takes an index range, clamped to the list and inclusive at both ends', () => {
  const model = new SelectionModel(list);
  model.marquee({ from: 1, to: 3 });
  assert.deepEqual(picked(model), ['b', 'c', 'd']);
  assert.equal(model.anchor, 'b');
  /* the same range the other way round */
  model.marquee({ from: 3, to: 1 });
  assert.deepEqual(picked(model), ['b', 'c', 'd']);
  model.marquee({ from: -5, to: 99 });
  assert.deepEqual(picked(model), [...list]);
});

test('a marquee replaces unless told to add (Shift+drag)', () => {
  const model = new SelectionModel(list);
  model.click('e');
  model.marquee({ from: 0, to: 1 });
  assert.deepEqual(picked(model), ['a', 'b']);
  model.click('e');
  model.marquee({ from: 0, to: 1 }, true);
  assert.deepEqual(picked(model), ['a', 'b', 'e']);
});

test('select all, toggle, replace and clear', () => {
  const model = new SelectionModel(list);
  model.selectAll();
  assert.deepEqual(picked(model), [...list]);
  assert.equal(model.all, true);
  assert.equal(model.anchor, 'a');
  model.toggle('c');
  assert.equal(model.all, false);
  assert.deepEqual(picked(model), ['a', 'b', 'd', 'e']);
  model.clear();
  assert.deepEqual(picked(model), []);
  assert.equal(model.anchor, null);
  model.replace(['e', 'nope', 'a']);
  assert.deepEqual(picked(model), ['a', 'e']);
});

test('a new list drops the ids it no longer holds, and an anchor gone with them', () => {
  const model = new SelectionModel(list);
  model.click('b');
  model.click('d', { ctrl: true });
  model.setOrder(['a', 'b', 'c']);
  assert.deepEqual(picked(model), ['b']);
  assert.equal(model.anchor, null);
});

test('an unknown id is ignored rather than selected', () => {
  const model = new SelectionModel(list);
  model.click('nope');
  assert.deepEqual(picked(model), []);
  model.toggle('nope');
  assert.deepEqual(picked(model), []);
  model.click('b');
  model.click('nope', { shift: true });
  assert.deepEqual(picked(model), ['b']);
});
