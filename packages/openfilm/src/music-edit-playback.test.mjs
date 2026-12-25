import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from './film-doc.mjs';
import { audioClips, open } from './shared.mjs';
import { silence } from './timeline-test-kit.mjs';

const edit = {
  version: 1,
  targetMs: 12000,
  actualMs: 12000,
  bpm: 120,
  meter: 4,
  barMs: 2000,
  selected: 0,
  versions: [0, 1, 2, 3].map((i) => ({
    profile: ['structure', 'ending', 'groove', 'harmony'][i],
    strategy: 'shorten',
    actualMs: 12000,
    segments: [
      { atMs: 0, fromMs: 0, toMs: 4000, firstBar: 0, lastBar: 1 },
      { atMs: 4000, fromMs: 8000, toMs: 16000, firstBar: 4, lastBar: 7 },
    ],
    seams: [{ atMs: 4000, fadeMs: 30, fromMs: 4000, toMs: 8000, kind: 'cut', bars: 2, likeness: 0.5 }],
    tail: { kind: 'fade', fadeOutMs: 600 },
  })),
};

test('a music-edited sound plays its chosen version as separate source segments', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-music-edit-'));
  writeFileSync(join(dir, 'music.wav'), silence(20));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'music.wav', id: 'm', at: 2, musicEdit: edit }] },
  ] }));
  const s = await open(dir);
  try {
    const sounds = await s.film.page.evaluate(() => window.__filmSounds());
    assert.equal(sounds.length, 2);
    assert.deepEqual(sounds.map((x) => [x.clip, x.at, x.from, x.to]), [['m#0', 2, 0, 4], ['m#1', 5.97, 8, 16.03]]);
    assert.deepEqual(sounds[0].fade, [0, 0.03]);
    assert.deepEqual(sounds[1].fade, [0.03, 0.6]);
    const mix = audioClips(dir, 'film.html', s.film.meta.sounds);
    assert.equal(mix.length, 2);
    assert.deepEqual(mix.map((x) => [x.at, x.from, x.to]), [[2, 0, 4], [5.97, 8, 16.03]]);
  } finally {
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
