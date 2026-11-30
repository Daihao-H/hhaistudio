import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTimelinePrefs, writeDiscCommands, writeDragCopy, writeTimelinePref } from './timeline-prefs.ts';

test('the editing switches start on, remap speed labels start off, a dragged clip copies with ⌥, and the disc shows all six', () => {
  assert.deepEqual(readTimelinePrefs(), {
    snap: true, magnet: true, linkage: true, dragCopy: 'alt', timeRemapSpeedLabels: false,
    disc: ['speed', 'volume', 'fade', 'picture', 'duplicate', 'remove'],
  });
});

test('the disc keeps the sectors chosen in settings, in the disc order, and never none', () => {
  writeDiscCommands(['remove', 'speed', 'volume']);
  assert.deepEqual(readTimelinePrefs().disc, ['speed', 'volume', 'remove'], 'kept in the disc order, unknown ids dropped');
  writeDiscCommands([]);
  assert.deepEqual(readTimelinePrefs().disc, ['speed', 'volume', 'remove'], 'the last sector cannot be taken away');
  writeDiscCommands(['fade', 'picture', 'duplicate', 'remove', 'speed', 'volume']);
  assert.deepEqual(readTimelinePrefs().disc, ['speed', 'volume', 'fade', 'picture', 'duplicate', 'remove']);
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
