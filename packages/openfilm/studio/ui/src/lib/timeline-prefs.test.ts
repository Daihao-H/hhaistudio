import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTimelinePrefs, writeDragCopy } from './timeline-prefs.ts';

test('the editing switches start on, and a dragged clip copies with ⌥', () => {
  assert.deepEqual(readTimelinePrefs(), { snap: true, magnet: true, linkage: true, dragCopy: 'alt' });
});

test('the drag-copy key is kept and read back', () => {
  writeDragCopy('ctrl');
  assert.equal(readTimelinePrefs().dragCopy, 'ctrl');
  writeDragCopy('alt');
  assert.equal(readTimelinePrefs().dragCopy, 'alt');
});
