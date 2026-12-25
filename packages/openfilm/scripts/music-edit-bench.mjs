// @ts-check
/**
 * Batch check for the music editor on a folder of songs:
 *
 *   node scripts/music-edit-bench.mjs "C:\\path\\to\\wavs"
 *
 * It reports, per unique song, analysis time, BPM/metre, bars, sections, and
 * whether the short (0.72×) and long (1.15×) targets produce four versions,
 * how many paths differ, and the error in bars. The 24-song P0b acceptance run
 * used this file; it is not part of `pnpm test` because it needs real audio.
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { analyzeTrack, planAll } from '../src/music-edit/index.mjs';

const dir = process.argv[2];
if (!dir) {
  console.error('用法：node scripts/music-edit-bench.mjs "<wav 目录>"');
  process.exit(2);
}

const files = readdirSync(dir)
  .filter((f) => /\.(wav|mp3|m4a|flac|aiff?|ogg)$/i.test(f))
  .map((f) => ({ f, base: f.replace(/\s*\(\d+\)\.(wav|mp3|m4a|flac|aiff?|ogg)$/i, '.$1').toLowerCase() }))
  .sort((a, b) => a.f.length - b.f.length || a.f.localeCompare(b.f));
const unique = [];
const seen = new Set();
for (const x of files) {
  if (seen.has(x.base)) continue;
  seen.add(x.base);
  unique.push(x.f);
}

const cache = mkdtempSync(join(tmpdir(), 'music-edit-bench-'));
const rows = [];
const started = performance.now();
try {
  for (const name of unique) {
    const t0 = performance.now();
    const result = await analyzeTrack(join(dir, name), { cacheDir: cache });
    const analyzed = performance.now() - t0;
    const shortTarget = Math.round(result.summary.durationMs * 0.72);
    const longTarget = Math.round(result.summary.durationMs * 1.15);
    const short = planAll(result.analysis, shortTarget);
    const long = planAll(result.analysis, longTarget);
    const paths = (/** @type {any} */ p) => new Set(p.versions.map((/** @type {any} */ v) => v.segments.map((/** @type {any} */ s) => `${s.firstBar}-${s.lastBar}`).join(','))).size;
    rows.push({
      name,
      duration: result.summary.durationMs / 1000,
      bpm: result.summary.bpm,
      meter: result.summary.meter,
      bars: result.summary.bars,
      sections: result.summary.sections,
      analyzeMs: Math.round(analyzed),
      cacheHit: result.cacheHit,
      short: {
        actual: short.actualMs / 1000,
        errorBars: (short.actualMs - shortTarget) / short.barMs,
        paths: paths(short),
        versions: short.versions.length,
      },
      long: {
        actual: long.actualMs / 1000,
        errorBars: (long.actualMs - longTarget) / long.barMs,
        paths: paths(long),
        versions: long.versions.length,
      },
    });
    console.log(`${name}\t${(result.summary.durationMs / 1000).toFixed(1)}s\t${result.summary.bpm.toFixed(1)} BPM ${result.summary.meter}/4\t${result.summary.bars} bars\t${result.summary.sections} sections\tshort ${paths(short)}/4\tlong ${paths(long)}/4`);
  }
} finally {
  rmSync(cache, { recursive: true, force: true });
}

const total = (performance.now() - started) / 1000;
const short4 = rows.filter((r) => r.short.paths === 4).length;
const long4 = rows.filter((r) => r.long.paths === 4).length;
const shortMax = Math.max(...rows.map((r) => Math.abs(r.short.errorBars)));
const longMax = Math.max(...rows.map((r) => Math.abs(r.long.errorBars)));
console.log(`\n${rows.length} 首 · 总耗时 ${total.toFixed(1)} s · 缩短 4/4：${short4}/${rows.length} · 加长 4/4：${long4}/${rows.length}`);
console.log(`最大时长误差：缩短 ${shortMax.toFixed(2)} 小节 / 加长 ${longMax.toFixed(2)} 小节`);
console.log(JSON.stringify({ rows, totalSeconds: total, short4, long4, shortMax, longMax }, null, 2));
