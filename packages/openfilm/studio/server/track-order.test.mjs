import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from './ops.mjs';
import { settleTracks } from './track-layout.mjs';

/* Studio's one track order: every picture row above every sound row. The timeline draws film.html's tracks as written,
   so the film itself is kept in that order — otherwise an edit leaves it reading V-A-V. */

const page = (id) => ({ src: 'a.html', id });
const video = (id) => ({ src: 'v.mp4', id, time: [0, 2] });
const wav = (id) => ({ src: 's.wav', id });
const film = (...tracks) => ({ stage: { w: 1920, h: 1080 }, tracks: tracks.map((clips) => ({ clips })) });
const ids = (f) => f.tracks.map((t) => t.clips.map((c) => c.id));

test('settleTracks: a list already standing pictures-above-sounds comes back as the very list', () => {
  const tracks = [{ clips: [video('v1')] }, { clips: [page('p')] }, { clips: [wav('s1')] }, { clips: [wav('s2')] }];
  assert.equal(settleTracks(tracks), tracks, 'no copy when nothing has to move');
  const quiet = [{ clips: [] }];
  assert.equal(settleTracks(quiet), quiet, 'no sounds: nothing to do');
});

test('settleTracks: V-A-V becomes V-V-A, each band keeping its own order', () => {
  const v1 = { clips: [video('v1')] };
  const s1 = { clips: [wav('s1')] };
  const v2 = { clips: [page('p2')] };
  const s2 = { clips: [wav('s2')] };
  const settled = settleTracks([v1, s1, v2, s2]);
  assert.deepEqual(settled.map((t) => t.clips[0].id), ['v1', 'p2', 's1', 's2']);
});

test('settleTracks: a mixed row is a picture row (it holds a picture), a video’s sound alone is a sound row', () => {
  const mixed = { clips: [video('v'), wav('s')] };
  const bare = { clips: [{ src: 'v.mp4', id: 'sound', sound: true }] };
  const settled = settleTracks([bare, mixed]);
  assert.deepEqual(settled.map((t) => t.clips[0].id), ['v', 'sound']);
});

test('settleTracks: a caption row is picture and stays above the sounds', () => {
  const cap = { clips: [], captions: { src: 'captions/en.vtt', kind: 'captions' } };
  const settled = settleTracks([cap, { clips: [wav('s')] }, { clips: [video('v')] }]);
  assert.deepEqual(settled.map((t) => (t.captions ? 'cap' : t.clips[0].id)), ['cap', 'v', 's']);
});

test('an edit keeps the film in that order: a sound row asked above a picture row stays under it', () => {
  const f = applyOps(film([video('v')], [wav('s')]), [{ op: 'reorder', from: 1, to: 0 }]);
  assert.deepEqual(ids(f), [['v'], ['s']]);
  const g = applyOps(film([video('v')], [wav('s')]), [{ op: 'props', edits: [{ clip: 's', prop: 'trackOrder', value: { from: 1, to: 0 } }] }]);
  assert.deepEqual(ids(g), [['v'], ['s']]);
});

test('a picture row asked below a sound row comes back up, the sounds keeping their order', () => {
  const f = applyOps(film([video('v1')], [wav('s1')], [page('p')], [wav('s2')]), [{ op: 'reorder', from: 0, to: 3 }]);
  assert.deepEqual(ids(f), [['p'], ['v1'], ['s1'], ['s2']]);
});

test('a new track opened above the pictures for a sound lands in the sound band, at the nearest place', () => {
  /* opened at the very top: the nearest legal place is the top of the sound band, under the pictures */
  const f = applyOps(film([video('v')], [wav('s')]), [{ op: 'insert', clip: { src: 'sfx/new.wav', id: 'new', at: 0 }, newTrack: 0 }]);
  assert.deepEqual(ids(f), [['v'], ['new'], ['s']]);
  const g = applyOps(film([video('v')], [wav('s')]), [{ op: 'insert', clip: { src: 'assets/p.html', id: 'p', at: 0 }, newTrack: 2 }]);
  assert.deepEqual(ids(g), [['v'], ['p'], ['s']], 'a picture opened under the sounds is a picture row: up it goes');
});

test('a track-layout edit keeps the run it rearranges exactly as asked (organizing owns its own order)', () => {
  const f = applyOps(film([video('v1')], [wav('s1')], [video('v2')]), [{
    op: 'track-layout', at: 0,
    from: [['v1'], ['s1'], ['v2']],
    to: [['v1', 's1'], ['v2']],
  }]);
  assert.deepEqual(ids(f), [['v1', 's1'], ['v2']]);
});

test('an empty picture row left between nothing and a sound goes, then the order is settled', () => {
  const f = applyOps(film([page('p')], [], [wav('s')]), [{ op: 'set', clip: 'p', field: 'at', value: 1 }]);
  assert.deepEqual(ids(f), [['p'], ['s']]);
});
