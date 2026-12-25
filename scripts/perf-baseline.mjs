#!/usr/bin/env node
// @ts-check
/**
 * One command for the baseline table: the server's opening (perf-open) and the editor window (perf-ui), the same way
 * every time, two runs by default, each figure the median of them.
 *
 *   node scripts/perf-baseline.mjs <project folder> [--runs=2] [--json=path]
 *
 * Nothing is written unless --json is given. A figure present in only some runs (a warm waveform with no sound in the
 * film, a second project) is shown as the median of the runs that had it, with `n` saying how many.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const folder = args.find((one) => !one.startsWith('--'));
if (!folder) {
  console.error('usage: node scripts/perf-baseline.mjs <project folder> [--runs=2] [--json=path]');
  process.exit(2);
}
const runs = Number(args.find((one) => one.startsWith('--runs='))?.split('=')[1] ?? 2);
const jsonAt = args.find((one) => one.startsWith('--json='))?.split('=')[1] ?? null;

/** @param {string} script @param {string[]} more */
function measure(script, more) {
  const out = spawnSync(process.execPath, [join(ROOT, 'scripts', script), folder, ...more], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (out.status !== 0) throw new Error(`${script}: ${out.stderr.trim() || out.status}`);
  const at = out.stdout.indexOf('{');
  if (at < 0) throw new Error(`${script}: no JSON in its answer`);
  return JSON.parse(out.stdout.slice(at));
}

const median = (/** @type {number[]} */ values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length % 2 ? sorted[sorted.length >> 1] : Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2 * 10) / 10;
};

/** Every number in `at`, flattened to dotted paths, keeping the ones the runs share; non-numbers from the first run. */
function flatten(/** @type {unknown} */ value, /** @type {string} */ path = '', /** @type {Record<string, unknown>} */ into = {}) {
  if (Array.isArray(value)) { into[path] = value; return into; }
  if (value && typeof value === 'object') {
    for (const [key, one] of Object.entries(value)) flatten(one, path ? `${path}.${key}` : key, into);
    return into;
  }
  into[path] = value;
  return into;
}

const samples = [];
for (let i = 0; i < runs; i += 1) {
  process.stderr.write(`run ${i + 1}/${runs}: server, window…\n`);
  samples.push({ open: measure('perf-open.mjs', []), ui: measure('perf-ui.mjs', []) });
}

const flat = samples.map((one) => ({ ...flatten(one.open, 'open'), ...flatten(one.ui, 'ui') }));
const keys = Object.keys(flat[0]);
/** @type {Record<string, unknown>} */
const table = {};
for (const key of keys) {
  const values = flat.map((one) => one[key]);
  if (typeof values[0] === 'number') {
    const numbers = values.filter((one) => typeof one === 'number' && Number.isFinite(one));
    table[key] = { median: median(numbers), n: numbers.length };
  } else if (values.every((one) => one === values[0])) table[key] = values[0];
}

const LABELS = {
  'open.files': 'Files in the folder', 'open.media': 'Media files', 'open.filmBytes': 'film.html bytes',
  'open.openProject': 'openProject · ms', 'open.listFiles': 'listFiles · ms', 'open.readFilm': 'read film.html · ms',
  'open.parseFilm': 'parse film.html · ms', 'open.probe10Cold': 'probe 10 media, cold · ms', 'open.probe10Warm': 'probe 10 media, warm · ms',
  'open.waveCold': 'waveform, cold · ms', 'open.waveWarm': 'waveform, warm · ms',
  'ui.clips': 'Clips', 'ui.open.timelineMs': 'open → timeline · ms', 'ui.open.firstClipMs': 'open → first clip · ms',
  'ui.open.clipsDrawn': 'Clips drawn', 'ui.longTasks.count': 'Long tasks in the first seconds', 'ui.longTasks.worstMs': 'Longest task · ms',
  'ui.heap.afterOpen.heapMb': 'JS heap after open · MB', 'ui.heap.afterOpen.nodes': 'DOM nodes after open',
};
const cell = (/** @type {unknown} */ one) => {
  if (one && typeof one === 'object' && 'median' in one) {
    const it = /** @type {{ median: number, n: number }} */ (one);
    return `${it.median}${it.n < runs ? ` (n=${it.n})` : ''}`;
  }
  return String(one ?? '—');
};
console.log(`| Baseline · ${folder} · ${runs} run(s) | |`);
console.log('|---|---:|');
for (const [key, label] of Object.entries(LABELS)) if (key in table) console.log(`| ${label} | ${cell(table[key])} |`);
const other = Object.keys(table).filter((key) => !(key in LABELS));
if (other.length) {
  console.log('\n| Other | |');
  console.log('|---|---:|');
  for (const key of other) console.log(`| ${key} | ${cell(table[key])} |`);
}
if (jsonAt) {
  const at = jsonAt.startsWith('.') ? join(ROOT, jsonAt) : jsonAt;
  writeFileSync(at, `${JSON.stringify({ folder, runs, at: new Date().toISOString(), samples, table }, null, 2)}\n`);
  console.log(`\nJSON → ${at} (${dirname(at)})`);
}
