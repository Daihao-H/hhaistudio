// @ts-check
/**
 * Vocal energy for the music editor, from the same SCNet model the separation dialog installs.
 *
 * This is deliberately not a transcription: it separates one vocal stem, measures its short-time level, and turns that
 * into a risk at every bar line. A cut at a bar line where the stem is loud is a cut through a sung note; a cut where
 * the stem is quiet (or absent) is what the planner should prefer. No words, no alignment, no second model.
 *
 * The profile is part of the analysis cache. It costs one SCNet pass (the small model by default), so a machine without
 * the weights gets `{ state: 'missing' }` at once and the music editor keeps working exactly as before.
 */
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { withWorkDir } from '../audio-work.mjs';
import { weightRootChain } from '../local-weights.mjs';
import {
  decodeToStereo, findModel, modelInstalled, separateChannels, separationRoot, SEPARATION_RATE,
} from '../stem-separation.mjs';

/** The default model: the 12.9 MB small SCNet, installed from Settings → Services → local services. */
export const VOCAL_MODEL = 'scnet';
/** How much either side of a cut is looked at. A seam inside a held note is still inside it 150 ms later. */
const WINDOW_S = 0.15;
/** The analysis frame, and how far it moves: 20 ms is longer than a pitch period and short enough for a syllable edge. */
const FRAME_S = 0.02;
const HOP_S = 0.01;

/** @param {number[]} values @param {number} q */
function percentile(values, q) {
  if (!values.length) return -80;
  const sorted = [...values].sort((a, b) => a - b);
  const at = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)));
  return sorted[at];
}

/** @param {number} x @param {number} lo @param {number} hi */
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * Short-time level of a mono signal, in dBFS. Silence is clamped at -80 so a quiet stem never becomes -Infinity.
 * @param {Float32Array} mono @param {number} sampleRate
 */
function frameDb(mono, sampleRate) {
  const size = Math.max(1, Math.round(FRAME_S * sampleRate));
  const hop = Math.max(1, Math.round(HOP_S * sampleRate));
  const count = mono.length >= size ? Math.floor((mono.length - size) / hop) + 1 : 0;
  const out = new Float64Array(count);
  for (let f = 0; f < count; f++) {
    const from = f * hop;
    let sum = 0;
    for (let i = from; i < from + size; i++) {
      const x = mono[i] ?? 0;
      sum += x * x;
    }
    out[f] = Math.max(-80, 20 * Math.log10(Math.sqrt(sum / size) + 1e-8));
  }
  return { db: out, hop: hop / sampleRate };
}

/**
 * Where the vocal stem is actually singing: fill gaps shorter than a breath, drop blips shorter than a syllable.
 * @param {boolean[]} active @param {number} hop
 */
function phrasesOf(active, hop) {
  /** @type {Array<{ from: number, to: number }>} */
  const raw = [];
  let start = -1;
  for (let i = 0; i < active.length; i++) {
    if (active[i] && start < 0) start = i;
    if (!active[i] && start >= 0) { raw.push({ from: start * hop, to: i * hop }); start = -1; }
  }
  if (start >= 0) raw.push({ from: start * hop, to: active.length * hop });
  const merged = [];
  for (const p of raw) {
    const last = merged[merged.length - 1];
    if (last && (p.from - last.to) / hop <= 12) last.to = p.to;
    else merged.push({ ...p });
  }
  return merged.filter((p) => p.to - p.from >= 0.06);
}

/**
 * One bar-line risk: 0 when the vocal stem is below the floor there, 1 when it is clearly singing. The window looks
 * both ways, because a cut has a tail and a head.
 * @param {Float64Array} db @param {number} hop @param {number} at seconds @param {number} thresholdDb @param {number} loudDb
 */
function riskAt(db, hop, at, thresholdDb, loudDb) {
  if (!db.length) return 0;
  const from = Math.max(0, Math.floor((at - WINDOW_S) / hop));
  const to = Math.min(db.length - 1, Math.ceil((at + WINDOW_S) / hop));
  if (to < from) return 0;
  let peak = -80;
  let active = 0;
  for (let i = from; i <= to; i++) {
    if (db[i] > peak) peak = db[i];
    if (db[i] > thresholdDb) active++;
  }
  const level = clamp((peak - (thresholdDb - 9)) / 12, 0, 1);
  const share = active / Math.max(1, to - from + 1);
  /* A phrase with a little air around the cut is less dangerous than the exact note, but still not free. */
  const sing = loudDb > thresholdDb ? clamp((peak - thresholdDb) / Math.max(6, loudDb - thresholdDb), 0, 1) : 0;
  return Math.round(Math.max(level, share * 0.85, sing) * 1000) / 1000;
}

/**
 * Turn a vocal stem into the compact profile the planner reads. Every bar gets a mean level, an active share, and the
 * risk of cutting at each of its two edges.
 * @param {Float32Array[]} channels @param {number} sampleRate @param {any} analysis
 * @param {{ model: string, provider: string, elapsedMs: number }} meta
 */
export function profileFromVocals(channels, sampleRate, analysis, meta) {
  const mono = channels.length > 1
    ? (() => {
      const mixed = new Float32Array(channels[0].length);
      for (const one of channels) for (let i = 0; i < mixed.length; i++) mixed[i] += one[i] / channels.length;
      return mixed;
    })()
    : channels[0] ?? new Float32Array(0);
  const { db, hop } = frameDb(mono, sampleRate);
  const values = Array.from(db);
  const floorDb = percentile(values, 0.2);
  const loudDb = percentile(values, 0.95);
  /* A stem that never rises above its own floor is leakage or silence: no phrase to protect. */
  const quiet = values.length === 0 || loudDb < -52 || loudDb - floorDb < 10;
  const thresholdDb = quiet ? -80 : clamp(Math.max(floorDb + 7, loudDb - 28, -60), -70, loudDb - 3);
  const active = Array.from(db, (x) => !quiet && x > thresholdDb);
  const phrases = phrasesOf(active, hop);
  const bars = analysis.bars ?? [];
  const barDb = [];
  const barActive = [];
  for (let b = 0; b < bars.length; b++) {
    const start = bars[b].start;
    const end = bars[b].end;
    const from = Math.max(0, Math.floor(start / hop));
    const to = Math.min(db.length - 1, Math.ceil(end / hop));
    let sum = 0;
    let n = 0;
    let on = 0;
    for (let i = from; i <= to; i++) { sum += db[i]; n++; if (active[i]) on++; }
    barDb.push(n ? Math.round((sum / n) * 10) / 10 : -80);
    barActive.push(n ? Math.round((on / n) * 1000) / 1000 : 0);
  }
  const barRisk = [];
  for (let b = 0; b < bars.length; b++) {
    /* The first and last bar lines are the track's own edges, never an edit: they stay free. */
    barRisk.push(b === 0 || quiet ? 0 : riskAt(db, hop, bars[b].start, thresholdDb, loudDb));
  }
  barRisk.push(0);
  return {
    version: 1,
    model: meta.model,
    provider: meta.provider,
    elapsedMs: Math.round(meta.elapsedMs),
    state: quiet ? 'quiet' : 'ready',
    thresholdDb: Math.round(thresholdDb * 10) / 10,
    floorDb: Math.round(floorDb * 10) / 10,
    loudDb: Math.round(loudDb * 10) / 10,
    activeRatio: Math.round((active.filter(Boolean).length / Math.max(1, active.length)) * 1000) / 1000,
    phrases: phrases.length,
    barDb,
    barActive,
    barRisk,
  };
}

/** Candidate roots holding `<id>/<file>`: the configured root first, then every weight chain root's
 * `audio-sep/` (and library `home-models/audio-sep/`). Weights copied to a new machine under a different
 * drive letter are found without another download. */
export function vocalWeightRoots() {
  /** @type {string[]} */
  const out = [];
  const push = (/** @type {string} */ r) => { if (r && !out.includes(r)) out.push(r); };
  push(separationRoot());
  for (const { root } of weightRootChain()) {
    if (/audio-sep$/i.test(root)) push(root);
    push(join(root, 'audio-sep'));
    push(join(root, 'home-models', 'audio-sep'));
  }
  return out;
}

/** Short cache so repeated status polls do not re-stat slow or disconnected network shares. */
const foundCache = new Map();
const FOUND_TTL = 15_000;
export function resetVocalWeightsCache() {
  foundCache.clear();
}

/** Resolve the root holding installed weights for `model`, or null. Explicit `root` checks only that root.
 * @param {string} model @param {string} [root] */
export function findVocalRoot(model = VOCAL_MODEL, root) {
  const found = findModel(model);
  if (!found) return null;
  if (root) return modelInstalled(found.id, root) ? root : null;
  const hit = foundCache.get(found.id);
  if (hit && hit.until > Date.now()) return hit.root;
  let resolved = null;
  for (const candidate of vocalWeightRoots()) {
    if (modelInstalled(found.id, candidate)) { resolved = candidate; break; }
  }
  foundCache.set(found.id, { root: resolved, until: Date.now() + FOUND_TTL });
  return resolved;
}

/** Whether the small SCNet's weights are here (the same model the separation dialog installs).
 * @param {string} [model] @param {string} [root] */
export function vocalModelInstalled(model = VOCAL_MODEL, root) {
  return Boolean(findVocalRoot(model, root));
}

/**
 * Run the small SCNet once, for its vocal stem, and build the profile. `state:'missing'` when the weights are not
 * installed: the caller keeps its analysis and simply loses the vocal penalty.
 * @param {string} file
 * @param {any} analysis
 * @param {{
 *   model?: string, root?: string, signal?: AbortSignal,
 *   onProgress?: (progress: number, message: string) => void,
 * }} [options]
 */
export async function vocalProfile(file, analysis, options = {}) {
  const started = performance.now();
  const modelId = options.model ?? VOCAL_MODEL;
  const model = findModel(modelId);
  if (!model) return { state: 'missing', model: modelId, reason: 'unknown-model' };
  const root = findVocalRoot(model.id, options.root);
  if (!root) return { state: 'missing', model: model.id, reason: 'weights-missing' };
  if (options.signal?.aborted) throw new Error('已取消');
  options.onProgress?.(0.02, '正在提取人声…');
  return withWorkDir('music-vocal', async (work) => {
    const channels = await decodeToStereo(file, work, options.signal ?? new AbortController().signal);
    if (options.signal?.aborted) throw new Error('已取消');
    options.onProgress?.(0.1, '正在提取人声…');
    const made = await separateChannels(channels, {
      model,
      root,
      stems: ['vocals'],
      signal: options.signal ?? new AbortController().signal,
      /* Energy needs the level, not a release-grade stem: no overlap between 11 s windows is enough for a 20 ms
         envelope, and about twice as fast as the separation dialog's 0.5. */
      step: 1,
      onProgress: ({ chunk, totalChunks }) => {
        const share = totalChunks > 0 ? Math.min(1, chunk / totalChunks) : 0;
        options.onProgress?.(0.1 + 0.78 * share, totalChunks > 1 ? `正在提取人声…（${chunk}/${totalChunks}）` : '正在提取人声…');
      },
      onLoader: () => { /* separateChannels frees its sessions when the call ends */ },
    });
    const vocals = made.stems.vocals;
    if (!Array.isArray(vocals) || !vocals[0]?.length) return { state: 'failed', model: model.id, reason: 'empty-stem' };
    options.onProgress?.(0.9, '正在计算人声能量…');
    const profile = profileFromVocals(vocals, SEPARATION_RATE, analysis, {
      model: model.id,
      provider: made.provider,
      elapsedMs: performance.now() - started,
    });
    return profile;
  });
}
