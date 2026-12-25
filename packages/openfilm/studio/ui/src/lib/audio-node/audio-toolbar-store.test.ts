import assert from 'node:assert/strict';
import test from 'node:test';
import { useAudioNodeToolbar, TOOLBAR_PRIMARY, TOOLBAR_SECONDARY, TOOLBAR_ACTIONS } from './audio-toolbar-store.ts';

const rect = (x: number, y: number, width = 100, height = 40) =>
  ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON: () => ({}) }) as DOMRect;

function freshToolbar() {
  useAudioNodeToolbar.getState().reset();
  return useAudioNodeToolbar;
}

test('toolbar: the seven things are grouped four, a divider, three', () => {
  assert.deepEqual([...TOOLBAR_ACTIONS], ['analyze', 'trim', 'speed', 'stem', 'storyboard', 'library', 'export']);
  assert.deepEqual([...TOOLBAR_PRIMARY], ['analyze', 'trim', 'speed', 'stem']);
  assert.deepEqual([...TOOLBAR_SECONDARY], ['storyboard', 'library', 'export']);
});

test('toolbar: picking a clip no longer floats the bar; picking another starts from a clean slate', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  assert.deepEqual(t.getState().selectedIds, ['a']);
  assert.equal(t.getState().visible, false, 'the bar is not raised any more — the disc carries the actions');
  t.getState().openPopover('speed');
  assert.equal(t.getState().activePopover, 'speed');
  t.getState().select(['b']);
  assert.equal(t.getState().activePopover, null, "the previous clip's popover does not follow the new selection");
  assert.equal(t.getState().activeDrawer, null);
});

test('toolbar: nothing picked hides the toolbar and closes what it had open', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  t.getState().openDrawer('analyze');
  t.getState().select([]);
  assert.equal(t.getState().visible, false);
  assert.equal(t.getState().activeDrawer, null);
});

test('toolbar: a repeated selection changes nothing', () => {
  const t = freshToolbar();
  t.getState().select(['a', 'b']);
  const before = t.getState();
  t.getState().select(['a', 'b']);
  assert.equal(t.getState(), before, 'the same selection is not a new state');
  t.getState().select(['b', 'a']);
  assert.notEqual(t.getState(), before, 'another order is another selection');
});

test('toolbar: a duplicate id is kept once', () => {
  const t = freshToolbar();
  t.getState().select(['a', 'a', 'b']);
  assert.deepEqual(t.getState().selectedIds, ['a', 'b']);
});

test('toolbar: hiding the toolbar closes its popover and drawer too', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  t.getState().openPopover('stem');
  t.getState().setVisible(false);
  assert.equal(t.getState().activePopover, null);
});

test('toolbar: Escape takes one layer at a time — a popover, then a drawer (the bar itself is never out)', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  t.getState().openDrawer('storyboard');
  assert.equal(t.getState().activeDrawer, 'storyboard');
  t.getState().openPopover('export');
  assert.equal(t.getState().activeDrawer, null, 'a popover and a drawer are never open together');

  assert.equal(t.getState().escape(), 'popover');
  assert.equal(t.getState().activePopover, null);
  assert.equal(t.getState().visible, false, 'the bar is not out under the popover — it is not out at all');

  t.getState().openDrawer('analyze');
  assert.equal(t.getState().escape(), 'drawer');
  assert.equal(t.getState().activeDrawer, null);

  assert.equal(t.getState().escape(), null, 'nothing left to close: the bar itself is never out');
});

test('toolbar: where the clip is gets written again on every measure, and an unchanged one is not a new state', () => {
  const t = freshToolbar();
  t.getState().select(['a']);
  t.getState().setAnchor(rect(10, 20), 'top');
  const first = t.getState();
  assert.equal(first.placement, 'top');
  t.getState().setAnchor(rect(10, 20), 'top');
  assert.equal(t.getState(), first, 'the same place does not re-render');
  t.getState().setAnchor(rect(10, 20), 'bottom');
  assert.equal(t.getState().placement, 'bottom', 'flipping is a change even at the same place');
  t.getState().setAnchor(rect(11, 20), 'bottom');
  assert.equal(t.getState().anchorRect?.x, 11);
  t.getState().setAnchor(null, 'top');
  assert.equal(t.getState().anchorRect, null);
});

test('toolbar: what is being done to a clip is kept by clip and taken off when it is done', () => {
  const t = freshToolbar();
  t.getState().select(['a', 'b']);
  t.getState().setBusy('a', 'analyze', 0.4);
  t.getState().setBusy('b', 'stem', 1.9);
  assert.deepEqual(t.getState().busy, { a: { type: 'analyze', progress: 0.4 }, b: { type: 'stem', progress: 1 } });
  t.getState().setBusy('b', 'stem', -2);
  assert.equal(t.getState().busy.b.progress, 0);
  t.getState().clearBusy('a');
  assert.deepEqual(Object.keys(t.getState().busy), ['b']);
  const before = t.getState();
  t.getState().clearBusy('a');
  assert.equal(t.getState(), before, 'clearing what is not there changes nothing');
});
