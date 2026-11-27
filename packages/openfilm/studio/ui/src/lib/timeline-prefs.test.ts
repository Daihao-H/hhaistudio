import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTimelinePrefs, writeDragCopy, writeTimelinePref } from './timeline-prefs.ts';

test('the editing switches start on, remap speed labels start off, and a dragged clip copies with ⌥', () => {
  assert.deepEqual(readTimelinePrefs(), { snap: true, magnet: true, linkage: true, dragCopy: 'alt', timeRemapSpeedLabels: false });
});

test('the optional timeline remap speed labels preference is persisted', () => {
  writeTimelinePref('timeRemapSpeedLabels', true);
  assert.equal(readTimelinePrefs().timeRemapSpeedLabels, true);
  writeTimelinePref('timeRemapSpeedLabels', false);
  assert.equal(readTimelinePrefs().timeRemapSpeedLabels, false);
});

test('the drag-copy key is kept and read back', () => {
  writeDragCopy('ctrl');
  assert.equal(readTimelinePrefs().dragCopy, 'ctrl');
  writeDragCopy('alt');
  assert.equal(readTimelinePrefs().dragCopy, 'alt');
});
