// @ts-check
/**
 * Tela as a service beside Studio: a C++/CUDA binary (sfumato-ai/tela) that renders MiniMax-H3 video without Python.
 * It is the replacement for the H3 workflow that used to go through the ComfyUI beside Studio (moss.mjs); MOSS-Image
 * and Ideogram stay on ComfyUI, ACE Music stays on its own sidecar.
 *
 * One decision shapes this whole file: **there is no `tela serve` here, each render is its own process.** Tela does
 * have an OpenAI-compatible server (`/v1/videos`, `/free`, `/metrics`), and it would save a re-load between jobs —
 * but the re-load costs 0.50 s once the weights sit on an NVMe disk (measured 2026-12-24; on a hard disk the same
 * load was 232 s, which is why the weights location, not the server, is what matters). A short-lived process buys
 * three things a resident server cannot: the VRAM is back the moment it exits, there is no idle-unload timer to tune,
 * and a crashed render cannot poison the next one. The only thing it costs is 0.5 s per clip.
 *
 * The engine streams the 19.5 GB DiT through 10 GB of VRAM (`streamed_blocks=28/50`), so it can share a 12 GB card
 * with nothing else: the caller must have stopped ComfyUI and ACE before this runs (see ensureSolo in gpu-lease.mjs).
 */
import { execFile, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { LocalError } from '../../src/local-errors.mjs';
import { TELA_ACCELS, TELA_BASES, TELA_REF2VA_DIT, TELA_WEIGHTS, telaRecipe } from '../../src/local-tela-engines.mjs';
import { defaultRun, parseNvidiaSmi } from '../../src/hardware-probe.mjs';
import { inferenceEnv } from '../../src/inference-gate.mjs';
import { globalResourceBroker } from '../../src/resource-broker.mjs';
import { beginTask, endTask, reportTask } from '../../src/task-progress.mjs';
import { claimEngine, finishJob, leaseState } from './gpu-lease.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { findFolders, walkFolders } from './discover.mjs';
import { createLibraryLocator } from '../../src/library-locator.mjs';
import { driverShortfallNote, nvidiaDriver } from './gpu-driver.mjs';
import { planTelaSsdCache } from '../../src/tela-cache-policy.mjs';
import { statfsSync } from 'node:fs';
import { studioHome } from './projects.mjs';

const EXE = process.platform === 'win32' ? 'tela.exe' : 'tela';
/** Where the zip unpacks to: `<folder>/app/bin/tela.exe` (the release layout, kept as-is so a manual update works). */
const BIN_SUBDIR = join('app', 'bin');

/** Does this directory look like a Tela install? */
function hasTela(/** @type {string} */ dir) {
  return Boolean(dir) && existsSync(join(dir, BIN_SUBDIR, EXE));
}

/**
 * Drive letters swept when nothing above answers. Network maps are left out on purpose: stat-ing a sleeping SMB
 * share costs seconds each, and a Tela install is never reached over one.
 */
const SWEEP_DRIVES = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'];
/** Layouts worth trying under a drive root, most likely first — `<drive>\HMXK\tela` is how this machine sits. */
const SWEEP_TAILS = [join('HMXK', 'tela'), join('MX', 'tela'), 'tela', join('AI', 'tela')];
/** Last sweep, so a per-request lookup does not turn into 48 stat calls. */
let swept = { at: 0, folder: '' };

/**
 * A second machine never uses the same drive letter (this one is F:, the 30-series boxes put the library wherever
 * they like), so when every configured path misses, walk the fixed drives and take the first one that has
 * `app\bin\tela.exe`. Cached for 30 s: the answer only changes when someone copies the folder in.
 */
function sweepForTela() {
  if (process.platform !== 'win32') return '';
  if (Date.now() - swept.at < 30_000) return swept.folder;
  /* 48 known paths, no descending: the shared walker is used only so a junction sitting on a drive root cannot loop */
  const roots = SWEEP_DRIVES.flatMap((letter) => SWEEP_TAILS.map((tail) => `${letter}:\\${tail}`));
  const hit = findFolders({ roots, maxDepth: 0, maxDirs: roots.length, accept: hasTela }).found[0] ?? '';
  swept = { at: Date.now(), folder: hit };
  return hit;
}

/**
 * `tela` section of `<studioHome>/library.json` written by install-models.ps1 (`{ folder, models, bases }`).
 * @returns {Record<string, unknown>}
 */
function telaIndex() {
  try {
    const file = join(studioHome(), 'library.json');
    if (!existsSync(file)) return {};
    const one = JSON.parse(readFileSync(file, 'utf8'));
    return one && typeof one === 'object' && one.tela && typeof one.tela === 'object' ? /** @type {Record<string, unknown>} */ (one.tela) : {};
  } catch { return {}; }
}

/** @returns {string} */
function telaFromIndex() {
  const folder = telaIndex().folder;
  return typeof folder === 'string' ? folder : '';
}

/**
 * Where Tela lives. Asked in this order, and no drive letter is ever written down (the model library moves between
 * machines and drives): the preference the settings page writes, the model-library index the installer wrote, the
 * parent of `TELA_MODELS` (the variable the engine itself reads, so a machine configured once is found again),
 * `TELA_HOME`, Studio's own folder, and finally a sweep of the fixed drives (see sweepForTela) — that last step is
 * what lets a fresh machine work with no settings at all, as long as the folder was copied somewhere on a local disk.
 * @returns {string}
 */
let sharedLocator = null;
/** 进程内共享的库定位器（状态文件放 studioHome/library-locator.json）。 */
export function libraryLocator() {
  return (sharedLocator ??= createLibraryLocator({ stateFile: join(studioHome(), 'library-locator.json') }));
}

/** Tela SSD 热缓存计划：默认上限 24GB，C 盘可用 < 60GB 不写 C 盘（prefs.telaCacheGB / telaCacheDir 可覆盖上限或目录）。 */
export function telaSsdCachePlan() {
  const prefs = readPrefs();
  const rawPrefs = /** @type {Record<string, any>} */ (prefs);
  /* 只认显式的 Tela 缓存目录 telaCacheDir，不把通用 weightCacheDir 当缓存根（否则会把 w4a4 写进别的引擎共享目录并丢掉 Tela 原热缓存） */
  const requestedDir = /** @type {string | null} */ (rawPrefs.telaCacheDir || null);
  const freeGbOf = (/** @type {string} */ p) => { try { const s = statfsSync(p); return (s.bavail * s.bsize) / 1024 ** 3; } catch { return null; } };
  const dirFree = requestedDir ? freeGbOf(requestedDir) : null;
  const sysFree = freeGbOf(process.env.SystemDrive ? `${process.env.SystemDrive}\\` : 'C:\\');
  return planTelaSsdCache({ requestedDir, systemDrive: process.env.SystemDrive || 'C:', cacheDriveFreeGb: dirFree, systemDriveFreeGb: sysFree, requestedGb: /** @type {number | null} */ (rawPrefs.telaCacheGB ?? null) });
}

export function telaFolder() {
  const prefs = readPrefs();
  /** @type {string[]} */
  const candidates = [];
  if (typeof prefs.telaFolder === 'string' && prefs.telaFolder) candidates.push(libraryLocator().resolveExisting(prefs.telaFolder));
  const indexed = telaFromIndex();
  if (indexed) candidates.push(indexed);
  const envModels = process.env.TELA_MODELS;
  if (envModels) candidates.push(dirname(envModels));
  if (process.env.TELA_HOME) candidates.push(process.env.TELA_HOME);
  candidates.push(join(studioHome(), 'tela'));
  const found = candidates.find(hasTela);
  if (found) return found;
  return sweepForTela() || candidates[0] || '';
}

/** The binary, or '' when Tela is not installed here. */
export function telaBin() {
  const folder = telaFolder();
  const bin = join(folder, BIN_SUBDIR, EXE);
  return existsSync(bin) ? bin : '';
}

/** @typedef {{ key: string, folder: string, file: string, bytes: number, name: string, reason?: string, size?: number, expected?: number }} TelaMissing */
/**
 * @typedef {{
 *   spawn?: null | ((cmd: string, args: string[], opts: import('node:child_process').SpawnOptions) => import('node:child_process').ChildProcess),
 *   killTree?: null | ((child: import('node:child_process').ChildProcess) => void),
 *   searchDirs?: null | (() => string[]),
 *   inspect?: null | ((at: string) => { size: number } | null),
 *   vramTotal?: null | (() => Promise<number | null>),
 *   vramUsed?: null | (() => Promise<number | null>),
 *   vramWaitMs?: number,
 *   doctor?: null | (() => Promise<Record<string, any> | null>),
 * }} TelaTestHooks
 */
/** @type {Required<TelaTestHooks>} */
let testHooks = { spawn: null, killTree: null, searchDirs: null, inspect: null, vramTotal: null, vramUsed: null, vramWaitMs: 20_000, doctor: null };

/**
 * Test-only dependency injection (spawn / process kill / virtual file sizes / VRAM / search roots), so tests never
 * touch a real GPU, spawn real renders, or create 20 GB files. Call with `{}` to restore production behaviour and
 * clear any shutdown flag set by a dispose test.
 * @param {TelaTestHooks} [hooks]
 */
export function setTelaTestHooks(hooks = {}) {
  testHooks = { spawn: null, killTree: null, searchDirs: null, inspect: null, vramTotal: null, vramUsed: null, vramWaitMs: 20_000, doctor: null, ...hooks };
  shuttingDown = false;
  swept = { at: 0, folder: '' };
  versionCache = null;
  doctorCache = { bin: '', at: 0, data: null };
}

/** `statSync` on a real file (or injected inspector): `{ size }` when present, else null. */
function inspectFile(/** @type {string} */ at) {
  if (testHooks.inspect) return testHooks.inspect(at);
  try { const st = statSync(at); return st.isFile() ? { size: st.size } : null; } catch { return null; }
}

/** Follows junctions (`<tela>/models` → SSD): true only when the target is an existing directory. */
function isDir(/** @type {string} */ at) {
  try { return statSync(at).isDirectory(); } catch { return false; }
}

function normKey(/** @type {string} */ p) {
  const r = resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function realKey(/** @type {string} */ p) {
  try { return normKey(realpathSync(p)); } catch { return normKey(p); }
}

/** True when `child` is `parent` itself or sits under it (both already real paths). */
function withinPath(/** @type {string} */ parent, /** @type {string} */ child) {
  const a = process.platform === 'win32' ? parent.toLowerCase() : parent;
  const b = process.platform === 'win32' ? child.toLowerCase() : child;
  const rel = relative(a, b);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** MX model-library roots that may hold `video/minimax-h3` (prefs roots, plus `<lib>/tela`'s parent). */
function mxLibraryRoots() {
  const prefs = readPrefs();
  const folder = telaFolder();
  /** @type {string[]} */
  const roots = [];
  for (const v of [prefs.libraryRoot, prefs.modelRoot]) {
    if (typeof v === 'string' && v.trim() && isAbsolute(v.trim())) roots.push(resolve(libraryLocator().resolveExisting(v.trim())));
  }
  if (folder && basename(folder).toLowerCase() === 'tela') roots.push(dirname(folder));
  return roots;
}

function mxH3Dirs() {
  return mxLibraryRoots().map((root) => join(root, 'video', 'minimax-h3'));
}

/** Ordered raw candidates (priority order); existence/dedupe is applied in telaModelSearchDirs. */
function modelDirCandidates() {
  const prefs = readPrefs();
  const folder = telaFolder();
  const idxModels = telaIndex().models;
  const prefModels = /** @type {{ telaModelsDir?: unknown }} */ (prefs).telaModelsDir;
  const resolvedPrefModels = typeof prefModels === 'string' && prefModels.trim() ? libraryLocator().resolveExisting(prefModels.trim()) : '';
  const raw = [
    typeof process.env.TELA_MODELS === 'string' ? process.env.TELA_MODELS.trim() : '',
    resolvedPrefModels,
    folder ? join(folder, 'models') : '',
    typeof idxModels === 'string' ? idxModels.trim() : '',
    process.platform === 'win32' ? 'C:\\AI\\tela-models' : '',
    ...mxH3Dirs(),
  ];
  return raw.filter(Boolean).map((one) => resolve(one));
}

/**
 * Every weights root Tela may read from, most specific first: explicit `TELA_MODELS`, the weights folder chosen in
 * settings, `<tela>/models` (junction to SSD included), `library.json`'s `tela.models`, `C:\AI\tela-models`, and each
 * model library's `video/minimax-h3`. Only existing directories, deduped case-insensitively.
 * @returns {string[]}
 */
export function telaModelSearchDirs() {
  const raw = testHooks.searchDirs ? testHooks.searchDirs() : modelDirCandidates();
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  for (const one of raw) {
    if (typeof one !== 'string' || !one.trim()) continue;
    const abs = resolve(one.trim());
    const key = normKey(abs);
    if (seen.has(key) || !isDir(abs)) continue;
    seen.add(key);
    out.push(abs);
  }
  return out;
}

/**
 * Primary weights root handed to Tela as `TELA_MODELS`. An explicit `TELA_MODELS` env var always wins; otherwise the
 * first candidate that holds the text encoder (so a complete SSD root beats a half-populated fallback), else the
 * first candidate, else `<tela>/models`.
 */
export function telaModels() {
  const env = typeof process.env.TELA_MODELS === 'string' ? process.env.TELA_MODELS.trim() : '';
  if (env) return resolve(env);
  const dirs = telaModelSearchDirs();
  const clip = TELA_WEIGHTS[1];
  const withClip = dirs.find((d) => Boolean(inspectFile(join(d, clip.folder, clip.file))));
  return withClip ?? dirs[0] ?? join(telaFolder(), 'models');
}

/** Is Tela installed (binary present)? */
export function telaFound() {
  return Boolean(telaBin());
}

/** Base key (`tela-fl2va-int8` / `tela-ref2va-int8`) from either a base key or a model id (`h3_ref2va_tela`). */
function baseKeyOf(/** @type {unknown} */ base) {
  if (typeof base !== 'string') return 'tela-fl2va-int8';
  if (TELA_BASES[base]) return base;
  return Object.keys(TELA_BASES).find((key) => TELA_BASES[key].id === base) ?? 'tela-fl2va-int8';
}

/**
 * Which weights of the FL2VA set are present. Passing `dir` checks ONLY that directory (legacy single-folder
 * contract); omitting `dir` searches every `telaModelSearchDirs()` root. A file whose byte size differs from the
 * manifest is reported missing with `{ reason: 'size', size, expected }` so callers can say "still copying".
 * @param {string} [dir] @param {string} [accel] @param {(at: string) => { size: number } | null} [inspect]
 */
export function weightsAt(dir, accel, inspect) {
  const one = weightsFor('tela-fl2va-int8', dir, accel, inspect);
  return { dir: one.dir, present: one.present, missing: one.missing };
}

/**
 * What one base × accelerator recipe still lacks: its DiT, shared text encoder and two VAEs, plus the accelerator's
 * LoRA only when that recipe has one (`none` never requires the turbo LoRA). Explicit `dir` checks only `dir`;
 * `dir === undefined` searches across `telaModelSearchDirs()`. The first root holding a given file decides its
 * status (byte size must match exactly).
 * @param {unknown} base @param {string} [dir] @param {string} [accel] @param {(at: string) => { size: number } | null} [inspect]
 */
export function weightsFor(base, dir, accel, inspect) {
  const recipe = telaRecipe(baseKeyOf(base), accel);
  const need = [recipe.dit, ...TELA_WEIGHTS.slice(1, 4), ...(recipe.lora ? [recipe.lora] : [])];
  const single = dir !== undefined;
  const roots = single ? [resolve(dir)] : telaModelSearchDirs();
  const searchIn = roots.length ? roots : [telaModels()];
  const probe = inspect ?? inspectFile;
  /** @type {TelaMissing[]} */
  const missing = [];
  for (const file of need) {
    let hit = false;
    for (const root of searchIn) {
      const seen = probe(join(root, file.folder, file.file));
      if (!seen) continue;
      hit = true;
      if (seen.size !== file.bytes) missing.push({ ...file, reason: 'size', size: seen.size, expected: file.bytes });
      break;
    }
    if (!hit) missing.push({ ...file });
  }
  return { dir: dir !== undefined ? resolve(dir) : (roots[0] ? telaModels() : searchIn[0]), dirs: searchIn, present: need.length - missing.length, total: need.length, missing };
}

/**
 * Weights required by a base × accelerator pair across all search roots (what local.mjs and runtime checks use).
 * @param {unknown} base @param {string} [accel] @param {string} [dir] @param {(at: string) => { size: number } | null} [inspect]
 */
export function recipeWeightsFor(base, accel = 'tela-turbo-8', dir, inspect) {
  return weightsFor(base, dir, accel, inspect);
}

/** True when the binary and a base's DiT + shared encoder/VAEs are present with exact byte sizes (LoRA not required). */
export function telaBaseReady(/** @type {unknown} */ base) {
  const key = typeof base === 'string' && (TELA_BASES[base] || Object.values(TELA_BASES).some((b) => b.id === base)) ? baseKeyOf(base) : '';
  if (!key || !telaFound()) return false;
  return weightsFor(key, undefined, 'none').missing.length === 0;
}

/** True when an accelerator's LoRA is present with the right byte size (`none` is always true). */
export function telaAccelReady(/** @type {unknown} */ accel) {
  const one = TELA_ACCELS[String(accel ?? '')];
  if (!one) return false;
  if (!one.lora) return true;
  for (const root of telaModelSearchDirs()) {
    const seen = inspectFile(join(root, one.lora.folder, one.lora.file));
    if (seen) return seen.size === one.lora.bytes;
  }
  return false;
}

/** True when the binary is here and at least one base's required weights are complete. */
export function telaReadyNow() {
  return telaFound() && (telaBaseReady('tela-fl2va-int8') || telaBaseReady('tela-ref2va-int8'));
}

/** `tela --version`, cached for the session: it spawns a process, and the answer cannot change under us. */
let versionCache = /** @type {string | null} */ (null);
/** Cached `doctor --json` (60 s on success, 10 s on failure) — never blocks telaStatus(). */
let doctorCache = /** @type {{ bin: string, at: number, data: Record<string, any> | null }} */ ({ bin: '', at: 0, data: null });
let doctorInflight = /** @type {Promise<Record<string, any> | null> | null} */ (null);
/** @returns {Promise<string>} */
export function telaVersion() {
  if (versionCache !== null) return Promise.resolve(versionCache);
  const bin = telaBin();
  if (!bin) return Promise.resolve('');
  return new Promise((done) => {
    execFile(bin, ['--version'], { windowsHide: true, timeout: 20_000, env: telaEnv() }, (e, stdout) => {
      versionCache = e ? '' : String(stdout).trim().split('\n')[0] ?? '';
      done(versionCache);
    });
  });
}

/**
 * What the engine sees. Tela merges `TELA_MODELS` (primary) with `COMFYUI_MODELS` (a single read-only fallback root —
 * `;` separated lists are NOT supported and make the root disappear) and `HF_HUB_CACHE` (`off`). So `TELA_MODELS` gets
 * the main root and `COMFYUI_MODELS` gets one other search root (preferring `<lib>/video/minimax-h3` or the root with
 * the most weight bytes), excluding the main root's own realpath — or `'off'` when there is no second root.
 * @param {Record<string, string | undefined>} [extra]
 */
export function telaEnv(extra = {}) {
  const folder = telaFolder();
  const main = telaModels();
  const mainReal = realKey(main);
  const mxKeys = new Set(mxH3Dirs().map(normKey));
  const known = [...TELA_WEIGHTS, TELA_REF2VA_DIT];
  const others = telaModelSearchDirs()
    .map((dir, index) => ({ dir, index, real: realKey(dir) }))
    .filter((one) => one.real !== mainReal && !withinPath(mainReal, one.real))
    .map((one) => {
      const coverage = known.reduce((sum, w) => sum + (inspectFile(join(one.dir, w.folder, w.file)) ? w.bytes : 0), 0);
      return { ...one, coverage, mxBonus: mxKeys.has(normKey(one.dir)) && coverage > 0 ? 1 : 0 };
    })
    .sort((a, b) => b.mxBonus - a.mxBonus || b.coverage - a.coverage || a.index - b.index);
  return {
    ...inferenceEnv(),
    TELA_MODELS: main,
    TELA_CACHE: process.env.TELA_CACHE || (() => { const p = telaSsdCachePlan(); return p.enabled && p.dir ? p.dir : join(folder, 'cache'); })(),
    TELA_OUTPUT_DIR: process.env.TELA_OUTPUT_DIR || join(folder, 'output'),
    COMFYUI_MODELS: others[0]?.dir ?? 'off',
    HF_HUB_CACHE: 'off',
    ...extra,
  };
}

/** Append what the engine said to Studio's own log, never to the reply. @param {string} text */
function logTo(text) {
  try {
    const dir = join(studioHome(), 'logs');
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, 'tela.log'), text.endsWith('\n') ? text : text + '\n');
  } catch { /* a log that cannot be written must not stop a render */ }
}

/** 正在跑的出片进程（同一时刻最多一个，由 renderQueue 保证）。 */
const running = /** @type {Set<import('node:child_process').ChildProcess>} */ (new Set());
/** 被 stopTelaRenders / disposeTela 主动收掉的进程：退出时按「已取消」归类，不弹「引擎失败」。 */
const stoppedByUs = new WeakSet();
let queueTail = Promise.resolve();
let waitingRenders = 0;
let activeRenders = 0;
let shuttingDown = false;

/** 取消/超时/手动停止共用的取消错误（code 与 moss.mjs / local-run 一致，UI 不当失败弹窗）。 */
function cancelledError(message = '这次生成被停掉了。') {
  return new LocalError('cancelled', message, '（不用做什么；改了参数可以再来一次。）');
}

/**
 * 杀整棵进程树：Windows 用 `taskkill /PID <pid> /T /F`（不先单独 child.kill，免得父进程先死导致 taskkill 找不到子进程）；
 * 非 Windows 先试进程组 `kill(-pid)`，失败退回 `child.kill('SIGKILL')`。
 */
function killTree(/** @type {import('node:child_process').ChildProcess} */ child) {
  if (testHooks.killTree) { testHooks.killTree(child); return; }
  const pid = child.pid;
  if (process.platform === 'win32') {
    if (!pid) { try { child.kill('SIGKILL'); } catch { /* already gone */ } return; }
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (err) => {
      if (err) { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
    });
    return;
  }
  try { if (pid) process.kill(-pid, 'SIGKILL'); else child.kill('SIGKILL'); }
  catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
}

/** Wait until a child emits close/exit (or is already exited), bounded by `ms` so teardown never hangs forever. */
function childGone(/** @type {import('node:child_process').ChildProcess} */ child, /** @type {number} */ ms) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      child.removeListener('close', finish);
      child.removeListener('exit', finish);
      done(undefined);
    };
    const timer = setTimeout(finish, ms);
    child.on('close', finish);
    child.on('exit', finish);
  });
}

/**
 * gpu-lease 的 `unloadTela` 该用的租约释放器：Tela 出片途中绝不杀进程——忙时返回 `released:false`（gpu-lease 会让
 * 抢卡的引擎稍后重试）；空闲时进程早已自己退出，直接报 not-running。
 */
export async function releaseTelaForLease() {
  if (running.size > 0 || activeRenders > 0 || waitingRenders > 0) {
    return { released: false, reason: 'busy', detail: 'Tela 正在生成视频，不能中断' };
  }
  return { released: true, reason: 'not-running' };
}

/**
 * 用户在设置页主动点「停止」，以及 disposeTela 关软件时用：杀掉整棵进程树并等所有目标进程真正退出
 * （10 秒超时兜底）后才从 running 名单移除。
 */
export async function stopTelaRenders() {
  const targets = [...running];
  if (!targets.length) return { released: true, killed: 0, reason: 'not-running' };
  for (const child of targets) stoppedByUs.add(child);
  for (const child of targets) killTree(child);
  await Promise.all(targets.map((child) => childGone(child, 10_000)));
  for (const child of targets) running.delete(child);
  logTo(`[tela] stopped ${targets.length} render process(es) on request`);
  return { released: true, killed: targets.length, reason: 'killed' };
}

/** 关软件（server.mjs shutDown）调用：拒绝后续与排队任务，杀净正在跑的进程并等队列清完。 */
export async function disposeTela() {
  shuttingDown = true;
  const stopped = await stopTelaRenders();
  await queueTail.catch(() => {});
  return stopped;
}

/** 卡上现在被占了多少 MiB（null＝问不到，比如没装驱动或没有 nvidia-smi）。 */
async function vramUsedMb() {
  if (testHooks.vramUsed) return testHooks.vramUsed();
  try {
    const out = await defaultRun('nvidia-smi', ['--query-gpu=memory.total,memory.free', '--format=csv,noheader,nounits']);
    const card = parseNvidiaSmi(out)[0];
    return card && card.freeMb != null ? Math.max(0, card.totalMb - card.freeMb) : null;
  } catch { return null; }
}

/** The card's total VRAM in MiB, or null when nvidia-smi cannot answer. */
async function vramTotalMb() {
  if (testHooks.vramTotal) return testHooks.vramTotal();
  try {
    const out = await defaultRun('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits']);
    const card = parseNvidiaSmi(out)[0];
    return card && card.totalMb ? card.totalMb : null;
  } catch { return null; }
}

/** 等显存空到 `limitMb` 以下；问不到或等到头就带着当前读数返回（是否拦人由调用方决定）。
 * @param {number} limitMb @param {number} maxWaitMs @param {AbortSignal} [signal] */
async function waitForVramAtMost(limitMb, maxWaitMs, signal) {
  const until = Date.now() + maxWaitMs;
  for (;;) {
    if (signal?.aborted) throw cancelledError();
    const used = await vramUsedMb();
    if (used == null || used <= limitMb) return used;
    if (Date.now() >= until) return used;
    await new Promise((done) => setTimeout(done, Math.min(400, Math.max(20, until - Date.now()))));
  }
}

/**
 * Human-readable LocalError for a missing/partial weight list (shared wording with local.mjs hints).
 * @param {ReturnType<typeof telaRecipe>} recipe @param {TelaMissing[]} missing @param {string} mainDir
 */
function missingWeightsError(recipe, missing, mainDir) {
  const names = missing.map((one) => (one.reason === 'size'
    ? `${one.name}（已拷 ${((one.size ?? 0) / 1e9).toFixed(2)} GB / 应为 ${(one.bytes / 1e9).toFixed(2)} GB，未拷完）`
    : one.name)).join('、');
  const where = telaModelSearchDirs();
  const hintDirs = [...new Set([...where, mainDir, 'C:\\AI\\tela-models'])].filter(Boolean).join(' 或 ');
  return new LocalError('model-missing',
    `「${recipe.label}」还缺 ${missing.length} 个权重（或文件没拷完）：${names}。`,
    `把缺的文件放到对应子文件夹（diffusion_models / text_encoders / vae / loras）下，例如 ${hintDirs}，或在设置里指定 Tela 权重目录后再生成。`);
}

/**
 * Build the `tela render` argv for one recipe. Ref2VA takes reference pictures via repeatable `--ref` (never
 * `--first-frame`); FL2VA takes `--first-frame` / `--last-frame`. Checkpoint and LoRA are passed as bare filenames so
 * Tela finds them across its merged `TELA_MODELS` + `COMFYUI_MODELS` roots.
 * @param {ReturnType<typeof telaRecipe>} recipe
 * @param {{ width: number, height: number, frames: number, loraStrength?: number, seed?: number, audio?: string,
 *   refs?: string[], firstFrame?: string, lastFrame?: string }} req
 * @param {{ promptFile: string, out: string, vramBudget: string, ramBudget: string }} paths
 */
export function buildTelaArgs(recipe, req, paths) {
  const rawStrength = Number(req.loraStrength ?? 1);
  const strength = Number.isFinite(rawStrength) ? Math.max(0, Math.min(4, rawStrength)) : 1;
  const rawSeed = Number(req.seed ?? -1);
  const seed = Number.isFinite(rawSeed) && rawSeed >= 0 ? Math.trunc(rawSeed) : -1;
  const audio = typeof req.audio === 'string' && req.audio ? req.audio : 'none';
  /** @type {string[]} */
  const args = ['render',
    '--checkpoint', recipe.dit.file,
    '--quant', 'dit=int8', '--quant', 'text=int8', '--quant', 'vae-video-dec=int8',
    '--spark', 'off',
    '--size', `${req.width}x${req.height}`,
    '--frames', String(req.frames),
    '--steps', String(recipe.steps),
    '--cfg', String(recipe.cfg),
    '--shift', recipe.shift,
    '--sampler', recipe.sampler,
    '--seed', String(seed),
    '--audio', audio,
    '--vram-budget', paths.vramBudget,
    '--ram-budget', paths.ramBudget,
    '--preview', 'off',
    '--prompt', `@${paths.promptFile}`,
    '-o', paths.out];
  if (recipe.lora && strength > 0) args.push('--lora', `${recipe.lora.file}:${strength}:fold`);
  if (recipe.knots) args.push('--knots', recipe.knots.join(','));
  if (recipe.base === 'tela-ref2va-int8') {
    for (const ref of req.refs ?? []) if (ref) args.push('--ref', ref);
  } else {
    if (req.firstFrame) args.push('--first-frame', req.firstFrame);
    if (req.lastFrame) args.push('--last-frame', req.lastFrame);
  }
  return args;
}

/**
 * Run one tela.exe child to completion, classifying cancel / timeout / exit code, always cleaning up `running`.
 * @param {string} bin @param {string[]} args @param {TelaRenderReq} req @param {string} taskId
 * @param {{ tail: string[], stderr: string }} state
 */
/**
 * Tela 固定阶段行 → 进度百分比与中文阶段说明（导出供单测与 UI 播报共用）。
 * @param {string} one
 * @returns {{ pct: number | null, stage: string | null }}
 */
export function telaStageForLine(one) {
  if (one.startsWith('model checkpoint=')) return { pct: 4, stage: '加载模型结构' };
  if (one.startsWith('text_weights')) return { pct: 8, stage: '读取文本编码器权重并编码提示词（机械盘首次较慢）' };
  if (one.includes('released text_encoder')) return { pct: 22, stage: '提示词编码完成，释放文本编码器' };
  if (one.startsWith('schedule ')) return { pct: 30, stage: '进入扩散采样（流式跑显存，进度随步数推进）' };
  if (one.startsWith('decode video_vae')) return { pct: 94, stage: '解码视频画面' };
  if (one.startsWith('stages ')) return { pct: 99, stage: '写出视频文件' };
  return { pct: null, stage: null };
}

/**
 * 流式行切分（支持 \r、\n、\r\n 三种换行与跨 chunk 边界）：tqdm 进度帧用 \r 原地刷新时必须即时切出。
 * @param {string} held @param {Buffer | string} chunk
 * @returns {{ lines: string[], rest: string }}
 */
export function splitTelaStream(held, chunk) {
  const text = held + String(chunk);
  /* 末尾单独一个 \r 可能是 \r\n 的前半截：先留着等下一包，避免把 \r\n 切成一个空行 */
  if (text.endsWith('\r')) {
    const body = text.slice(0, -1);
    return { lines: body === '' ? [] : body.split(/\r\n|\r|\n/), rest: '\r' };
  }
  const parts = text.split(/\r\n|\r|\n/);
  return { lines: parts.slice(0, -1), rest: parts[parts.length - 1] };
}

/** @param {string} bin @param {string[]} args @param {any} req @param {string} taskId @param {any} state */
function runTelaProcess(bin, args, req, taskId, state) {
  const timeoutMs = Number.isFinite(req.timeoutMs) && Number(req.timeoutMs) > 0 ? Number(req.timeoutMs) : 1_800_000;
  let held = '';
  const onLine = (/** @type {string} */ line) => {
    const one = line.trim();
    if (!one) return;
    state.tail.push(one);
    if (state.tail.length > 80) state.tail.shift();
    req.onLine?.(one);
    const st = telaStageForLine(one);
    if (taskId && st.pct !== null) reportTask(taskId, 'analyse', st.pct);
    if (st.pct !== null) logTo(`${new Date().toISOString()} [stage] ${one}`);
    if (one.startsWith('[tela:perf]')) logTo(`${new Date().toISOString()} ${one}`);
  };
  const consume = (/** @type {Buffer | string} */ chunk) => {
    const out = splitTelaStream(held, chunk);
    held = out.rest;
    for (const one of out.lines) onLine(one);
  };

  return new Promise((/** @type {(v?: unknown) => void} */ done, /** @type {(e: Error) => void} */ fail) => {
    /** @type {import('node:child_process').ChildProcess} */
    let child;
    try {
      child = (testHooks.spawn ?? ((cmd, a, opts) => spawn(cmd, a, opts)))(bin, args, {
        windowsHide: true,
        env: telaEnv(),
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      fail(new LocalError('engine-failed', 'Tela 引擎进程没能启动。', '检查 tela.exe 是否完整、VC++ 运行库与显卡驱动是否正常。', { detail: e instanceof Error ? e.message : String(e) }));
      return;
    }
    running.add(child);
    /** @type {'' | 'abort' | 'timeout' | 'stop'} */
    let stopCause = shuttingDown ? 'stop' : '';
    let settled = false;
    /** @param {Error | null} [err] */
    const settle = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', onAbort);
      running.delete(child);
      if (err) fail(err); else done();
    };
    const stopChild = () => {
      if (settled) return;
      killTree(child);
    };
    const onAbort = () => {
      if (!stopCause) stopCause = 'abort';
      stopChild();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      if (!stopCause) stopCause = 'timeout';
      stopChild();
    }, timeoutMs);
    req.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', consume);
    child.stderr?.on('data', (chunk) => {
      state.stderr = (state.stderr + String(chunk)).slice(-32_768);
      consume(chunk);
    });
    child.on('error', (err) => {
      if (stopCause || shuttingDown) { settle(cancelledError()); return; }
      logTo(`---- spawn error ----\n${err?.message ?? String(err)}`);
      settle(new LocalError('engine-failed', 'Tela 引擎进程出错中断。', '检查 tela.exe 与显卡驱动，详情见日志。', { detail: err?.message ?? String(err) }));
    });
    child.on('close', (code, signal) => {
      if (held.trim()) onLine(held);
      held = '';
      const cause = stopCause || (stoppedByUs.has(child) || shuttingDown ? 'stop' : '') || (req.signal?.aborted ? 'abort' : '');
      if (!cause && code === 0) { settle(); return; }
      if (cause === 'abort' || cause === 'stop') { settle(cancelledError()); return; }
      const tailLines = state.tail.filter(Boolean);
      const interesting = tailLines.filter((/** @type {string} */ one) => /error|out of memory|no_kernel_image|cudaMalloc/i.test(one));
      const stderrLines = String(state.stderr).trim().split(/\r?\n/).map((/** @type {string} */ one) => one.trim()).filter(Boolean);
      const picked = (interesting.length ? interesting.slice(-5) : (stderrLines.length ? stderrLines.slice(-3) : tailLines.slice(-3))).join('\n');
      logTo(`---- render ${cause === 'timeout' ? 'timeout' : 'failed'} ----\n${tailLines.join('\n')}\n${state.stderr}`);
      if (cause === 'timeout') {
        const limitText = timeoutMs >= 60_000 ? `${Math.max(1, Math.round(timeoutMs / 60_000))} 分钟` : `${Math.max(1, Math.round(timeoutMs / 1000))} 秒`;
        settle(new LocalError('timeout', `Tela 生成超时（超过 ${limitText}）已终止`, '把时长或分辨率调小，或关闭占显存的软件后再试。', { detail: picked }));
        return;
      }
      const said = picked || state.tail.slice(-5).join(' ');
      const flat = said.replace(/\s+/g, ' ').slice(0, 300);
      const why = /multiple of 32/.test(said) ? '出片尺寸必须是 32 的倍数（比如 480×288，不是 480×272）。'
        : /out of memory|cudaMalloc/i.test(said) ? '显存不够：12 GB 卡上 Tela 要独占，先关掉 ComfyUI / ACE 再试，或把分辨率降到 480p。'
          : /no_kernel_image|kernel_image/i.test(said) ? 'tela.exe 编译内核与本机显卡架构不匹配：请运行 Tela 目录里的 install-models.cmd 切换到匹配的预编译内核。'
            : /not found|missing/i.test(said) ? '权重或二进制没找到：检查 Tela 安装文件夹与 models 目录。'
              : `引擎退出码 ${code ?? signal ?? '未知'}。`;
      settle(new LocalError('engine-failed', `Tela 没有出片：${why}`, flat ? `引擎原话：${flat}` : '看 ~/.hhai-studio/logs/tela.log 的最后几行。', { detail: said }));
    });
    if (req.signal?.aborted) onAbort();
  });
}

/**
 * @param {string} bin @param {TelaRenderReq} req @param {ReturnType<typeof telaRecipe>} recipe
 * @param {string[]} refs @param {{ vramBudget: string, ramBudget: string }} budgets
 */
async function executeRender(bin, req, recipe, refs, budgets) {
  const taskId = typeof req.taskId === 'string' ? req.taskId : '';
  /* 临时文件放 Studio 自己的 tmp 目录（不堆系统临时目录根），无论成功、失败、取消、超时都在 finally 删掉 */
  const tmpDir = join(studioHome(), 'tmp', 'tela');
  mkdirSync(tmpDir, { recursive: true });
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const promptFile = join(tmpDir, `tela-prompt-${stamp}.txt`);
  const out = join(tmpDir, `tela-out-${stamp}.mp4`);
  const seedNum = Number(req.seed ?? -1);
  const seed = Number.isFinite(seedNum) && seedNum >= 0 ? Math.trunc(seedNum) : -1;
  const state = { tail: /** @type {string[]} */ ([]), stderr: '' };
  try {
    await writeFile(promptFile, req.prompt, 'utf8');
    const args = buildTelaArgs(recipe, { ...req, refs }, {
      promptFile, out, vramBudget: budgets.vramBudget, ramBudget: budgets.ramBudget,
    });
    const started = Date.now();
    beginTask(taskId, 'analyse');
    await runTelaProcess(bin, args, req, taskId, state);
    const ms = Date.now() - started;
    /** @type {Buffer} */
    let bytes;
    try {
      bytes = await readFile(out);
    } catch {
      throw new LocalError('engine-failed', 'Tela 跑完了但没有落出文件。', '看 ~/.hhai-studio/logs/tela.log 里 -o 的那一行。', { detail: state.tail.slice(-6).join('\n') });
    }
    const perf = state.tail.find((one) => one.startsWith('stages ')) ?? '';
    return {
      bytes,
      seed: seed < 0 ? 0 : seed,
      size: `${req.width}x${req.height}`,
      frames: req.frames,
      ms,
      recipe,
      detail: perf,
      log: state.tail.join('\n'),
    };
  } finally {
    endTask(taskId);
    await unlink(promptFile).catch(() => {});
    await unlink(out).catch(() => {});
  }
}

/**
 * 纯函数：按剩余真实可用显存算 Tela 流式预算，取代旧的「已占用 > 3.6GB 一刀切」——
 * 旧规则在多屏 4K 桌面/副屏吃掉 4GB 显存或 24GB 大卡上全是误伤，而 Tela 本来就能把 DiT 分块流式跑在较小预算里。
 *
 * 问不到卡（nvidia-smi 没应答、输出解析不出数）时不能静默按 10 GB 当预算：返回 `fallback: true` 与一句 why，
 * 由调用方写进 tela.log —— 48 GB 的卡被按 10 GB 跑，人从日志里能看出来，而不是以为引擎只能吃这么多。
 * @param {{ cardMb?: number|null, usedMb?: number|null, minBudgetGb?: number, reserveGb?: number, fallbackGb?: number }} p
 */
export function planTelaVram({ cardMb, usedMb, minBudgetGb = 5, reserveGb = 1, fallbackGb = 10 }) {
  if (!cardMb) {
    const gb = Math.max(4, Math.round(Number(fallbackGb) || 10));
    return {
      ok: true, vramBudget: `${gb}gb`, budgetGb: gb, freeMb: null, minBudgetGb, fallback: true,
      why: '显存总量没读到（nvidia-smi 没应答或解析失败）：按保守预算运行，这张卡的显存可能没用满',
    };
  }
  const capGb = Math.max(4, Math.round(cardMb / 1024) - 2);
  const remainGb = Math.floor(Math.max(0, cardMb - (usedMb ?? 0)) / 1024) - reserveGb;
  const budgetGb = Math.max(4, Math.min(capGb, remainGb));
  return { ok: remainGb >= minBudgetGb, vramBudget: `${budgetGb}gb`, budgetGb, freeMb: Math.max(0, cardMb - (usedMb ?? 0)), minBudgetGb, fallback: false, why: '' };
}

/**
 * @param {TelaRenderReq} req @param {ReturnType<typeof telaRecipe>} recipe @param {string[]} refs
 */
async function runQueuedRender(req, recipe, refs) {
  waitingRenders--;
  activeRenders++;
  let claimed = false;
  try {
    if (shuttingDown || req.signal?.aborted) throw cancelledError(shuttingDown && !req.signal?.aborted ? '软件正在关闭，Tela 排队任务已取消。' : undefined);
    const bin = telaBin();
    if (!bin) {
      throw new LocalError('model-missing', 'Tela 引擎还没装在这台电脑上（找不到 tela.exe）。',
        '在 设置 → 服务 → 本机服务 里指向 Tela 的安装文件夹（含 app\\bin\\tela.exe）。');
    }
    /* 把卡要过来：ComfyUI / ACE 热着时先把它们请下卡，交接失败给一句人话（engine-busy）而不是英文栈或内部原因码 */
    try {
      await claimEngine('tela');
      claimed = true;
    } catch (e) {
      if (e instanceof LocalError && (e.code === 'engine-busy' || e.code === 'vram-busy')) throw e;
      throw new LocalError('engine-busy', '显卡正被其他任务占用，暂时无法启动 Tela 视频。', '请等当前生成任务结束，或稍等几秒后重试。', { detail: e instanceof Error ? e.message : String(e) });
    }
    if (shuttingDown || req.signal?.aborted) throw cancelledError();
    /* 先请走统一账本里登记的空闲暖模型（如提示词 llama-server 等非租约 holder），再读真实剩余显存 */
    await globalResourceBroker()?.evictAllWarm().catch(() => undefined);
    const stillUsed = await waitForVramAtMost(3000, testHooks.vramWaitMs, req.signal);
    if (shuttingDown || req.signal?.aborted) throw cancelledError();
    const cardMb = await vramTotalMb();
    const plan = planTelaVram({ cardMb, usedMb: stillUsed });
    if (!plan.ok) {
      throw new LocalError('vram-busy',
        `显卡可用显存不足：约 ${((stillUsed ?? 0) / 1024).toFixed(1)} GB 被其它程序占用，只剩约 ${((plan.freeMb ?? 0) / 1024).toFixed(1)} GB（需要约 ${plan.minBudgetGb} GB 可用预算），直接跑 Tela 视频会爆显存。`,
        '请关闭占显存的软件，或在设置 → 服务 里点停止其它引擎后再试。');
    }
    const vramBudget = plan.vramBudget;
    /* 每次出片都记一行实际预算：取证时能直接看出「48 GB 的卡拿到的是 46gb 还是兜底的 10gb」 */
    logTo(plan.fallback
      ? `vram budget ${vramBudget} (${plan.why})`
      : `vram budget ${vramBudget} (card ${Math.round((cardMb ?? 0) / 1024)} GB, used ${Math.round((stillUsed ?? 0) / 1024)} GB)`);
    const ramBudget = process.env.TELA_RAM_BUDGET || 'auto';
    return await executeRender(bin, req, recipe, refs, { vramBudget, ramBudget });
  } finally {
    activeRenders--;
    if (claimed) await finishJob('tela').catch(() => {});
  }
}

/**
 * @typedef {{ prompt: string, width: number, height: number, frames: number, steps?: number,
 *   base?: unknown, accel?: unknown, loraStrength?: number, seed?: number,
 *   firstFrame?: string, lastFrame?: string, refs?: string[], refImages?: string[], audio?: string,
 *   signal?: AbortSignal, taskId?: string, onLine?: (line: string) => void, timeoutMs?: number }} TelaRenderReq
 */

/**
 * One render, as a process — serialized through a module-wide queue so at most one `tela render` runs at a time.
 * Progress (`taskId`) only begins once this render actually leaves the queue and spawns. Resolves with the mp4's
 * bytes and what the engine measured.
 *
 * @param {TelaRenderReq} req
 */
export async function generateVideo(req) {
  if (shuttingDown) throw cancelledError('软件正在关闭，无法启动新的 Tela 任务。');
  if (req.signal?.aborted) throw cancelledError();
  const bin = telaBin();
  if (!bin) {
    throw new LocalError('model-missing', 'Tela 引擎还没装在这台电脑上（找不到 tela.exe）。',
      '在 设置 → 服务 → 本机服务 里指向 Tela 的安装文件夹（含 app\\bin\\tela.exe 与 models\\）。');
  }
  const recipe = telaRecipe(baseKeyOf(req.base), typeof req.accel === 'string' ? req.accel : undefined);
  const refs = [...new Set([
    ...(Array.isArray(req.refs) ? req.refs : []),
    ...(Array.isArray(req.refImages) ? req.refImages : []),
  ].map((one) => String(one ?? '').trim()).filter(Boolean))];
  if (recipe.base === 'tela-ref2va-int8' && !refs.length) {
    throw new LocalError('model-input', 'H3 Ref2VA（参考生视频）需要至少一张参考图片。', '请提供 input-reference（参考图），或改用 H3 FL2VA。');
  }
  const weights = weightsFor(recipe.base, undefined, recipe.accel);
  if (weights.missing.length) throw missingWeightsError(recipe, weights.missing, weights.dir);

  waitingRenders++;
  const run = queueTail.then(
    () => runQueuedRender(req, recipe, refs),
    () => runQueuedRender(req, recipe, refs),
  );
  queueTail = run.then(() => {}, () => {});
  return run;
}

/**
 * Parse `doctor --json` for a binary/GPU kernel mismatch (`gpuIssue`): sm architecture mismatch between
 * `build.cuda_architectures` and `gpu.cc`, or `gpu.kernel_image_ok === false`. Returns null when doctor gave nothing
 * conclusive.
 *
 * `gpu.cc` 读成 0（`sm_0`）时先别怪内核：那说明 doctor 连卡都没问出来（2026-12-29 一台新装机驱动只到 CUDA 11.7
 * 时就是这样），所以这时把本机驱动号一起说出来（gpu-driver.mjs），否则人换了内核还是坏。
 * @param {Record<string, any> | null} doc
 * @param {{ driver: string, cuda: string } | null} [driver]
 * @returns {string | null}
 */
export function gpuIssueFromDoctor(doc, driver = null) {
  if (!doc || typeof doc !== 'object') return null;
  const gpu = doc.gpu && typeof doc.gpu === 'object' ? doc.gpu : null;
  const build = doc.build && typeof doc.build === 'object' ? doc.build : null;
  if (!gpu || !build) return null;
  const ccRaw = Number(gpu.cc);
  const sm = Number.isFinite(ccRaw) && ccRaw > 0 ? (ccRaw < 10 ? Math.round(ccRaw * 10) : Math.round(ccRaw)) : 0;
  /** @type {unknown[]} */
  const archRaw = Array.isArray(build.cuda_architectures) ? build.cuda_architectures.map(String) : String(build.cuda_architectures ?? '').split(/[\s,;]+/);
  const archs = [...new Set(archRaw.map((/** @type {unknown} */ one) => Number(String(one).replace(/^sm_/i, ''))).filter((/** @type {number} */ n) => Number.isInteger(n) && n > 0))];
  const archBad = archs.length > 0 && sm > 0 && !archs.includes(sm);
  const kernelBad = gpu.kernel_image_ok === false;
  if (!archBad && !kernelBad) return null;
  if (archBad || (kernelBad && sm > 0 && archs.length > 0 && !archs.includes(sm))) {
    const archText = archs.length ? archs.map((a) => `sm_${a}`).join('、') : '未知';
    return `当前 tela.exe 编译架构为 ${archText}，与本机显卡 sm_${sm}（${gpu.name || '当前显卡'}）不匹配，请运行 Tela 目录里的 install-models.cmd（选 -Bin orig 或自动）切换到官方预编译内核。`;
  }
  const why = gpu.kernel_image_error ? `（${String(gpu.kernel_image_error).slice(0, 160)}）` : '';
  const said = `当前 tela.exe 的 CUDA 内核在本机显卡（${gpu.name || `sm_${sm}`}）上无法加载${why}，请运行 Tela 目录里的 install-models.cmd 切换到匹配的官方预编译内核。`;
  const note = sm === 0 ? driverShortfallNote(driver) : '';
  return note ? `${said} ${note}` : said;
}

/**
 * Run/cached `doctor --json` (does not load model weights). Parses stdout JSON even when doctor exits 1 (incomplete models).
 * @param {boolean} [force]
 */
export function refreshTelaDoctor(force = false) {
  const bin = telaBin();
  if (!bin) return Promise.resolve(null);
  if (!force && doctorCache.bin === bin && doctorCache.at && Date.now() - doctorCache.at < (doctorCache.data ? 60_000 : 10_000)) {
    return Promise.resolve(doctorCache.data);
  }
  if (doctorInflight) return doctorInflight;
  doctorInflight = (async () => {
    /** @type {Record<string, any> | null} */
    let data = null;
    if (testHooks.doctor) {
      try { data = await testHooks.doctor(); } catch { data = null; }
    } else {
      data = await new Promise((done) => {
        execFile(bin, ['doctor', '--json'], { timeout: 10_000, windowsHide: true, maxBuffer: 4 << 20, env: telaEnv() }, (_err, stdout) => {
          try {
            const text = String(stdout ?? '').trim();
            const parsed = text ? JSON.parse(text) : null;
            done(parsed && typeof parsed === 'object' && (parsed.gpu || parsed.build) ? parsed : null);
          } catch { done(null); }
        });
      });
    }
    doctorCache = { bin, at: Date.now(), data };
    return data;
  })().finally(() => { doctorInflight = null; });
  return doctorInflight;
}

/**
 * What the settings page shows. `gpuIssue` comes from the 60 s cached `doctor --json` check (a background refresh is
 * kicked when stale, so this synchronous call never blocks on a stuck binary; telaRoute awaits it once per request).
 */
export function telaStatus() {
  const folder = telaFolder();
  const bin = telaBin();
  const modelDirs = telaModelSearchDirs();
  const mainModels = telaModels();
  const weights = weightsAt(undefined, 'tela-turbo-8');
  const bases = { fl2va: telaBaseReady('tela-fl2va-int8'), ref2va: telaBaseReady('tela-ref2va-int8') };
  if (bin && (doctorCache.bin !== bin || Date.now() - doctorCache.at >= 60_000)) void refreshTelaDoctor().catch(() => {});
  let bytes = 0;
  for (const one of [...TELA_WEIGHTS, TELA_REF2VA_DIT]) {
    for (const root of modelDirs) {
      const seen = inspectFile(join(root, one.folder, one.file));
      if (seen) { bytes += seen.size; break; }
    }
  }
  return {
    installed: Boolean(bin),
    folder,
    bin,
    models: mainModels,
    modelDirs,
    version: versionCache ?? '',
    ready: Boolean(bin) && (bases.fl2va || bases.ref2va),
    bases,
    gpuIssue: bin && doctorCache.bin === bin ? gpuIssueFromDoctor(doctorCache.data, nvidiaDriver()) : null,
    missing: weights.missing.map((one) => ({
      file: one.file, folder: one.folder, name: one.name, bytes: one.bytes,
      ...(one.reason ? { reason: one.reason, size: one.size, expected: one.expected } : {}),
    })),
    bytes,
  };
}

/** The folder the person chose for Tela: absolute, with app\bin\tela.exe inside. @param {unknown} raw */
export function setTelaFolder(raw) {
  const at = typeof raw === 'string' ? raw.trim() : '';
  if (!at || !isAbsolute(at)) {
    throw new LocalError('bad-request', '这个文件夹路径无效。', '选 Tela 的安装文件夹（里面有 app\\bin\\tela.exe 与 models\\）。');
  }
  const folder = resolve(at);
  if (!hasTela(folder)) {
    throw new LocalError('bad-request', '这个文件夹里没有 app\\bin\\tela.exe，不是 Tela 的安装目录。', '选解压出来的那一层，例如 …\\tela（里面有 app、models 两个文件夹）。');
  }
  swept = { at: 0, folder: '' };
  versionCache = null;
  doctorCache = { bin: '', at: 0, data: null };
  writePrefs({ telaFolder: folder });
  /* 顺带解析一次权重搜索候选（<folder>/models、索引、SSD、库内 video/minimax-h3），让新目录立即生效 */
  telaModelSearchDirs();
  return folder;
}

/**
 * 本机 Tela 的 API（设置 → 服务 → 本机服务 → Tela）。
 *
 * 只有两个动作用得到：看状态、换安装目录。Tela 没有「启动/停止」——每个任务一个进程，从 Studio 这边看它
 * 在不在，等于「能不能出片」（ready），而不是「后台有没有服务在跑」。
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
/**
 * Settings-page scan: find every Tela install under a root the user names. Exists because a library does not always
 * land in one of the four layouts sweepForTela knows — someone else's machine, a removable disk, a folder they made up.
 *
 * Deliberately bounded: depth 3 and 6 000 directories. Measured on this machine (2026-12-24, F: is a hard disk):
 * 20 000 folders took 75 s, 6 000 takes 1.8 s — a whole-disk walk that takes a minute looks like a hang, and a Tela
 * install is always shallow (`<x>\tela\app\bin\tela.exe`). The walk itself is discover.mjs, shared with ACE and
 * VoiceLab, so junctions are resolved and de-duplicated the same way everywhere (`models → C:\AI\tela-models` would
 * otherwise send the walk into another tree).
 */
const SCAN_MAX_DEPTH = 3;
const SCAN_MAX_DIRS = 6000;

/** What to show for one hit: where it is, how complete it is, which bases its weights cover. */
function describeTela(/** @type {string} */ dir) {
  const models = join(dir, 'models');
  const hasModels = existsSync(models);
  const present = hasModels ? TELA_WEIGHTS.filter((one) => existsSync(join(models, one.folder, one.file))) : [];
  /** Ref2VA's DiT is not in TELA_WEIGHTS (that list is FL2VA's five), but seeing it is the difference between
   *  "this folder is complete" and "this folder is missing 20 GB", so say it outright. */
  const ref2va = hasModels && existsSync(join(models, 'diffusion_models', 'minimax_h3_ref2va_pruned_int8_convrot.safetensors'));
  return {
    folder: dir,
    hasModels,
    weights: present.length,
    of: TELA_WEIGHTS.length,
    bases: [
      ...(present.length === TELA_WEIGHTS.length ? ['fl2va'] : []),
      ...(ref2va ? ['ref2va'] : []),
    ],
  };
}

/**
 * @param {string} root
 * @returns {{ found: ReturnType<typeof describeTela>[], visited: number, truncated: boolean }}
 */
export function scanForTela(root) {
  const scanned = findFolders({ roots: [root], maxDepth: SCAN_MAX_DEPTH, maxDirs: SCAN_MAX_DIRS, accept: hasTela });
  return { found: scanned.found.map(describeTela), visited: scanned.visited, truncated: scanned.truncated };
}

/**
 * One HTTP surface for the settings page: status, the folder it points at, the doctor dump, stopping a stuck render,
 * and the scan above. Everything Tela-related that the UI needs goes through here.
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
 * @param {string[]} parts
 */
export async function telaRoute(req, res, parts) {
  try {
    if (parts.length === 1 && parts[0] === 'status' && req.method === 'GET') {
      await refreshTelaDoctor().catch(() => null);
      return json(res, 200, { ...telaStatus(), version: await telaVersion(), lease: leaseState(), ssdCache: telaSsdCachePlan() });
    }
    if (parts.length === 1 && parts[0] === 'folder' && req.method === 'PUT') {
      const body = await readJson(req);
      setTelaFolder(body?.path);
      await refreshTelaDoctor().catch(() => null);
      return json(res, 200, { ...telaStatus(), version: await telaVersion(), lease: leaseState() });
    }
    /* 立刻收掉残留的 tela.exe（设置里的「停掉正在跑的」）：正常情况不会有人点，取消之后卡住才用得上 */
    if (parts.length === 1 && parts[0] === 'stop' && req.method === 'POST') {
      const stopped = await stopTelaRenders();
      return json(res, 200, { ...stopped, status: telaStatus() });
    }
    /* doctor 会加载 CUDA、要几秒，所以只在被问到时跑，不进 status */
    if (parts.length === 1 && parts[0] === 'doctor' && req.method === 'POST') {
      const bin = telaBin();
      if (!bin) throw new LocalError('model-missing', 'Tela 还没装在这台电脑上。', '先在上面的「安装文件夹」里指向 tela.exe 所在的目录。');
      const out = await new Promise((/** @type {(v: string) => void} */ done) => {
        execFile(bin, ['doctor'], { timeout: 60_000, windowsHide: true, maxBuffer: 4 << 20, env: telaEnv() }, (e, stdout, stderr) => {
          done(`${stdout ?? ''}${stderr ?? ''}${e ? `\n(退出码 ${e.code ?? '未知'})` : ''}`);
        });
      });
      return json(res, 200, { ok: true, doctor: out, status: telaStatus() });
    }
    /* 设置页的「扫描」：给一个根目录，找出里面所有 Tela 安装（限深度 4、两万目录） */
    if (parts.length === 1 && parts[0] === 'scan' && req.method === 'POST') {
      const body = await readJson(req);
      const root = typeof body?.root === 'string' ? body.root.trim() : '';
      if (!root) throw new HttpError(400, '要给一个根目录，比如 D:\\ 或 D:\\AI。', { code: 'bad-request' });
      if (!existsSync(root)) throw new HttpError(400, `没有这个目录：${root}`, { code: 'bad-request' });
      const scanned = scanForTela(root);
      return json(res, 200, { root, ...scanned });
    }
    throw new HttpError(404, '没有这个接口。', { code: 'bad-request' });
  } catch (e) {
    const err = e instanceof LocalError ? e : null;
    if (e instanceof HttpError) throw e;
    if (err) throw new HttpError(err.code === 'bad-request' ? 400 : 500, err.message, { code: err.code, ...(err.action ? { action: err.action } : {}) });
    throw e;
  }
}
