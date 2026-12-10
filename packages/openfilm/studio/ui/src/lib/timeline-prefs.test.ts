import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discFromStored, readTimelinePrefs, writeAgentCursorCount, writeDiscCommands, writeDragCopy, writeTimelinePref } from './timeline-prefs.ts';

test('the editing switches start on, remap speed labels start off, a dragged clip copies with ⌥, and the disc shows all six', () => {
  assert.deepEqual(readTimelinePrefs(), {
    snap: true, magnet: true, linkage: true, dragCopy: 'alt', timeRemapSpeedLabels: false,
    disc: ['speed', 'volume', 'subtitle', 'picture', 'duplicate', 'remove'], autoCrossfade: true,
    agentCursors: true, agentCursorCount: 3,
  });
});

test('the agent-cursor switch and count are kept, and the count is clamped to 1..6', () => {
  writeTimelinePref('agentCursors', false);
  assert.equal(readTimelinePrefs().agentCursors, false);
  writeTimelinePref('agentCursors', true);
  assert.equal(readTimelinePrefs().agentCursors, true);

  writeAgentCursorCount(5);
  assert.equal(readTimelinePrefs().agentCursorCount, 5);
  writeAgentCursorCount(99);
  assert.equal(readTimelinePrefs().agentCursorCount, 6, 'too many becomes the maximum');
  writeAgentCursorCount(0);
  assert.equal(readTimelinePrefs().agentCursorCount, 1, 'too few becomes the minimum');
  writeAgentCursorCount(3);
});

test('the automatic crossfade on drop starts on, can be turned off, and is kept', () => {
  writeTimelinePref('autoCrossfade', false);
  assert.equal(readTimelinePrefs().autoCrossfade, false);
  writeTimelinePref('autoCrossfade', true);
  assert.equal(readTimelinePrefs().autoCrossfade, true);
});

test('the disc keeps the sectors chosen in settings, in the disc order, and never none', () => {
  writeDiscCommands(['remove', 'speed', 'volume']);
  assert.deepEqual(readTimelinePrefs().disc, ['speed', 'volume', 'remove'], 'kept in the disc order, unknown ids dropped');
  writeDiscCommands([]);
  assert.deepEqual(readTimelinePrefs().disc, ['speed', 'volume', 'remove'], 'the last sector cannot be taken away');
  writeDiscCommands(['subtitle', 'picture', 'duplicate', 'remove', 'speed', 'volume']);
  assert.deepEqual(readTimelinePrefs().disc, ['speed', 'volume', 'subtitle', 'picture', 'duplicate', 'remove']);
});

test('a disc kept before 1.0.7 says fade: reading it back makes it subtitles', () => {
  assert.deepEqual(
    discFromStored(['speed', 'volume', 'fade', 'picture', 'duplicate', 'remove']),
    ['speed', 'volume', 'subtitle', 'picture', 'duplicate', 'remove'],
    'the old fade sector becomes the subtitle sector, in its place',
  );
  assert.deepEqual(discFromStored(['fade', 'remove']), ['subtitle', 'remove']);
  assert.deepEqual(discFromStored(['speed', 'subtitle', 'fade']), ['speed', 'subtitle'], 'once the list knows subtitles, a stale fade is just dropped');
  assert.equal(discFromStored([]), null, 'none kept: the default six');
  assert.equal(discFromStored('not a list'), null);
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
