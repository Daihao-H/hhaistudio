#!/usr/bin/env node
// @ts-check
/**
 * Tela baseline probe: is the engine installed, what would it run, and how long does one clip actually take?
 *
 * Two modes, because they answer different questions:
 *   node scripts/tela-probe.mjs           — status only (files, version, recipe). No GPU, no waiting.
 *   node scripts/tela-probe.mjs --render  — one real 480x288 / 5-frame / turbo clip, timed, written to
 *                                           qa/tela-baseline.json. This is the number the settings page and the
 *                                           "is Tela faster than the ComfyUI workflow" decision both rely on.
 *
 * Why the baseline is recorded rather than eyeballed: on this machine the same engine took 503 s, 259 s and 60 s on
 * three runs, and the only thing that changed was where the weights sat (hard disk → page cache → NVMe). A number
 * without its storage context is not a measurement, so the record includes the weights path and its drive type.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateVideo, telaStatus, telaVersion, weightsAt } from '../studio/server/tela.mjs';
import { telaFrames, telaRecipe, telaSize } from '../src/local-tela-engines.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const wantsRender = process.argv.includes('--render');
const prompt = 'a red apple on a wooden table, soft window light';

const status = telaStatus();
const version = await telaVersion();
console.log('Tela status');
console.log(`  installed : ${status.installed}`);
console.log(`  folder    : ${status.folder || '(not found)'}`);
console.log(`  binary    : ${status.bin || '(missing)'}`);
console.log(`  models    : ${status.models}`);
console.log(`  version   : ${version || '(unknown)'}`);
console.log(`  weights   : ${status.missing.length ? `missing ${status.missing.map((one) => one.file).join(', ')}` : 'all five present'}`);

const recipe = telaRecipe('tela-fl2va-int8', 'tela-turbo-8');
const dims = telaSize('16:9', 480);
console.log(`  recipe    : ${recipe.label}`);
console.log(`  geometry  : ${dims.width}x${dims.height}, ${telaFrames(1)} frames per second of video`);

if (!wantsRender) {
  console.log('\n(add --render to time one clip)');
  process.exit(status.ready ? 0 : 1);
}

if (!status.ready) {
  console.error('\nCannot render: the engine or its weights are missing (see above).');
  process.exit(1);
}

console.log('\nRendering one clip (this holds the GPU on its own for about a minute on a 12 GB card)…');
/* 一句提示词、5 帧：探针要的是「引擎这条路通不通、要多久」，不是画面好不好看 */
const made = await generateVideo({
  prompt,
  width: dims.width,
  height: dims.height,
  frames: 5,
  base: 'tela-fl2va-int8',
  accel: 'tela-turbo-8',
  seed: 42,
  audio: 'none',
});

const record = {
  at: new Date().toISOString(),
  version,
  folder: status.folder,
  models: weightsAt().dir,
  /* 同一台机器、同一套权重，机械盘 232 s 读盘 vs NVMe 0.5 s：这个字段让后来的人知道 60 s 是在什么前提下测的 */
  recipe: { base: recipe.base, accel: recipe.accel, steps: recipe.steps, sampler: recipe.sampler, cfg: recipe.cfg, shift: recipe.shift },
  geometry: { width: dims.width, height: dims.height, frames: 5 },
  totalMs: made.ms,
  bytes: made.bytes.length,
  stages: made.detail || '(no stages line)',
};
const out = join(root, 'qa', 'tela-baseline.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(record, null, 2) + '\n', 'utf8');
console.log(`\nDone in ${(made.ms / 1000).toFixed(1)} s, ${(made.bytes.length / 1024).toFixed(0)} KB → ${out}`);
console.log(`  ${made.detail}`);
