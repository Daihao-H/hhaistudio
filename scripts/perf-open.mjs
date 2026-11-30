#!/usr/bin/env node
// @ts-check
/**
 * PERF-01: where a project's opening goes, in milliseconds — the server's part of it, measured the same way every time.
 *
 *   node scripts/perf-open.mjs <project folder>
 *
 * It reads the folder as Studio does (openProject, listFiles, film.html), probes ten media files twice (cold cache in
 * .film/cache, then warm), and takes a waveform cold and warm. Nothing is written: the cache it fills is the project's
 * own, as opening it in Studio would fill it. The answer is one JSON object, so two runs can be compared line by line.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const folder = process.argv[2];
if (!folder) {
  console.error('usage: node scripts/perf-open.mjs <project folder>');
  process.exit(2);
}

const base = new URL('../packages/openfilm/', import.meta.url);
const load = (/** @type {string} */ path) => import(new URL(path, base).href);

/** @param {string} label @param {() => Promise<unknown>} run */
async function took(label, run) {
  const at = performance.now();
  const value = await run();
  return { label, ms: Math.round((performance.now() - at) * 10) / 10, value };
}

try {
  const projects = await load('studio/server/projects.mjs');
  const files = await load('studio/server/files.mjs');
  const filmDoc = await load('src/film-doc.mjs');
  const derived = await load('studio/server/derived.mjs');

  const opened = await took('openProject', () => projects.openProject(folder, { create: false }));
  const listed = await took('listFiles', () => files.listFiles(folder));
  const listing = /** @type {{ files?: { path: string }[], pages?: unknown[] }} */ (listed.value);
  const text = await readFile(join(folder, 'film.html'), 'utf8');
  const read = await took('readFilm', async () => text);
  const parsed = await took('parseFilm', () => filmDoc.readFilmFile(text, join(folder, 'film.html')));
  const film = /** @type {{ value?: unknown, problems?: unknown[] }} */ (parsed.value);

  const all = listing.files ?? [];
  const media = all.filter((f) => /\.(mp4|mov|mkv|webm|wav|mp3|m4a|png|jpe?g|webp)$/i.test(f.path));
  /** @param {number} n */
  const probeTen = async (n) => {
    const at = performance.now();
    for (const f of media.slice(0, n)) await derived.probe(folder, f.path).catch(() => undefined);
    return Math.round((performance.now() - at) * 10) / 10;
  };
  const probeCold = await probeTen(10);
  const probeWarm = await probeTen(10);

  const sound = media.find((f) => /\.(wav|mp3|m4a)$/i.test(f.path)) ?? media.find((f) => /\.(mp4|mov|mkv|webm)$/i.test(f.path));
  let waveCold = null;
  let waveWarm = null;
  let peaks = 0;
  if (sound) {
    let at = performance.now();
    const first = await derived.waveform(folder, sound.path);
    waveCold = Math.round((performance.now() - at) * 10) / 10;
    peaks = first.peaks?.length ?? 0;
    at = performance.now();
    await derived.waveform(folder, sound.path);
    waveWarm = Math.round((performance.now() - at) * 10) / 10;
  }

  console.log(JSON.stringify({
    folder,
    files: all.length,
    media: media.length,
    pages: (listing.pages ?? []).length,
    filmBytes: Buffer.byteLength(text),
    openProject: opened.ms,
    listFiles: listed.ms,
    readFilm: read.ms,
    parseFilm: parsed.ms,
    probe10Cold: probeCold,
    probe10Warm: probeWarm,
    waveCold,
    waveWarm,
    peaks,
    clips: film.value ? JSON.stringify(film.value).length : 0,
    filmProblems: (film.problems ?? []).length,
  }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
