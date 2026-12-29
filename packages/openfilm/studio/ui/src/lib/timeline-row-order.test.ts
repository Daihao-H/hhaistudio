import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmShape } from './film-shape.ts';
import { layoutTracks } from './timeline-layout.ts';
import type { FilmDoc } from './film.ts';

/* Studio's one track order: every picture row above every sound row. The server keeps films in that order
   (settleTracks); a film that stands in another order — one an agent wrote, an old project — is drawn in this one, so a
   sound row never shows up between two picture rows. */

const doc = (...tracks: Record<string, unknown>[][]) => ({
  stage: { w: 1920, h: 1080 },
  tracks: tracks.map((clips) => ({ clips })),
}) as unknown as FilmDoc;
const rows = (film: FilmDoc) => layoutTracks(filmShape(film, []))
  .map((row) => [row.badge, row.role, row.docIndex, row.blocks.map((b) => b.clipId)]);

const v1 = { src: 'assets/v1.mp4', id: 'v1', time: [0, 1] };
const v2 = { src: 'assets/v2.mp4', id: 'v2', time: [0, 1] };
const s1 = { src: 'sfx/s1.wav', id: 's1', time: [0, 1] };
const s2 = { src: 'sfx/s2.wav', id: 's2', time: [0, 1] };

test('V-A-V reads as pictures first: V2, V1, then A1, each film.html track keeping its clips', () => {
  assert.deepEqual(rows(doc([v1], [s1], [v2])), [
    ['V2', 'video', 0, ['v1']],
    ['V1', 'video', 2, ['v2']],
    ['A1', 'audio', 1, ['s1']],
  ]);
});

test('A-V is drawn V on top, and the sounds keep film.html’s own order among themselves', () => {
  assert.deepEqual(rows(doc([s1], [v1], [s2], [v2])), [
    ['V2', 'video', 1, ['v1']],
    ['V1', 'video', 3, ['v2']],
    ['A1', 'audio', 0, ['s1']],
    ['A2', 'audio', 2, ['s2']],
  ]);
});

test('a film already standing in that order is drawn as it is, its lowest picture row marked the main one', () => {
  const drawn = layoutTracks(filmShape(doc([v1], [v2], [s1]), []));
  assert.deepEqual(drawn.map((row) => [row.badge, Boolean(row.main)]), [['V2', false], ['V1', true], ['A1', false]]);
});
