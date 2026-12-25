// @ts-check
/**
 * P4 acceptance: does the SCNet vocal-energy penalty actually change the seams it is meant to protect?
 *
 *   node scripts/music-edit-vocal-bench.mjs "C:\\path\\to\\wavs" [--limit=6]
 *
 * The same analysis is planned twice: once with the profile, once with `vocalRisk` removed. The score is the share of
 * non-adjacent seams whose risk is at least 0.5, plus mean risk; target error is checked so P4 did not buy vocal
 * continuity by moving away from the requested length. It needs the SCNet weights and real audio, so it is not in
 * `pnpm test`.
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { analyzeTrack, planAll } from '../src/music-edit/index.mjs';

const dir = process.argv[2];
if (!dir) {
  console.error('用法：node scripts/music-edit-vocal-bench.mjs "<wav 目录>" [--limit=N]');
  process.exit(2);
}
const limitArg = process.argv.find((x) => x.startsWith('--limit='));
const limit = limitArg ? Math.max(1, Number(limitArg.slice(8)) || 0) : Infinity;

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
  if (unique.length >= limit) break;
}

/** @param {any} plan @param {any} analysis */
function riskOf(plan, analysis) {
  let seams = 0;
  let high = 0;
  let sum = 0;
  let max = 0;
  for (const v of plan.versions) {
    for (let i = 1; i < v.segments.length; i++) {
      const a = v.segments[i - 1];
      const b = v.segments[i];
      if (b.firstBar === a.lastBar + 1) continue;
      const r = typeof analysis.vocalRisk === 'function' ? analysis.vocalRisk(a.lastBar, b.firstBar) : 0;
      seams++;
      sum += r;
      if (r >= 0.5) high++;
      if (r > max) max = r;
    }
  }
  return { seams, high, mean: seams ? +(sum / seams).toFixed(3) : 0, max: +max.toFixed(3) };
}

const cache = mkdtempSync(join(tmpdir(), 'music-vocal-bench-'));
const rows = [];
const started = performance.now();
try {
  for (const name of unique) {
    const t0 = performance.now();
    const result = await analyzeTrack(join(dir, name), { cacheDir: cache });
    const analyzed = performance.now() - t0;
    const targets = [0.72, 1.15];
    const row = {
      name,
      duration: result.summary.durationMs / 1000,
      bpm: result.summary.bpm,
      bars: result.summary.bars,
      analyzeMs: Math.round(analyzed),
      vocal: result.summary.vocal ?? null,
      targets: {},
    };
    for (const ratio of targets) {
      const targetMs = Math.round(result.summary.durationMs * ratio);
      const withVocal = planAll(result.analysis, targetMs);
      const noVocal = { ...result.analysis };
      delete noVocal.vocalRisk;
      const without = planAll(noVocal, targetMs);
      row.targets[String(ratio)] = {
        targetMs,
        actualMs: withVocal.actualMs,
        errorBars: +((withVocal.actualMs - targetMs) / withVocal.barMs).toFixed(2),
        with: riskOf(withVocal, result.analysis),
        without: riskOf(without, result.analysis),
        paths: new Set(withVocal.versions.map((v) => v.segments.map((s) => `${s.firstBar}-${s.lastBar}`).join(','))).size,
        warning: withVocal.warnings.some((w) => w.includes('人声')),
      };
    }
    rows.push(row);
    const short = row.targets['0.72'];
    const long = row.targets['1.15'];
    console.log(`${name}\t${row.duration.toFixed(1)}s\tvocal ${row.vocal?.state ?? '—'}\tshort high ${short.without.high}->${short.with.high}\tlong high ${long.without.high}->${long.with.high}`);
  }
} finally {
  rmSync(cache, { recursive: true, force: true });
}

const total = (performance.now() - started) / 1000;
const all = rows.flatMap((r) => Object.values(r.targets));
const sum = (key, side) => all.reduce((n, t) => n + t[side][key], 0);
console.log(`\n${rows.length} 首 · ${total.toFixed(1)} s · 高风险剪接 ${sum('high', 'without')} → ${sum('high', 'with')} · 平均风险 ${(sum('mean', 'without') / all.length).toFixed(3)} → ${(sum('mean', 'with') / all.length).toFixed(3)}`);
console.log(JSON.stringify({ rows, totalSeconds: total, targets: all.length }, null, 2));
