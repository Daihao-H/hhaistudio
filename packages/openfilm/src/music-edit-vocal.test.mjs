// @ts-check
/**
 * P4: the vocal-energy profile and its seam risk. No model, no audio file: a synthetic vocal stem and hand-written bars
 * check the frame envelope, the bar aggregation, and the two edge cases (silence, missing weights).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyzeTrack, hydrateAnalysis, planAll } from './music-edit/index.mjs';
import { findVocalRoot, profileFromVocals, resetVocalWeightsCache, vocalModelInstalled, vocalProfile } from './music-edit/vocal.mjs';
import { findModel, SESSION_OPTIONS } from './stem-separation.mjs';
import { truncateSync, writeFileSync, mkdirSync } from 'node:fs';
import { renderMusic } from '../studio/music-test-fixture.mjs';

const RATE = 44100;
const bars = [
  { start: 0, end: 2 },
  { start: 2, end: 4 },
  { start: 4, end: 6 },
  { start: 6, end: 8 },
];

/** A mono channel: silence with a 220 Hz tone between the given seconds. */
function toneAt(from, to) {
  const out = new Float32Array(RATE * 8);
  for (let i = Math.floor(from * RATE); i < Math.floor(to * RATE); i++) {
    out[i] = Math.sin((2 * Math.PI * 220 * i) / RATE) * 0.25;
  }
  return out;
}

test('vocal profile marks bar lines that cut a sung note, and leaves silence free', () => {
  const sung = toneAt(1.0, 3.0);
  for (let i = Math.floor(5.0 * RATE); i < Math.floor(7.0 * RATE); i++) {
    sung[i] = Math.sin((2 * Math.PI * 330 * i) / RATE) * 0.2;
  }
  const loud = profileFromVocals([sung], RATE, { bars }, { model: 'scnet', provider: 'test', elapsedMs: 12 });
  assert.equal(loud.state, 'ready');
  assert.ok(loud.activeRatio > 0.2 && loud.activeRatio < 0.8, `active ${loud.activeRatio}`);
  assert.equal(loud.barRisk.length, bars.length + 1);
  assert.equal(loud.barRisk[0], 0, 'the track start is not an edit');
  assert.ok(loud.barRisk[1] > 0.5, 'the 2 s line cuts the first note');
  assert.ok(loud.barRisk[2] < 0.1, 'the 4 s line sits in the gap between phrases');
  assert.ok(loud.barRisk[3] > 0.5, 'the 6 s line is inside the second note');
  assert.equal(loud.barRisk[4], 0, 'the track end is not an edit');

  const quiet = profileFromVocals([new Float32Array(RATE * 8)], RATE, { bars }, { model: 'scnet', provider: 'test', elapsedMs: 3 });
  assert.equal(quiet.state, 'quiet');
  assert.deepEqual(quiet.barRisk, [0, 0, 0, 0, 0]);
});

test('a hydrated analysis exposes a seam risk that takes both sides of a cut', () => {
  const packed = {
    ...{ v: 3, engine: 'test', duration: 8, bars, barFeatures: bars.map(() => ({ chroma: [], timbre: [], rhythm: [] })), novelty: [] },
    vocal: { state: 'ready', barRisk: [0, 0.9, 0.1, 0.8, 0] },
  };
  const a = hydrateAnalysis(packed);
  assert.equal(typeof a.vocalRisk, 'function');
  assert.equal(a.vocalRisk(0, 2), 0.9, 'leaving bar 0 at a loud line wins over a quiet entry');
  assert.equal(a.vocalRisk(1, 3), 0.8, 'entering bar 3 at a loud line wins over a quiet exit');
  assert.equal(a.vocalRisk(0, 1), 0.9, 'a cut at 2 s is loud on both records');
  assert.equal(a.vocalRisk(2, 2), 0.8, 'a cut at 6 s is loud on both records');
  assert.equal(a.vocalRisk(1, 2), 0.1, 'a cut at 4 s is quiet on both sides');
});

test('missing SCNet weights are reported, not thrown', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-vocal-'));
  try {
    const got = await vocalProfile('unused.wav', { bars }, { root: dir });
    assert.equal(got.state, 'missing');
    assert.equal(got.model, 'scnet');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a cache made without vocal energy is not reused when protection is on', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-vocal-cache-'));
  const cache = join(dir, 'cache');
  const file = join(dir, 'song.wav');
  try {
    renderMusic(file, { duration: 24, chorusAt: 16, endingAt: 22 });
    const fast = await analyzeTrack(file, { cacheDir: cache, vocal: false });
    assert.equal(fast.cacheHit, false);
    assert.equal(fast.analysis.vocal, undefined);

    const protectedRun = await analyzeTrack(file, { cacheDir: cache, vocalRoot: join(dir, 'no-model') });
    assert.equal(protectedRun.cacheHit, false, 'the cache without a vocal profile must not satisfy a vocal request');
    assert.equal(protectedRun.summary.vocal?.state, 'missing');

    const cached = await analyzeTrack(file, { cacheDir: cache, vocalRoot: join(dir, 'no-model') });
    assert.equal(cached.cacheHit, true, 'the missing-model result is cached, so the slow second pass does not repeat');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a plan with every seam on a vocal line says so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-vocal-plan-'));
  const file = join(dir, 'song.wav');
  try {
    renderMusic(file, { duration: 40, chorusAt: 24, endingAt: 36 });
    const { analysis } = await analyzeTrack(file, { cacheDir: join(dir, 'cache'), vocal: false });
    analysis.vocal = { state: 'ready' };
    analysis.vocalRisk = () => 1;
    const plan = planAll(analysis, 24_000);
    assert.ok(plan.versions.length === 4);
    assert.ok(plan.warnings.some((w) => w.includes('人声连续')), plan.warnings.join('\n'));

    const off = planAll(analysis, 24_000, { vocal: false });
    assert.equal(off.versions.length, 4, 'the switch keeps the four-version contract');
    assert.ok(!off.warnings.some((w) => w.includes('人声连续')), 'off must not keep a risk warning from the cached profile');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ONNX session caps CPU thread pool so separation never starves UI/playback threads', () => {
  assert.ok(SESSION_OPTIONS.intraOpNumThreads >= 2 && SESSION_OPTIONS.intraOpNumThreads <= 16);
  assert.equal(SESSION_OPTIONS.interOpNumThreads, 1);
});

test('SCNet weights copied to another machine under a library root are found without OPENFILM_SEP_MODELS', () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-vocal-roots-'));
  const prevSep = process.env.OPENFILM_SEP_MODELS;
  const prevRoots = process.env.HHAI_SFX_WEIGHTS;
  try {
    delete process.env.OPENFILM_SEP_MODELS;
    process.env.HHAI_SFX_WEIGHTS = dir;
    const model = findModel('scnet');
    const folder = join(dir, 'home-models', 'audio-sep', model.id);
    mkdirSync(folder, { recursive: true });
    const at = join(folder, model.file);
    writeFileSync(at, '');
    truncateSync(at, model.bytes);
    resetVocalWeightsCache();
    assert.equal(findVocalRoot('scnet'), join(dir, 'home-models', 'audio-sep'));
    assert.equal(vocalModelInstalled('scnet'), true);
  } finally {
    resetVocalWeightsCache();
    if (prevSep === undefined) delete process.env.OPENFILM_SEP_MODELS; else process.env.OPENFILM_SEP_MODELS = prevSep;
    if (prevRoots === undefined) delete process.env.HHAI_SFX_WEIGHTS; else process.env.HHAI_SFX_WEIGHTS = prevRoots;
    rmSync(dir, { recursive: true, force: true });
  }
});
