import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discFromStored, readTimelinePrefs, writeAgentCursorCount, writeClipCurveChannel, writeDiscCommands, writeDragCopy, writeTimelinePref } from './timeline-prefs.ts';

test('the editing switches start on, remap speed labels start off, a dragged clip copies with ⌥, and the disc shows every sector', () => {
  assert.deepEqual(readTimelinePrefs(), {
    snap: true, magnet: true, linkage: true, dragCopy: 'alt', timeRemapSpeedLabels: false,
    disc: ['speed', 'volume', 'subtitle', 'picture', 'analyze', 'trim', 'stem', 'storyboard', 'library', 'export', 'duplicate', 'remove'],
    autoCrossfade: true,
    crossfadeControls: true, agentCursors: true, agentCursorCount: 3, detachAudio: true, clipCurveChannels: {},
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

test('the fade controls are shown by default, can be hidden, and the choice is kept', () => {
  assert.equal(readTimelinePrefs().crossfadeControls, true, 'the controls are drawn until they are turned off');
  writeTimelinePref('crossfadeControls', false);
  assert.equal(readTimelinePrefs().crossfadeControls, false);
  writeTimelinePref('crossfadeControls', true);
  assert.equal(readTimelinePrefs().crossfadeControls, true);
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

test('a clip shows one curve at a time, and each clip remembers its own choice', () => {
  writeClipCurveChannel('clip-a', 'opacity');
  writeClipCurveChannel('clip-b', 'gainDb');
  assert.deepEqual(readTimelinePrefs().clipCurveChannels, { 'clip-a': 'opacity', 'clip-b': 'gainDb' }, 'two clips keep two choices');

  writeClipCurveChannel('clip-a', 'rotate');
  assert.deepEqual(readTimelinePrefs().clipCurveChannels, { 'clip-a': 'rotate', 'clip-b': 'gainDb' }, 'a second choice replaces the first (one slot)');

  writeClipCurveChannel('clip-a', null);
  assert.deepEqual(readTimelinePrefs().clipCurveChannels, { 'clip-b': 'gainDb' }, 'choosing the checked row again clears it');

  /* the time-remap speed band is the same slot: choosing it takes the property curve's place */
  writeClipCurveChannel('clip-b', 'timeRemap');
  assert.deepEqual(readTimelinePrefs().clipCurveChannels, { 'clip-b': 'timeRemap' }, 'one slot per clip, never two lines');
  writeClipCurveChannel('clip-b', 'opacity');
  assert.deepEqual(readTimelinePrefs().clipCurveChannels, { 'clip-b': 'opacity' }, 'and back again');

  /* a pan is a slot too, drawn as a flat line the hand moves (film.html holds one balance, no keyframes) */
  writeClipCurveChannel('clip-b', 'balance');
  assert.deepEqual(readTimelinePrefs().clipCurveChannels, { 'clip-b': 'balance' }, 'the pan takes the slot');
});

test('the per-clip curve choice is kept in this machine’s storage, never in the film', () => {
  const stored = new Map<string, string>();
  (globalThis as { localStorage?: Storage }).localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
    clear: () => stored.clear(),
    key: () => null,
    length: 0,
  } as Storage;
  writeClipCurveChannel('clip-remembered', 'scale');
  const kept = JSON.parse(stored.get('openfilm.timeline.clipCurveChannels') ?? 'null') as Record<string, string>;
  assert.equal(kept['clip-remembered'], 'scale', 'the choice is in localStorage for the next launch');
  assert.equal(Object.hasOwn(kept, 'clip-never-chosen'), false);
});

test('the fade controls’ choice is kept under its own key, so a refresh still has it', () => {
  const stored = new Map<string, string>();
  (globalThis as { localStorage?: Storage }).localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
    clear: () => stored.clear(),
    key: () => null,
    length: 0,
  } as Storage;
  writeTimelinePref('crossfadeControls', false);
  assert.equal(stored.get('openfilm.timeline.crossfadeControls'), '0', 'off is stored for the next launch');
  writeTimelinePref('crossfadeControls', true);
  assert.equal(stored.get('openfilm.timeline.crossfadeControls'), '1', 'and on again');
});
