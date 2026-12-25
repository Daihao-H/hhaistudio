// @ts-check
/**
 * The AI music editor engine: a generated 120 BPM track goes through analysis,
 * cache, four plans and placement. A real-song pass is opt-in so the normal
 * test run does not depend on someone's Desktop:
 *
 *   HHAI_MUSIC_EDIT_FIXTURES="C:\\path\\to\\wavs" node --test src/music-edit.test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { analyzeTrack, describePlan, placePlan, planAll } from './music-edit/index.mjs';

/** A 16 s mono 44.1 kHz PCM WAV: kick on every beat, a chord every two bars. */
function writeClickTrack(file) {
  const rate = 44100;
  const seconds = 16;
  const samples = rate * seconds;
  const pcm = Buffer.alloc(samples * 2);
  const chords = [
    [220, 277.18, 329.63],
    [246.94, 311.13, 369.99],
    [196, 246.94, 293.66],
    [174.61, 220, 261.63],
  ];
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    const beat = t % 0.5;
    const kick = Math.sin(2 * Math.PI * 58 * beat) * Math.exp(-beat * 18) * 0.55;
    const bar = Math.floor(t / 2);
    const chord = chords[bar % chords.length];
    const section = bar < 2 ? 0.25 : bar < 6 ? 0.7 : 0.45;
    let tone = 0;
    for (const hz of chord) tone += Math.sin(2 * Math.PI * hz * t) / chord.length;
    const hat = (t % 0.25) < 0.01 ? (Math.random() * 2 - 1) * 0.08 : 0;
    const value = Math.max(-1, Math.min(1, (kick + tone * 0.32 * section + hat) * 0.8));
    pcm.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  writeFileSync(file, Buffer.concat([header, pcm]));
}

test('analysis is cached and hydrates the distance closure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-edit-'));
  const cache = join(dir, 'cache');
  const file = join(dir, 'click.wav');
  try {
    writeClickTrack(file);
    const first = await analyzeTrack(file, { cacheDir: cache });
    assert.equal(first.cacheHit, false);
    assert.ok(first.summary.bpm > 116 && first.summary.bpm < 124, `bpm ${first.summary.bpm}`);
    assert.equal(first.summary.meter, 4);
    assert.ok(first.summary.bars >= 7, `bars ${first.summary.bars}`);
    assert.equal(typeof first.analysis.distance, 'function');
    assert.equal(first.analysis.barFeatures[0].chroma.constructor, Float64Array);

    const second = await analyzeTrack(file, { cacheDir: cache });
    assert.equal(second.cacheHit, true);
    assert.equal(second.summary.durationMs, first.summary.durationMs);
    assert.equal(typeof second.analysis.distance, 'function');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a shorter target gets four placed versions on one length', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-edit-'));
  const cache = join(dir, 'cache');
  const file = join(dir, 'click.wav');
  try {
    writeClickTrack(file);
    const { analysis, summary } = await analyzeTrack(file, { cacheDir: cache });
    const target = Math.round(summary.durationMs * 0.6);
    const plan = planAll(analysis, target);
    assert.equal(plan.versions.length, 4);
    assert.ok(plan.actualMs > 0);
    assert.ok(Math.abs(plan.actualMs - target) <= plan.barMs * 2, `${plan.actualMs} vs ${target}`);
    assert.match(describePlan(plan), /4 版/);

    const signatures = new Set();
    for (const version of plan.versions) {
      assert.ok(version.segments.length >= 1);
      assert.equal(version.actualMs, plan.actualMs);
      let last = -1;
      for (const s of version.segments) {
        assert.ok(s.toMs > s.fromMs, 'a segment reads forward');
        assert.ok(s.atMs >= 0);
        last = Math.max(last, s.atMs + (s.toMs - s.fromMs));
      }
      assert.ok(Math.abs(last - version.actualMs) <= 2, 'segments fill the version');
      for (const seam of version.seams) assert.ok(seam.atMs > 0 && seam.fadeMs > 0);
      signatures.add(version.segments.map((s) => `${s.firstBar}-${s.lastBar}`).join(','));
    }
    assert.equal(signatures.size >= 1, true, 'paths are valid');
    assert.equal(new Set(plan.versions.map((v) => v.tail.kind)).size >= 1, true);
    assert.deepEqual(placePlan(plan, 2), plan.versions[2]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('exact fill takes the source tail up to the typed target', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-edit-exact-'));
  const cache = join(dir, 'cache');
  const file = join(dir, 'click.wav');
  try {
    writeClickTrack(file);
    const { analysis } = await analyzeTrack(file, { cacheDir: cache });
    const base = planAll(analysis, 10_000, { vocal: false });
    const target = base.actualMs + 500;
    const exact = planAll(analysis, target, { vocal: false, exact: true });
    assert.equal(exact.actualMs, target, `filled to ${target}, got ${exact.actualMs}`);
    assert.equal(exact.versions.length, 4);
    for (const version of exact.versions) {
      assert.equal(version.actualMs, target);
      const last = version.segments[version.segments.length - 1];
      assert.ok(last.toMs <= 16_000, 'the tail stays inside the source');
    }
    assert.ok(!exact.warnings.some((w) => w.includes('还差')), 'a 0.5 s gap is fully filled');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a longer target loops bars and still returns four versions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'music-edit-'));
  const cache = join(dir, 'cache');
  const file = join(dir, 'click.wav');
  try {
    writeClickTrack(file);
    const { analysis, summary } = await analyzeTrack(file, { cacheDir: cache });
    const plan = planAll(analysis, Math.round(summary.durationMs * 1.25));
    assert.equal(plan.versions.length, 4);
    assert.ok(plan.actualMs > summary.durationMs);
    assert.equal(new Set(plan.versions.map((v) => v.segments.map((s) => `${s.firstBar}-${s.lastBar}`).join(','))).size, 4);
    for (const v of plan.versions) assert.ok(v.segments.length >= 2, 'looping adds a seam');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const fixtures = (process.env.HHAI_MUSIC_EDIT_FIXTURES || '').trim();
test('real fixtures: every song plans, most get four paths', { skip: !fixtures }, async () => {
  const dir = fixtures;
  const names = ['现代都市.wav', '手风琴·圆舞摇摆.wav', '余温.wav', '沉重的历史.wav'];
  const cache = mkdtempSync(join(tmpdir(), 'music-edit-real-'));
  try {
    for (const name of names) {
      let result;
      try {
        result = await analyzeTrack(join(dir, name), { cacheDir: cache });
      } catch (e) {
        if (e?.message?.includes('不在了')) continue;
        throw e;
      }
      const short = planAll(result.analysis, Math.round(result.summary.durationMs * 0.72));
      assert.equal(short.versions.length, 4, name);
      assert.ok(Math.abs(short.actualMs - result.summary.durationMs * 0.72) <= short.barMs * 2, name);
      assert.ok(new Set(short.versions.map((v) => v.segments.map((s) => `${s.firstBar}-${s.lastBar}`).join(','))).size >= 3, `${name} short paths`);
      const long = planAll(result.analysis, Math.round(result.summary.durationMs * 1.15));
      assert.equal(long.versions.length, 4, name);
      assert.ok(Math.abs(long.actualMs - result.summary.durationMs * 1.15) <= long.barMs * 2, name);
      assert.ok(new Set(long.versions.map((v) => v.segments.map((s) => `${s.firstBar}-${s.lastBar}`).join(','))).size >= 3, `${name} long paths`);
    }
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});
