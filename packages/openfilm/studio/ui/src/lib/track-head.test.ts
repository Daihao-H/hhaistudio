/**
 * The track head's marks: what a reader sees on a track's head, and nothing else.
 *
 * Pure, so the rules are one place and are tested apart from the timeline that draws them: the badge, the lock, the
 * hidden eye, the source patched to this track, and whether a level belongs there.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { trackHeadState, trackPatchSideOf } from './track-head.ts';

test('a head shows its badge, and whether it is locked or hidden', () => {
  const plain = trackHeadState({ role: 'video', badge: 'V1' });
  assert.deepEqual(plain, { badge: 'V1', locked: false, hidden: false, patched: null, showLevel: false });
  const marked = trackHeadState({ role: 'audio', badge: ' A2 ', locked: true, hidden: true });
  assert.equal(marked.badge, 'A2', 'the badge is the timeline\'s own, trimmed of what is around it');
  assert.equal(marked.locked, true);
  assert.equal(marked.hidden, true);
});

test('a source patched to a track is marked, on the side that matches the track', () => {
  /* a source\'s picture goes to a picture track, its sound to a sound track */
  assert.equal(trackPatchSideOf('video', 'video'), 'video');
  assert.equal(trackPatchSideOf('mg', 'video'), 'video', 'a page is a picture too');
  assert.equal(trackPatchSideOf('audio', 'audio'), 'audio');
  /* the other kind of track shows nothing: the source monitor refuses such a patch anyway */
  assert.equal(trackPatchSideOf('audio', 'video'), null);
  assert.equal(trackPatchSideOf('video', 'audio'), null);
  assert.equal(trackPatchSideOf('mg', 'audio'), null);
  assert.equal(trackPatchSideOf('video', null), null);
  assert.equal(trackPatchSideOf('video', undefined), null);
  assert.equal(trackHeadState({ role: 'video', badge: 'V1', patched: 'audio' }).patched, null);
  assert.equal(trackHeadState({ role: 'audio', badge: 'A1', patched: 'audio' }).patched, 'audio');
});

test('only a sound track carries a level', () => {
  assert.equal(trackHeadState({ role: 'audio', badge: 'A1' }).showLevel, true);
  assert.equal(trackHeadState({ role: 'video', badge: 'V1' }).showLevel, false);
  assert.equal(trackHeadState({ role: 'mg', badge: 'V2' }).showLevel, false);
});

test('the hidden flag is the track\'s, never a clip\'s', () => {
  const api = readFileSync(new URL('../api.ts', import.meta.url), 'utf8');
  assert.match(api, /op: 'track'; track: number; field: 'locked' \| 'hidden' \| 'muted'; value: boolean/,
    'a track is hidden, muted or locked by a track operation of its own');
  const doc = readFileSync(new URL('../../../../src/film-doc.mjs', import.meta.url), 'utf8');
  assert.match(doc, /const TRACK_FIELDS = \['clips', 'locked', 'hidden', 'muted', 'attrs', 'captions'\]/,
    'film.html keeps the flags on the track');
});
