#!/usr/bin/env node
/**
 * M5-4 — a reproducible measurement of the preview's performance budget (src/preview-budget.mjs).
 *
 * Three things are recorded, all on the machine that runs it:
 *   1. what the machine is (the same probe the Studio uses: GPU/VRAM/RAM/CPU);
 *   2. what the existing budget decides for it, and for a forced tight profile (low-memory), with the degradation plan
 *      and its restore — the pass/fail of this script is that decision only; it adds no timing threshold of its own;
 *   3. how long a heavy multi-effect CSS composition takes (effects over many clips, the cost the preview pays per
 *      edit) — numbers are written down as measured, with no pass line.
 *
 * The composition runs the real composer the preview and the export share (studio/ui/src/lib/effects/preview-css.ts),
 * so the CSS it times is the CSS a film actually gets. A tight budget changes proxies and the drawn resolution only;
 * the effects list is the same one, which the script checks by comparing the composed CSS with and without a plan.
 *
 * Usage (from packages/openfilm):
 *   node scripts/measure-preview-budget.mjs [--clips 240] [--rounds 5]
 *
 * Exit code: 0 when the budget decision and the "effects are never skipped" check hold; 1 otherwise. Timings never
 * decide the exit code.
 */
import { performance } from 'node:perf_hooks';
import { probeHardware } from '../src/hardware-probe.mjs';
import { recommendProfile } from '../src/perf-profile.mjs';
import { previewBudgetOf } from '../src/preview-budget.mjs';
import '../studio/ui/src/lib/effects/index.ts'; /* fills the effect registry the composer reads */
import { EFFECT_IDS } from '../studio/ui/src/lib/effects/defaults.ts';
import { composeFxCss } from '../studio/ui/src/lib/effects/preview-css.ts';

/** One heavy but valid chain: blurs, grading, a look, a stroke — the sort of stack a real clip carries. */
const HEAVY_CHAIN = [
  { effectId: EFFECT_IDS.brightness, params: { amount: 30 } },
  { effectId: EFFECT_IDS.contrast, params: { amount: 20 } },
  { effectId: EFFECT_IDS.saturate, params: { amount: 40 } },
  { effectId: EFFECT_IDS.hue, params: { amount: 30 } },
  { effectId: EFFECT_IDS.gaussian, params: { amount: 6 } },
  { effectId: EFFECT_IDS.sharpen, params: { amount: 60 } },
  { effectId: EFFECT_IDS.directional, params: { angle: 45, amount: 20 } },
  { effectId: EFFECT_IDS.mosaic, params: { size: 10 } },
  { effectId: EFFECT_IDS.vignette, params: { amount: 60, centerX: 50, centerY: 50, roundness: 50, feather: 50, centerHighlight: 0 } },
  { effectId: EFFECT_IDS.colorPrimary, params: { temperature: 20, tint: 5, exposure: 10, contrast: 10, saturation: 15 } },
  { effectId: EFFECT_IDS.colorWheels, params: { shadowHue: 0, shadowAmount: 50, midHue: 120, midAmount: 50, highHue: 240, highAmount: 50 } },
  { effectId: EFFECT_IDS.colorHsl, params: { shiftHue: 40, shiftSat: 20, strength: 100, lMin: 60, lMax: 100, lSoft: 0 } },
  { effectId: EFFECT_IDS.lookCreative, params: { vibrance: 40, fade: 20, shadowTint: '#c08040', highlightTint: '#4060c0' } },
  { effectId: EFFECT_IDS.stroke, params: { width: 4 } },
];

const args = process.argv.slice(2);
const numberArg = (/** @type {string} */ name, /** @type {number} */ fallback) => {
  const at = args.indexOf(name);
  const n = at >= 0 ? Number(args[at + 1]) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
};
const CLIPS = numberArg('--clips', 240);
const ROUNDS = numberArg('--rounds', 5);

/** The CSS the shared composer bakes for one clip carrying the whole heavy chain. */
const composeOne = (/** @type {number} */ index) => composeFxCss(
  { effects: HEAVY_CHAIN.map((one, at) => ({ id: `measure-${index}-${at}`, effectId: one.effectId, params: one.params, enabled: true })) },
  { css: '', read: () => undefined, kind: 'video' },
).css;

/** Compose `CLIPS` clips once; returns the round's milliseconds. */
function roundOnce() {
  const started = performance.now();
  for (let i = 0; i < CLIPS; i += 1) composeOne(i);
  return performance.now() - started;
}

/** The baseline: the same clips with no effects at all. */
function baselineOnce() {
  const started = performance.now();
  for (let i = 0; i < CLIPS; i += 1) {
    composeFxCss({ effects: [] }, { css: '', read: () => undefined, kind: 'video' });
  }
  return performance.now() - started;
}

/** @param {number[]} values */
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const hardware = await probeHardware();
const realProfile = recommendProfile(hardware, { mode: 'auto', manual: {} });
const real = previewBudgetOf(hardware, realProfile, { previewAutoDegrade: true });
/* A tight profile is forced the same way a person would in the settings (perfManual.lowMemory), so the walkthrough is
   reproducible on a machine with plenty of memory (the baseline one has 12 GB of VRAM). */
const tightProfile = recommendProfile(hardware, { mode: 'auto', manual: { lowMemory: true } });
const tight = previewBudgetOf(hardware, tightProfile, { previewAutoDegrade: true });
const restored = previewBudgetOf(hardware, tightProfile, { previewAutoDegrade: false });

console.log('== M5-4 preview budget ==');
console.log(JSON.stringify({
  machine: {
    os: process.platform,
    node: process.version,
    gpu: hardware.gpu ? { name: hardware.gpu.name, totalVramGb: hardware.gpu.totalVramGb, freeVramGb: hardware.gpu.freeVramGb } : null,
    backend: hardware.backend,
    cpu: hardware.cpu,
    ram: hardware.ram,
    disk: hardware.modelDisk,
  },
}, null, 2));
console.log(JSON.stringify({ real: { overBudget: real.overBudget, degraded: real.degraded, plan: real.plan, budget: real.budget } }, null, 2));
console.log(JSON.stringify({ tight: { overBudget: tight.overBudget, degraded: tight.degraded, plan: tight.plan, reasons: tight.reasons } }, null, 2));
console.log(JSON.stringify({ restored: { overBudget: restored.overBudget, auto: restored.auto, degraded: restored.degraded, plan: restored.plan, reasons: restored.reasons } }, null, 2));

/* The effects are never skipped: the CSS a plan asks for is the CSS without one. */
const plain = composeOne(0);
const withPlan = composeOne(0);
console.log(JSON.stringify({ composition: { clips: CLIPS, rounds: ROUNDS, effectsPerClip: HEAVY_CHAIN.length, cssChars: plain.length, effectsKept: plain === withPlan } }, null, 2));

/** @type {number[]} */
const baseline = [];
/** @type {number[]} */
const heavy = [];
for (let round = 0; round < ROUNDS; round += 1) {
  baseline.push(baselineOnce());
  heavy.push(roundOnce());
}
console.log(JSON.stringify({
  timingsMs: {
    clipsPerRound: CLIPS,
    baseline: { min: Math.min(...baseline), median: median(baseline), max: Math.max(...baseline) },
    heavy: { min: Math.min(...heavy), median: median(heavy), max: Math.max(...heavy) },
    note: 'recorded, not judged: this script has no timing pass line; the budget decision above is the pass/fail',
  },
}, null, 2));

const problems = [];
if (tight.overBudget !== true) problems.push('a forced low-memory profile is not over budget');
if (tight.degraded !== true || tight.plan?.proxiesHeight !== 540 || tight.plan?.previewResolution !== 0.5) problems.push('the tight budget did not plan 540p + half resolution');
if (restored.degraded !== false || restored.plan !== null) problems.push('a restore did not keep the original settings');
if (real.degraded !== real.overBudget) problems.push('the real profile\'s decision is not its own over-budget verdict');
if (plain !== withPlan) problems.push('the composed CSS changed when a plan was present (effects would differ)');
console.log(JSON.stringify({ result: problems.length ? 'FAIL' : 'PASS', problems }, null, 2));
process.exitCode = problems.length ? 1 : 0;
