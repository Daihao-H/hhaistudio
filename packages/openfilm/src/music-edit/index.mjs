// @ts-check
/**
 * AI music editor engine: one analysis, four plans, placed on bar lines.
 *
 * The heavy analysis is `musicfit`'s `analyze()` (MIT, vendored in `engine/`). The
 * planning has two levels because musicfit's own DP always finds the cheapest
 * path to a shorter length: that path is "play from bar 0 and stop", i.e. trim
 * the tail. DaVinci removes sections and keeps the ending, so `planSections()`
 * first chooses which whole sections stay, then `plan4()` handles the longer
 * (loop/repeat) case and anything the section planner cannot cover.
 *
 * Public shape (all times in milliseconds, all numbers JSON-safe):
 *
 *   analyzeTrack(file) -> { analysis, summary }
 *   planAll(analysis, targetMs) -> {
 *     engine, targetMs, actualMs, bpm, meter, barMs, confidence, warnings,
 *     versions: [{ profile, strategy, segments, seams, tail }]
 *   }
 *   placePlan(plan, selected = 0) -> that version, without private fields
 *
 * `analysis` is serializable through `packAnalysis()`; `distance` is rebuilt on
 * load because it is a closure over the bar features.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { ffmpegPrograms } from '../ffmpeg-bin.mjs';
import { vocalModelInstalled, vocalProfile } from './vocal.mjs';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = join(HERE, 'engine');

const { decode } = require(join(ENGINE_DIR, 'audio.js'));
const { analyze, barDistance } = require(join(ENGINE_DIR, 'analyze.js'));
const { plan: planBarsBase } = require(join(ENGINE_DIR, 'plan4.cjs'));
const { planSections } = require(join(ENGINE_DIR, 'plan-sections.cjs'));

export const ENGINE = 'musicfit@0.3.6+hhai.2';
const CACHE_VERSION = 3;
const FADE_MS = 30;

/** The four weights the product settled on, short targets (section planner). */
const SHORT_PROFILES = [
  { profile: 'structure', weights: { transition: 6, phrase: 2, energy: 1, vocal: 3 } },
  { profile: 'ending', weights: { length: 8, transition: 5, phrase: 1, repeat: 0.5, energy: 0.5, vocal: 2.5 } },
  { profile: 'groove', weights: { length: 8, transition: 2, phrase: 0, repeat: 0.3, energy: 4, vocal: 1.5 } },
  { profile: 'harmony', weights: { length: 8, transition: 9, phrase: 2, repeat: 1.5, energy: 1, vocal: 5 } },
];

/** The four weights for targets at or longer than the source (bar planner). */
const LONG_PROFILES = [
  { profile: 'structure', weights: { vocal: 3 } },
  { profile: 'ending', weights: { endAlt: 0.05, phrase2: 0.2, phrase1: 0.5, section: 0.5, seam: 0.55, vocal: 2.5 } },
  { profile: 'groove', weights: { phrase2: 0, phrase1: 0, section: 0, unlike: 0.5, seam: 0.4, cross: 0.15, keep: 64, vocal: 1.5 } },
  { profile: 'harmony', weights: { unlike: 2.4, cross: 0.6, seam: 0.85, phrase2: 0.5, phrase1: 1, section: 0.4, vocal: 5 } },
];

/** Where analysis caches live, unless the caller names a folder. */
export function defaultCacheDir() {
  if (process.platform === 'win32') {
    const base = (process.env.LOCALAPPDATA || '').trim() || join(homedir(), 'AppData', 'Local');
    return join(base, 'HHAIStudio', 'cache', 'music-edit');
  }
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'HHAIStudio', 'music-edit');
  return join((process.env.XDG_CACHE_HOME || '').trim() || join(homedir(), '.cache'), 'hhai-studio', 'music-edit');
}

/** Point musicfit at Studio's own ffmpeg when the app has one. */
export function useStudioFfmpeg() {
  if (process.env.FFMPEG_PATH) return;
  const programs = ffmpegPrograms();
  if (programs.dir) process.env.FFMPEG_PATH = programs.ffmpeg;
}

/** @param {string} file */
function stampOf(file) {
  const at = resolve(file);
  let stat;
  try {
    stat = statSync(at);
  } catch {
    throw new Error(`音频文件不在了：${file}`);
  }
  if (!stat.isFile()) throw new Error(`不是一个音频文件：${file}`);
  return { file: at, stat };
}

/** @param {{ file: string, stat: import('node:fs').Stats }} stamp */
function hashOf(stamp) {
  return createHash('sha1')
    .update(`${stamp.file}\0${stamp.stat.size}\0${stamp.stat.mtimeMs}\0${ENGINE}\0${CACHE_VERSION}`)
    .digest('hex');
}

/** Turn typed arrays into JSON-safe arrays; keep only what planning needs. @param {any} a */
export function packAnalysis(a) {
  return {
    v: CACHE_VERSION,
    engine: ENGINE,
    duration: a.duration,
    meter: a.meter,
    warnings: Array.isArray(a.warnings) ? a.warnings : [],
    audible: a.audible,
    loud: a.loud,
    tempo: a.tempo,
    confidence: a.confidence,
    beats: Array.from(a.beats || []),
    downbeatPhase: a.downbeatPhase,
    bars: a.bars,
    barFeatures: (a.barFeatures || []).map((/** @type {any} */ f) => ({
      ...f,
      chroma: Array.from(f.chroma || []),
      timbre: Array.from(f.timbre || []),
      rhythm: Array.from(f.rhythm || []),
    })),
    sections: Array.from(a.sections || []),
    novelty: Array.from(a.novelty || []),
    mode: a.mode,
    unitBars: a.unitBars,
    blockSeconds: a.blockSeconds,
    start: a.start,
    ending: a.ending,
    drop: a.drop,
    ...(a.vocal ? { vocal: a.vocal } : {}),
  };
}

/** Rebuild the closure `plan()` needs after a cache read. @param {any} packed */
export function hydrateAnalysis(packed) {
  const barFeatures = (packed.barFeatures || []).map((/** @type {any} */ f) => ({
    ...f,
    chroma: Float64Array.from(f.chroma || []),
    timbre: Float64Array.from(f.timbre || []),
    rhythm: Float64Array.from(f.rhythm || []),
  }));
  const vocal = packed.vocal && Array.isArray(packed.vocal.barRisk) ? { ...packed.vocal } : null;
  /** @type {any} */
  const analysis = {
    ...packed,
    barFeatures,
    novelty: Float64Array.from(packed.novelty || []),
    distance: barDistance(barFeatures),
    ...(vocal ? { vocal } : {}),
  };
  if (vocal) {
    /* A seam leaves the tail of bar `fromBar` and enters the head of `toBar`; either side can cut a sung note. */
    analysis.vocalRisk = (/** @type {number} */ fromBar, /** @type {number} */ toBar) => {
      const at = (/** @type {number} */ i) => vocal.barRisk[Math.max(0, Math.min(vocal.barRisk.length - 1, i))] ?? 0;
      return Math.max(at(fromBar + 1), at(toBar));
    };
  }
  return analysis;
}

/**
 * Analysis for one audio file, cached by path + size + mtime + engine version.
 * @param {string} file
 * @param {{
 *   cacheDir?: string, force?: boolean, signal?: AbortSignal, vocal?: boolean, vocalModel?: string, vocalRoot?: string,
 *   onProgress?: (progress: number, message: string) => void,
 * }} [options]
 */
export async function analyzeTrack(file, options = {}) {
  useStudioFfmpeg();
  const stamp = stampOf(file);
  const srcHash = hashOf(stamp);
  const cacheDir = options.cacheDir || defaultCacheDir();
  const cacheFile = join(cacheDir, `${srcHash}.json`);

  if (!options.force) {
    try {
      const packed = JSON.parse(readFileSync(cacheFile, 'utf8'));
      const wantsVocal = options.vocal !== false;
      const missingVocal = wantsVocal && !packed?.vocal;
      const vocalNowInstalled = wantsVocal && packed?.vocal?.state === 'missing' && vocalModelInstalled(options.vocalModel, options.vocalRoot);
      if (packed?.v === CACHE_VERSION && packed?.engine === ENGINE && packed?.duration > 0 && !missingVocal && !vocalNowInstalled) {
        return {
          analysis: hydrateAnalysis(packed),
          summary: summaryOf(packed, { cacheHit: true, srcHash, elapsedMs: 0 }),
          srcHash,
          cacheHit: true,
        };
      }
    } catch {
      /* no cache, or a broken one: analyze again */
    }
  }

  if (options.signal?.aborted) throw new Error('已取消');
  const started = performance.now();
  options.onProgress?.(0.01, '正在听这首歌…');
  const mono = await decode(stamp.file, { rate: 24000, channels: 1 });
  if (options.signal?.aborted) throw new Error('已取消');
  options.onProgress?.(0.08, '正在分析节拍与段落…');
  const a = analyze(mono, {});
  if (options.vocal !== false) {
    try {
      const vocal = await vocalProfile(stamp.file, a, {
        ...(options.vocalModel ? { model: options.vocalModel } : {}),
        ...(options.vocalRoot ? { root: options.vocalRoot } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        onProgress: (p, message) => options.onProgress?.(0.1 + 0.85 * p, message),
      });
      if (vocal) a.vocal = vocal;
    } catch (e) {
      /* A missing card, a full disk or a bad stem must not lose the beat analysis: the plan works without vocal
         protection, and the warning says why it is not there. */
      if (options.signal?.aborted) throw e;
      a.warnings = [...(a.warnings ?? []), `人声连续性暂不可用：${e instanceof Error ? e.message : String(e)}`];
    }
  }
  const packed = packAnalysis(a);
  const elapsedMs = performance.now() - started;

  try {
    mkdirSync(cacheDir, { recursive: true });
    const tmp = `${cacheFile}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(packed));
    renameSync(tmp, cacheFile);
  } catch {
    /* a cache that cannot be written is not a reason to fail the analysis */
  }

  return {
    analysis: hydrateAnalysis(packed),
    summary: summaryOf(packed, { cacheHit: false, srcHash, elapsedMs }),
    srcHash,
    cacheHit: false,
  };
}

export function cacheVersion() {
  return CACHE_VERSION;
}

/** Cache key for one file's current stamp. @param {string} file */
export function analysisSrcHash(file) {
  return hashOf(stampOf(file));
}

/** Read a fresh cache entry, or null. Used by the server before dispatching to a worker.
 * @param {string} file @param {{ cacheDir?: string, force?: boolean, vocal?: boolean, vocalModel?: string, vocalRoot?: string }} [options] */
export function readCachedAnalysis(file, options = {}) {
  if (options.force) return null;
  try {
    const stamp = stampOf(file);
    const srcHash = hashOf(stamp);
    const cacheDir = options.cacheDir || defaultCacheDir();
    const packed = JSON.parse(readFileSync(join(cacheDir, `${srcHash}.json`), 'utf8'));
    const wantsVocal = options.vocal !== false;
    const missingVocal = wantsVocal && !packed?.vocal;
    const vocalNowInstalled = wantsVocal && packed?.vocal?.state === 'missing' && vocalModelInstalled(options.vocalModel, options.vocalRoot);
    if (packed?.v !== CACHE_VERSION || packed?.engine !== ENGINE || !(packed?.duration > 0) || missingVocal || vocalNowInstalled) return null;
    return { analysis: hydrateAnalysis(packed), packed, summary: summaryOf(packed, { cacheHit: true, srcHash, elapsedMs: 0 }), srcHash, cacheHit: true };
  } catch {
    return null;
  }
}

/** Persist a packed analysis best-effort. @param {string} file @param {any} packed @param {string} [cacheDir] */
export function writeCachedAnalysis(file, packed, cacheDir = defaultCacheDir()) {
  try {
    mkdirSync(cacheDir, { recursive: true });
    const at = join(cacheDir, `${hashOf(stampOf(file))}.json`);
    const tmp = `${at}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(packed));
    renameSync(tmp, at);
  } catch { /* cache is optional */ }
}

/** @param {any} a @param {{ cacheHit: boolean, srcHash: string, elapsedMs: number }} extra */
export function summaryOf(a, extra) {
  return {
    engine: ENGINE,
    durationMs: Math.round(a.duration * 1000),
    bpm: a.tempo?.bpm ?? 0,
    meter: a.meter === 3 ? 3 : 4,
    barMs: Math.round((a.tempo?.bar ?? 0) * 1000),
    bars: a.bars?.length ?? 0,
    sections: a.sections?.length ?? 0,
    confidence: a.confidence ?? { beat: 0, octave: 0, downbeat: 0 },
    warnings: a.warnings ?? [],
    ...(a.vocal ? {
      vocal: {
        state: a.vocal.state,
        model: a.vocal.model,
        ...(a.vocal.provider ? { provider: a.vocal.provider } : {}),
        ...(a.vocal.reason ? { reason: a.vocal.reason } : {}),
        ...(a.vocal.elapsedMs != null ? { elapsedMs: a.vocal.elapsedMs } : {}),
        ...(a.vocal.activeRatio != null ? { activeRatio: a.vocal.activeRatio } : {}),
        ...(a.vocal.phrases != null ? { phrases: a.vocal.phrases } : {}),
      },
    } : {}),
    ...extra,
  };
}

/** @param {number} value @param {number} low @param {number} high */
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** @param {any} p @param {any} analysis @param {{ profile: string, strategy: string }} meta */
function normalize(p, analysis, meta) {
  const bars = analysis.bars;
  const segments = [];
  let at = 0;
  for (const s of p.segments || []) {
    /* the detected first downbeat can sit a few milliseconds before 0: a segment never plays outside the file */
    const from = Math.max(0, Number(s.srcStart));
    const to = Math.min(Number.isFinite(analysis.duration) ? analysis.duration : Infinity, Number(s.srcEnd));
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
    const firstBar = Number.isFinite(s.firstBar) ? s.firstBar : barAt(bars, from);
    const lastBar = Number.isFinite(s.lastBar) ? s.lastBar : barAt(bars, to - 1e-6);
    segments.push({ from, to, at, firstBar, lastBar });
    at += to - from;
  }
  if (!segments.length) throw new Error('这份分析没有产生可用的剪接方案');
  const seams = [];
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i - 1];
    const b = segments[i];
    seams.push({
      at: b.at,
      from: a.to,
      to: b.from,
      kind: b.firstBar > a.lastBar + 1 ? 'cut' : 'loop',
      bars: Math.abs(b.firstBar - (a.lastBar + 1)),
      likeness: clamp(Number(p.seams?.[i - 1]?.likeness ?? 0), 0, 1),
    });
  }
  return {
    ...meta,
    segments,
    seams,
    tail: p.tail?.kind === 'natural' ? { kind: 'natural' } : { kind: 'fade', fadeOutMs: 600 },
    actualSec: at,
    signature: segments.map((s) => `${s.firstBar}-${s.lastBar}`).join(','),
  };
}

/** @param {any[]} bars @param {number} time */
function barAt(bars, time) {
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].end < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Recompute output positions and seams after a variant changes a segment. @param {any} p @param {any} analysis */
function recompute(p, analysis) {
  let at = 0;
  for (const s of p.segments) {
    s.at = at;
    at += s.to - s.from;
  }
  p.seams = [];
  for (let i = 1; i < p.segments.length; i++) {
    const a = p.segments[i - 1];
    const b = p.segments[i];
    p.seams.push({
      at: b.at,
      from: a.to,
      to: b.from,
      kind: b.firstBar > a.lastBar + 1 ? 'cut' : 'loop',
      bars: Math.abs(b.firstBar - (a.lastBar + 1)),
      likeness: 0,
    });
  }
  p.actualSec = at;
  p.signature = p.segments.map((/** @type {any} */ s) => `${s.firstBar}-${s.lastBar}`).join(',');
  return p;
}

/** @param {any} p */
function clone(p) {
  return {
    ...p,
    segments: p.segments.map((/** @type {any} */ s) => ({ ...s })),
    seams: p.seams.map((/** @type {any} */ s) => ({ ...s })),
    tail: { ...p.tail },
  };
}

/**
 * Generate alternatives that stay valid without another analysis: a fade ending,
 * or one bar shorter at the head/middle/tail. Only used when the four weights
 * cannot find four different whole-section paths.
 * @param {any} p @param {any} analysis @param {boolean} [allowShorten]
 */
function variants(p, analysis, allowShorten = true) {
  /** @type {any[]} */
  const out = [];
  const add = (/** @type {any} */ c) => {
    if (c.segments.every((/** @type {any} */ s) => s.to > s.from) && c.actualSec > analysis.tempo.bar) {
      /* the tail is what makes these different, so it is part of what tells them apart */
      c.signature = `${c.signature}|${c.tail.kind}:${c.tail.fadeOutMs ?? 0}`;
      out.push(c);
    }
  };

  /* A one-bar-shorter head or tail gives another real path when the plan has more than one segment. On a single
     segment there is nothing to shift: shortening it only made `trimTo` cut every other version down to it.
     These come before the tail-only variants: otherwise three fades fill all four slots and the versions share one
     path even when the track has several. */
  if (allowShorten && p.segments.length > 1) {
    for (let i = 0; i < p.segments.length; i += 1) {
      const s = p.segments[i];
      if (s.lastBar - s.firstBar < 1) continue;
      const c = clone(p);
      const t = c.segments[i];
      t.lastBar -= 1;
      t.to = analysis.bars[t.lastBar].end;
      c.strategy = i === 0 ? 'variant-head' : 'variant-tail';
      add(recompute(c, analysis));
    }
  }

  /* A different ending at the same length: natural, or a fade of another length. */
  if (p.tail.kind === 'natural') {
    for (const fadeOutMs of [300, 600, 900]) {
      const c = clone(p);
      c.tail = { kind: 'fade', fadeOutMs };
      c.strategy = 'variant-fade';
      add(recompute(c, analysis));
    }
  } else {
    const natural = clone(p);
    natural.tail = { kind: 'natural' };
    natural.strategy = 'variant-ending';
    add(recompute(natural, analysis));
    for (const fadeOutMs of [300, 600, 900]) {
      if (fadeOutMs === p.tail.fadeOutMs) continue;
      const c = clone(p);
      c.tail = { kind: 'fade', fadeOutMs };
      c.strategy = 'variant-fade';
      add(recompute(c, analysis));
    }
  }
  return out;
}

/** Trim the last segment so every version has one timeline length. @param {any} p @param {number} commonSec @param {any} analysis */
function trimTo(p, commonSec, analysis) {
  let excess = p.actualSec - commonSec;
  if (excess <= 0.002) return p;
  const bar = analysis.tempo.bar;
  /* take the excess off the end, a segment at a time: the last segment may already be at its shortest (half a
     bar), and stopping there would leave this version longer than the other three */
  for (let i = p.segments.length - 1; i >= 0 && excess > 0.002; i--) {
    const s = p.segments[i];
    const room = Math.max(0, s.to - s.from - bar * 0.5);
    const take = Math.min(excess, room);
    if (take > 0) {
      s.to -= take;
      s.lastBar = barAt(analysis.bars, Math.max(s.from, s.to - 1e-6));
      if (s.lastBar < s.firstBar) s.lastBar = s.firstBar;
      excess -= take;
    }
  }
  p.tail = { kind: 'fade', fadeOutMs: 600 };
  return recompute(p, analysis);
}

/**
 * Fill a bar-aligned plan up to the target with the source's own tail: the
 * last segment keeps playing past its planned end, so no silence and no repeat
 * are invented. Every version takes the same amount (the one with the least
 * room sets the limit), and a shortfall is reported instead of silently
 * returning a shorter clip.
 * @param {any[]} versions @param {number} targetSec @param {any} analysis
 */
function fillToTarget(versions, targetSec, analysis) {
  const actualSec = Math.min(...versions.map((p) => p.actualSec));
  const deficit = targetSec - actualSec;
  if (deficit <= 0.002) return { filled: 0, shortMs: 0, roomMs: 0 };
  const room = (/** @type {any} */ p) => Math.max(0, analysis.duration - p.segments[p.segments.length - 1].to);
  const roomSec = Math.min(...versions.map(room));
  const fill = Math.min(deficit, roomSec);
  if (fill <= 0.002) return { filled: 0, shortMs: Math.round(deficit * 1000), roomMs: Math.round(roomSec * 1000) };
  for (const p of versions) {
    const last = p.segments[p.segments.length - 1];
    last.to += fill;
    last.lastBar = barAt(analysis.bars, Math.max(last.from, last.to - 1e-6));
    if (last.lastBar < last.firstBar) last.lastBar = last.firstBar;
    recompute(p, analysis);
  }
  return { filled: fill, shortMs: Math.round(Math.max(0, deficit - fill) * 1000), roomMs: Math.round(roomSec * 1000) };
}

/**
 * Four versions for one target length. `targetMs` shorter than the track uses
 * whole sections; at or longer uses musicfit's bar DP (loop/repeat). In both
 * cases the four versions share one actual length, so switching versions does
 * not move the clip or the playhead. `exact` fills a short bar-aligned plan
 * with the source tail (see fillToTarget).
 * @param {any} analysis
 * @param {number} targetMs
 * @param {{ targetSec?: number, vocal?: boolean, exact?: boolean }} [options]
 */
export function planAll(analysis, targetMs, options = {}) {
  const targetSec = Number.isFinite(options.targetSec) ? Number(options.targetSec) : targetMs / 1000;
  /* The panel can turn vocal protection off even when the cached analysis already has a profile: plan as if it were
     never measured, so the switch is honest and does not quietly keep penalising seams. */
  if (options.vocal === false) analysis = { ...analysis, vocal: null, vocalRisk: undefined };
  if (!analysis?.bars?.length || !analysis?.tempo?.bar) throw new Error('分析结果不完整，无法规划');
  if (!(targetSec > 0)) throw new Error('目标长度要大于 0');

  const bar = analysis.tempo.bar;
  const shorter = targetSec < analysis.duration - Math.min(bar, 0.5);
  const used = new Set();
  const plans = [];

  if (shorter) {
    for (const p of SHORT_PROFILES) {
      const found = planSections(analysis, targetSec, p.weights, used);
      if (!found) continue;
      const normalized = normalize(found, analysis, { profile: p.profile, strategy: 'sections' });
      used.add(normalized.signature);
      plans.push(normalized);
    }
    // A very short track has too few sections for the section planner: it can
    // only keep a head and a tail and lands far from the target. The bar DP
    // is exact there, so use it when every section plan misses by two bars.
    if (plans.length && plans.every((p) => Math.abs(p.actualSec - targetSec) > bar * 2)) plans.length = 0;
  }

  if (!plans.length) {
    const banned = new Set();
    for (const p of LONG_PROFILES) {
      try {
        let wanted = Math.max(bar, targetSec);
        let best = null;
        for (let tries = 0; tries < 3; tries++) {
          const found = planBarsBase(analysis, {
            length: wanted,
            weights: { ...p.weights, banned },
          });
          const normalized = normalize(found, analysis, { profile: p.profile, strategy: 'bars' });
          const error = targetSec - normalized.actualSec;
          if (!best || Math.abs(error) < Math.abs(best.error)) best = { plan: normalized, error };
          if (Math.abs(error) <= bar * 0.5) break;
          // The DP can land a bar or two short when it keeps a natural ending;
          // asking for the missing time again closes that gap without another analysis.
          wanted += error;
        }
        if (!best) continue;
        const normalized = best.plan;
        for (let i = 1; i < normalized.segments.length; i++) {
          const a = normalized.segments[i - 1];
          const b = normalized.segments[i];
          banned.add(`${a.lastBar},${b.firstBar}`);
        }
        plans.push(normalized);
      } catch {
        /* this weight cannot fit; the next one may */
      }
    }
  }

  if (!plans.length) throw new Error('这首曲子的节拍/段落不足以生成方案');

  const versions = [];
  const seen = new Set();
  for (const p of plans) {
    if (seen.has(p.signature)) continue;
    seen.add(p.signature);
    versions.push(p);
  }
  const bases = [...versions];
  for (const base of bases) {
    for (const candidate of variants(base, analysis, shorter)) {
      if (versions.length >= 4) break;
      if (seen.has(candidate.signature)) continue;
      seen.add(candidate.signature);
      versions.push(candidate);
    }
    if (versions.length >= 4) break;
  }
  while (versions.length < 4) {
    const base = clone(versions[versions.length - 1]);
    base.profile = `variant-${versions.length + 1}`;
    base.strategy = 'variant-length';
    base.tail = { kind: 'fade', fadeOutMs: 300 + 100 * versions.length };
    versions.push(base);
  }

  const profileNames = (shorter ? SHORT_PROFILES : LONG_PROFILES).map((p) => p.profile);
  for (let i = 0; i < versions.length && i < profileNames.length; i += 1) versions[i].profile = profileNames[i];

  const commonSec = Math.min(...versions.map((p) => p.actualSec));
  for (const p of versions) trimTo(p, commonSec, analysis);
  const exactFill = options.exact === true ? fillToTarget(versions, targetSec, analysis) : null;
  const actualSec = Math.min(...versions.map((p) => p.actualSec));
  const warnings = [...(analysis.warnings ?? [])];
  if (analysis.vocal?.state === 'ready' && typeof analysis.vocalRisk === 'function') {
    let risky = 0;
    for (const p of versions) {
      for (let i = 1; i < p.segments.length; i++) {
        const a = p.segments[i - 1];
        const b = p.segments[i];
        if (b.firstBar === a.lastBar + 1) continue;
        if (analysis.vocalRisk(a.lastBar, b.firstBar) >= 0.5) risky++;
      }
    }
    if (risky) warnings.push(`人声连续：${risky} 处剪接仍靠近人声，可换一版或微调目标长度。`);
  }
  if (exactFill && exactFill.shortMs > 2) {
    warnings.push(`补足到目标：原曲尾音只够补 ${(exactFill.filled).toFixed(1)} 秒，还差 ${(exactFill.shortMs / 1000).toFixed(1)} 秒。`);
  } else if (options.exact === true && targetSec < actualSec - 0.002) {
    warnings.push(`补足到目标：小节对齐结果比目标长 ${((actualSec - targetSec) * 1000).toFixed(0)} 毫秒，仍按小节对齐。`);
  }

  return {
    engine: ENGINE,
    targetMs: Math.round(targetSec * 1000),
    actualMs: Math.round(actualSec * 1000),
    bpm: analysis.tempo.bpm,
    meter: analysis.meter === 3 ? 3 : 4,
    barMs: Math.round(bar * 1000),
    durationMs: Math.round(analysis.duration * 1000),
    confidence: analysis.confidence,
    warnings,
    versions: versions.map((p) => publicVersion(p)),
  };
}

/** @param {any} p */
function publicVersion(p) {
  return {
    profile: p.profile,
    strategy: p.strategy,
    actualMs: Math.round(p.actualSec * 1000),
    segments: p.segments.map((/** @type {any} */ s) => ({
      atMs: Math.round(s.at * 1000),
      fromMs: Math.round(s.from * 1000),
      toMs: Math.round(s.to * 1000),
      firstBar: s.firstBar,
      lastBar: s.lastBar,
    })),
    seams: p.seams.map((/** @type {any} */ s) => ({
      atMs: Math.round(s.at * 1000),
      fadeMs: FADE_MS,
      fromMs: Math.round(s.from * 1000),
      toMs: Math.round(s.to * 1000),
      kind: s.kind,
      bars: s.bars,
      likeness: Number(s.likeness.toFixed(3)),
    })),
    tail: { ...p.tail },
  };
}

/** The selected version, in the same public shape. @param {any} plan @param {number} [selected] */
export function placePlan(plan, selected = 0) {
  const version = plan?.versions?.[selected];
  if (!version) throw new Error('没有这个版本');
  return version;
}

/** A short label for a status line. @param {any} plan */
export function describePlan(plan) {
  const bars = plan.barMs ? Math.max(1, Math.round(plan.actualMs / plan.barMs)) : 0;
  return `${plan.actualMs} ms · ${bars} 小节 · ${plan.bpm.toFixed(1)} BPM ${plan.meter}/4 · ${plan.versions.length} 版`;
}
