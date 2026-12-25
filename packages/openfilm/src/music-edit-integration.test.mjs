import assert from 'node:assert/strict';
import test from 'node:test';
import { clipSpan, parseFilm, readFilm } from './film-doc.mjs';
import { expandMusicEdit } from './music-edit/expand.mjs';
import { readMusicEdit } from './music-edit/schema.mjs';

const edit = {
  version: 1,
  targetMs: 12000,
  actualMs: 12000,
  bpm: 120,
  meter: 4,
  barMs: 2000,
  selected: 1,
  versions: [0, 1, 2, 3].map((i) => ({
    profile: ['structure', 'ending', 'groove', 'harmony'][i],
    strategy: ['shorten', 'shorten', 'shorten', 'shorten'][i],
    actualMs: 12000,
    segments: [
      { atMs: 0, fromMs: 0, toMs: 4000, firstBar: 0, lastBar: 1 },
      { atMs: 4000, fromMs: 8000, toMs: 16000, firstBar: 4, lastBar: 7 },
    ],
    seams: [{ atMs: 4000, fadeMs: 30, fromMs: 4000, toMs: 8000, kind: 'cut', bars: 2, likeness: 0.5 }],
    tail: { kind: 'fade', fadeOutMs: 600 },
  })),
};

test('a music edit is read, timed by its version, and expanded into its segments', () => {
  const film = parseFilm({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ src: 'music.wav', id: 'm', at: 2, musicEdit: edit }] }] });
  const clip = film.tracks[0].clips[0];
  assert.equal(clip.musicEdit.selected, 1);
  assert.deepEqual(clipSpan(clip, 30), { from: 0, to: 12, speed: 1, length: 12 });
  const parts = expandMusicEdit(clip);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map((p) => [p.at, p.from, p.to]), [[2, 0, 4], [5.97, 8, 16.03]]);
  assert.deepEqual(parts[1].fade, [0.03, 0.6]);
});

test('a music edit cannot be combined with a trim or a rate', () => {
  const read = readFilm({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ src: 'music.wav', id: 'm', time: [0, 2], musicEdit: edit }] }] });
  assert.equal(read.doc, null);
  assert.match(read.problems.join('\n'), /musicEdit places its own segments/);
});

test('a version that does not match its segments is refused', () => {
  const problems = [];
  const bad = structuredClone(edit);
  bad.actualMs = 13000;
  const out = readMusicEdit(bad, 'musicEdit', problems);
  assert.equal(out, null);
  assert.match(problems.join('\n'), /actualMs/);
});
