// @ts-check
/**
 * The environment check (整改方案 P1-E4): what this computer has for making films here, all of it in one pass, for
 * Settings → Developer's 环境自检.
 *
 *   GET /api/local-models/selfcheck[?refresh=1]
 *
 * Every answer is a code with values, never a sentence: the interface says it in the person's own language
 * (ui/src/i18n `selfCheck`). Each item is `pass`, `warn`, `fail`, or `unknown` — a probe that did not answer is
 * `unknown` and never a failure: the run itself is what says whether something works, not a check that could not look
 * (src/vram.mjs says the same of the memory it cannot read).
 *
 * Nothing here is a heavy scan on purpose: the engine is asked what it says (`--version`, 15 s), the video memory in
 * 3 s, Breeze in 1.5 s, a port in under a second. The weights are the one scan, three families deep at most, and a
 * whole answer is kept for a minute so opening the panel again costs nothing; "重新探测" (refresh=1) forgets the
 * engine's answer (src/local-backend.mjs `forgetBackends`) and looks again. The whole thing is bounded to about
 * 20 s: the probes' own timeouts add up to less than that, and the weights scan is three families.
 *
 * The result of each check is kept in `~/.hhai-studio/diagnostics.json` (the last one), for a person who reports a
 * problem to attach — no paths of the person's work beyond the library, and nothing that was said.
 */
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { arch, platform, release } from 'node:os';
import { dirname, join } from 'node:path';
import { backendsFor, forgetBackends, probeBackends, VOICE_CODEC_GB } from '../../src/local-backend.mjs';
import { engine, familyModel } from '../../src/local-weights.mjs';
import { modelEntries, modelFile } from '../../src/local-models.mjs';
import { ffmpegDir } from '../../src/ffmpeg-bin.mjs';
import { freeSpace, libraryRoot, studioHomeDir } from '../../src/locations.mjs';
import { breezeFound, breezePort, breezeStatus } from './breeze.mjs';

/** How long a whole answer is believed: opening the panel again within it reads the last one. */
export const CHECK_TTL_MS = 60_000;
/** The free space a disk keeps for weights and exports, in GB (the migration plan's own floor). */
export const DISK_FLOOR_GB = 120;
/** How long the engine is given to say its version, as src/local-backend.mjs gives it. */
const ENGINE_TIMEOUT_MS = 15_000;
/** How long nvidia-smi may take, as src/vram.mjs gives it. */
const GPU_TIMEOUT_MS = 3000;
/** How long a port is waited on: an answer comes at once or not at all. */
const PORT_TIMEOUT_MS = 800;

/**
 * The families whose weights a film needs, one for each kind the panel names: music, sound effects, voice. A family is
 * looked up in the folders of its own kind (src/local-weights.mjs `weightRootsFor`), not every kind's.
 * @type {[ 'music' | 'sfx' | 'tts', string ][]}
 */
export const CHECKED_FAMILIES = [['music', 'ace_step'], ['sfx', 'stable_audio'], ['tts', 'moss_tts_nano']];

/** @typedef {'pass' | 'warn' | 'fail' | 'unknown'} CheckStatus */
/** @typedef {'ready' | 'degraded' | 'blocked'} Overall */
/**
 * One line of the check: what it is about (`id`), where it stands, and the code and values the interface says it by.
 * @typedef {{ id: string, status: CheckStatus, code: string, params?: Record<string, string | number>, fix?: 'models' | 'general' }} CheckItem
 */
/** @typedef {{ at: string, overall: Overall, items: CheckItem[] }} SelfCheck */

/**
 * The whole, in one word: a failure blocks (something it needs is not there), a warning or something not known
 * degrades (it runs, but not at its best), nothing else is ready.
 * @param {{ status: CheckStatus }[]} items @returns {Overall}
 */
export function overallOf(items) {
  if (items.some((one) => one.status === 'fail')) return 'blocked';
  if (!items.length) return 'degraded';
  return items.some((one) => one.status === 'warn' || one.status === 'unknown') ? 'degraded' : 'ready';
}

/**
 * The engine's version from its own words (`audio.cpp 0.9.3` on the first line, then `git:` and `backends:`); null when
 * it named none.
 * @param {unknown} said @returns {string | null}
 */
export function parseEngineVersion(said) {
  const text = String(said ?? '');
  const named = text.match(/audio\.cpp\s+v?([0-9][\w.+-]*)/i);
  if (named) return /** @type {string} */ (named[1]);
  const first = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return first ?? null;
}

/**
 * The first card nvidia-smi names (`NVIDIA GeForce RTX 4090, 24564`), its memory in GiB to a tenth; null when it named
 * none. Memory it could not read is null, not a guess.
 * @param {unknown} said @returns {{ name: string | null, gb: number | null } | null}
 */
export function parseGpu(said) {
  const line = String(said ?? '').split(/\r?\n/).map((one) => one.trim()).find(Boolean);
  if (!line) return null;
  const at = line.lastIndexOf(',');
  if (at < 0) return { name: line, gb: null };
  const name = line.slice(0, at).trim();
  const mb = Number(line.slice(at + 1).replace(/[^\d.]/g, ''));
  return { name: name || null, gb: Number.isFinite(mb) && mb > 0 ? Math.round((mb / 1024) * 10) / 10 : null };
}

/**
 * The CUDA runtime files an engine folder carries: the CUDA build's own `ggml-cuda`, and the runtime's libraries.
 * An engine beside them is the CUDA one (src/local-weights.mjs reads a shorter list for the same question).
 * @param {string[]} files @returns {string[]}
 */
export function cudaOf(files) {
  return files.filter((name) => /^(ggml-cuda|libggml-cuda|cudart|cublas|cublasLt|cufft|nvrtc)/i.test(name));
}

/**
 * The engine's answer to `--version`, and whether it answered at all.
 * @param {string} exe @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ said: string, answered: boolean }>}
 */
function engineVersion(exe, { timeoutMs = ENGINE_TIMEOUT_MS } = {}) {
  return new Promise((done) => {
    execFile(exe, ['--version'], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout, stderr) => {
      done({ said: `${stdout ?? ''}\n${stderr ?? ''}`, answered: !e });
    });
  });
}

/**
 * The first NVIDIA card and its memory, as nvidia-smi says; null when it is not there or did not answer in 3 s.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ name: string | null, gb: number | null } | null>}
 */
function gpuInfo({ timeoutMs = GPU_TIMEOUT_MS } = {}) {
  return new Promise((done) => {
    execFile('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout) => {
      done(e ? null : parseGpu(stdout));
    });
  });
}

/**
 * Whether something listens on a port: a program of another kind would keep Breeze from starting on it.
 * @param {number} port @param {{ timeoutMs?: number }} [options] @returns {Promise<boolean>}
 */
export function portBusy(port, { timeoutMs = PORT_TIMEOUT_MS } = {}) {
  return new Promise((done) => {
    let settled = false;
    const socket = connect({ host: '127.0.0.1', port });
    const finish = (/** @type {boolean} */ busy) => { if (settled) return; settled = true; socket.destroy(); done(busy); };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/** The files at the top of a folder; none when it cannot be read. @param {string} dir */
function filesIn(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * The weights of the three families, and whether they are whole: a family with nothing found, one with files missing
 * from the layout its engine reads, and files whose size is not the one the library lists.
 * @returns {{ whole: string[], absent: string[], incomplete: { family: string, missing: number }[], mismatched: string[], failed: boolean }}
 */
function weightsOf() {
  const whole = /** @type {string[]} */ ([]);
  const absent = /** @type {string[]} */ ([]);
  const incomplete = /** @type {{ family: string, missing: number }[]} */ ([]);
  let failed = false;
  for (const [kind, family] of CHECKED_FAMILIES) {
    try {
      const found = familyModel(family, kind);
      if (!found.weight) absent.push(family);
      else if (found.missing.length) incomplete.push({ family, missing: found.missing.length });
      else whole.push(family);
    } catch {
      failed = true;
    }
  }
  return { whole, absent, incomplete, mismatched: sizeMismatches(), failed };
}

/**
 * Files of a listed model whose size is not the one the library's list gives (a half-copied download): what an
 * install checks, read again here so the panel can name it. Files not there are the install's own business, not a
 * size that is wrong.
 * @returns {string[]}
 */
function sizeMismatches() {
  /** @type {string[]} */
  const out = [];
  let entries = [];
  try { entries = modelEntries(); } catch { return out; }
  for (const model of entries) {
    for (const file of model.files) {
      if (!(file.bytes > 0)) continue;
      const at = modelFile(file.path);
      if (!at || !existsSync(at)) continue;
      try {
        if (statSync(at).size !== file.bytes) out.push(model.id);
      } catch { /* a file that cannot be read is the install's to recheck */ }
    }
  }
  return [...new Set(out)];
}

/** The projects folder: there and writable (pass), not there yet (warn, it is made on the first save), not writable
 * (fail: nothing could be saved). @param {string} path @returns {Omit<CheckItem, 'id'>} */
function libraryItem(path) {
  if (!existsSync(path)) return { status: /** @type {const} */ ('warn'), code: 'libraryMissing', params: { path }, fix: /** @type {const} */ ('general') };
  try {
    accessSync(path, constants.W_OK);
    return { status: /** @type {const} */ ('pass'), code: 'libraryOk', params: { path } };
  } catch {
    return { status: /** @type {const} */ ('fail'), code: 'libraryBad', params: { path }, fix: /** @type {const} */ ('general') };
  }
}

/** The free space where the projects go: 120 GB is what moving the weights and exporting need. @param {string} path
 * @returns {Omit<CheckItem, 'id'>} */
function diskItem(path) {
  const bytes = freeSpace(path);
  if (bytes === null) return { status: /** @type {const} */ ('unknown'), code: 'diskUnknown', params: {} };
  const gb = Math.round(bytes / 1e9);
  return gb < DISK_FLOOR_GB
    ? { status: /** @type {const} */ ('warn'), code: 'diskLow', params: { gb }, fix: /** @type {const} */ ('general') }
    : { status: /** @type {const} */ ('pass'), code: 'diskOk', params: { gb } };
}

/**
 * One pass, every check in it: the parallel probes are awaited together (each with its own timeout), then the one
 * scan. Never throws: a check that fails to look is `unknown`, and the whole still answers.
 * @param {{ refresh?: boolean }} [options] @returns {Promise<SelfCheck>}
 */
async function runCheck({ refresh = false } = {}) {
  if (refresh) forgetBackends();
  const found = engine();
  const library = libraryRoot();
  const [version, reported, chain, gpu, breeze, busy] = await Promise.all([
    found ? engineVersion(found.exe) : Promise.resolve({ said: '', answered: false }),
    found ? probeBackends(found.exe).catch(() => null) : Promise.resolve(/** @type {string[] | null} */ (null)),
    found ? backendsFor(found, { needGb: VOICE_CODEC_GB }).catch(() => /** @type {string[]} */ ([])) : Promise.resolve(/** @type {string[]} */ ([])),
    gpuInfo().catch(() => null),
    breezeStatus().catch(() => null),
    portBusy(breezePort()).catch(() => false),
  ]);

  /** @type {CheckItem[]} */
  const items = [];

  items.push({ id: 'platform', status: 'pass', code: 'platform', params: { os: `${platform()} ${release()}`, arch: arch() } });
  items.push({ id: 'library', ...libraryItem(library) });
  items.push({ id: 'disk', ...diskItem(library) });

  /* the card: no NVIDIA one is not a failure — the engine falls back to Vulkan or the CPU */
  if (!gpu) items.push({ id: 'gpu', status: 'unknown', code: 'gpuUnknown', params: {} });
  else if (gpu.gb === null) items.push({ id: 'gpu', status: 'warn', code: 'gpuNoMemory', params: { name: gpu.name ?? '' } });
  else items.push({ id: 'gpu', status: 'pass', code: 'gpuOk', params: { name: gpu.name ?? '', gb: gpu.gb } });

  if (!found) {
    items.push({ id: 'engine', status: 'fail', code: 'engineNone', params: {}, fix: 'models' });
    items.push({ id: 'backends', status: 'unknown', code: 'backendsNoEngine', params: {} });
    items.push({ id: 'cuda', status: 'unknown', code: 'cudaNoEngine', params: {} });
  } else {
    const name = parseEngineVersion(version.said);
    items.push(name
      ? { id: 'engine', status: 'pass', code: 'engineOk', params: { version: name, dir: found.dir } }
      : { id: 'engine', status: 'warn', code: 'engineNoVersion', params: { dir: found.dir }, fix: 'models' });

    const list = chain.join(' · ');
    const named = (reported ?? []).join(' · ');
    if (!reported || !reported.length) {
      items.push({ id: 'backends', status: 'unknown', code: 'backendsUnknown', params: { list } });
    } else if (reported.includes('cuda') && !chain.includes('cuda') && gpu?.gb != null) {
      items.push({ id: 'backends', status: 'warn', code: 'backendsLowMemory', params: { reported: named, list, gb: gpu.gb }, fix: 'models' });
    } else {
      items.push({ id: 'backends', status: 'pass', code: 'backendsOk', params: { reported: named, list } });
    }

    const cuda = cudaOf(filesIn(found.dir));
    items.push(cuda.length
      ? { id: 'cuda', status: 'pass', code: 'cudaOk', params: { files: cuda.slice(0, 3).join(', ') } }
      : { id: 'cuda', status: 'warn', code: 'cudaAbsent', params: {}, fix: 'models' });
  }

  const weights = weightsOf();
  /* a family with files missing says how many (`moss_tts_nano ×3`); one with nothing at all is named alone */
  const short = [...weights.incomplete.map((one) => `${one.family} ×${one.missing}`), ...weights.absent];
  if (weights.failed) {
    items.push({ id: 'weights', status: 'unknown', code: 'weightsUnknown', params: {} });
  } else if (weights.incomplete.length || (weights.absent.length && weights.whole.length)) {
    items.push({ id: 'weights', status: 'warn', code: 'weightsMissing', params: { list: short.join(' · ') }, fix: 'models' });
  } else if (weights.absent.length) {
    items.push({ id: 'weights', status: 'fail', code: 'weightsAbsent', params: { list: weights.absent.join(' · ') }, fix: 'models' });
  } else if (weights.mismatched.length) {
    items.push({ id: 'weights', status: 'warn', code: 'weightsSize', params: { list: weights.mismatched.join(' · ') }, fix: 'models' });
  } else {
    items.push({ id: 'weights', status: 'pass', code: 'weightsOk', params: { count: weights.whole.length } });
  }

  const port = breezePort();
  if (!breezeFound()) items.push({ id: 'breeze', status: 'warn', code: 'breezeMissing', params: {}, fix: 'models' });
  else if (!breeze) items.push({ id: 'breeze', status: 'unknown', code: 'breezeUnknown', params: { port } });
  else if (breeze.ready) items.push({ id: 'breeze', status: 'pass', code: 'breezeOk', params: { port } });
  else if (breeze.loading) items.push({ id: 'breeze', status: 'warn', code: 'breezeLoading', params: { port } });
  else if (breeze.running) items.push({ id: 'breeze', status: 'warn', code: 'breezeRunning', params: { port } });
  else items.push({ id: 'breeze', status: 'pass', code: 'breezeOff', params: { port } });

  if (busy && breeze?.running) items.push({ id: 'ports', status: 'pass', code: 'portOwned', params: { port } });
  else if (busy) items.push({ id: 'ports', status: 'warn', code: 'portBusy', params: { port }, fix: 'models' });
  else items.push({ id: 'ports', status: 'pass', code: 'portFree', params: { port } });

  const dir = ffmpegDir();
  items.push(dir
    ? { id: 'ffmpeg', status: 'pass', code: 'ffmpegBundled', params: { dir } }
    : { id: 'ffmpeg', status: 'warn', code: 'ffmpegPath', params: {} });

  return { at: new Date().toISOString(), overall: overallOf(items), items };
}

/** The last answer given, its time, and the one being made (a second call while one runs joins it). */
let last = /** @type {{ at: number, value: SelfCheck } | null} */ (null);
/** @type {Promise<SelfCheck> | null} */
let running = null;

/**
 * The check: the last answer when it is under a minute old, else a new one. `refresh` forgets the engine's answer
 * (what "重新探测" sends) and looks again whatever the age.
 * @param {{ refresh?: boolean }} [options] @returns {Promise<SelfCheck>}
 */
export async function selfCheck({ refresh = false } = {}) {
  if (!refresh && last && Date.now() - last.at < CHECK_TTL_MS) return last.value;
  if (running) return running;
  running = runCheck({ refresh })
    .then((value) => {
      last = { at: Date.now(), value };
      writeSelfCheck(value);
      return value;
    })
    .finally(() => { running = null; });
  return running;
}

/**
 * The last check, kept in `~/.hhai-studio/diagnostics.json` for a report to attach; null when it could not be written.
 * Only what each item is and where it stands — no paths of the person's work, nothing the engine said.
 * @param {SelfCheck} value @returns {string | null}
 */
export function writeSelfCheck(value) {
  try {
    const at = join(studioHomeDir(), 'diagnostics.json');
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, `${JSON.stringify({ at: value.at, overall: value.overall, items: value.items.map(({ id, status, code }) => ({ id, status, code })) }, null, 2)}\n`);
    return at;
  } catch {
    return null; /* a file that cannot be written is not another failure */
  }
}

