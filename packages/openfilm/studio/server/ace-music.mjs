// @ts-check
/**
 * ACE Music V1 Flash, the music engine of an ACE Music folder on this computer. It is not one of the library's models:
 * Studio starts the service beside itself (`acemusic service start`), asks it for a song over HTTP, and stops it again —
 * and never starts its Python itself unless the person generates music or presses Start.
 *
 *   GET  /api/ace-music/status   where it is, whether it answers, what its readiness is, and the port it answers on
 *   POST /api/ace-music/start    the service started if it was not already, waiting for `readiness == ready` (20 min)
 *   POST /api/ace-music/stop     only an instance Studio started itself is stopped (POST /api/shutdown)
 *   PUT  /api/ace-music/folder   the folder the person chose
 *   POST /api/ace-music/wake     the model made ready before a song is asked of it (start, wake, wait for ready)
 *   GET  /api/ace-music/cover    whether SheetSage2 is set up (a cover of a song without its own score needs it)
 *   PUT  /api/ace-music/cover    the SheetSage2 folder, checked by the service and remembered there
 *   GET  /api/ace-music/song     the ACE number of a song made here, found by its file's path (null when it has none)
 *
 * Beyond the plain song this sidecar can build on one it made before: a **retake** keeps the first N seconds of a
 * song and writes the rest again (`retakeSong`), and a **cover** follows a song's score with a new arrangement
 * (`coverSong`, via its score — `songScore`). A song made with `abc: true` carries its score, so it covers with
 * nothing else installed; any other song needs SheetSage2, which is its own refusal (`sheetsage2-missing`).
 *
 * The folder is found like IndexTTS's (indextts.mjs): what the person chose, then `HHAI_ACEMUSIC_DIR`, then the default
 * `D:\ACE-Music-V1-Flash` only while it is still whole, then a scan of the model roots. A folder is an ACE Music install
 * when it holds `acemusic-windows-amd64\acemusic.exe` (or `acemusic.exe`) and a `models\` folder.
 *
 * The service is a Windows program of its own. It listens on 127.0.0.1 only (23765, falling back to 23784 when that is
 * taken); the address it really took is in `%USERPROFILE%\.config\acemusic\service.json`. There is no key and no login.
 *
 * Two things bite a first run here, and both are said plainly rather than retried in the dark:
 *   · A first `service start` bootstraps Python and torch (about 2.2 GB, one of them from GitHub Releases); with no such
 *     network it never reaches `ready`, so the timeout says what it was waiting for. Measured on this build: a cold start
 *     (model loaded from cold) reaches ready in 432 s, a warm one in 119 s — the 1200 s budget covers both.
 *   · `readiness != ready` answers `POST /api/sessions` with **503**: that is "not ready yet", never "your request is
 *     wrong", so it is a LocalError of its own kind.
 *
 * And two things the measurement settled, so that nothing here has to learn them again:
 *   · `--staged` is never passed to `service start`: it unloads the LM and reloads a worker that dies at once (exit 5).
 *   · `POST /api/sessions` always says `abc: false` unless ABC was asked for: the service's own default costs ~58 s a song.
 *
 * The runtime under `%LOCALAPPDATA%\acemusic\runtime` may have been built by hand on this machine (a borrowed system
 * torch with a ready mark): nothing here deletes or rebuilds it, and `ACEMUSIC_AUTO_CONFIG=0` keeps the service itself
 * from rewriting it.
 *
 * Nothing is spawned inside this module's load: the computer it runs on may have no ACE Music at all, and Studio's own
 * server must start the same with or without it.
 */
import { spawn, execFile } from 'node:child_process';
import { assignToEngineJob } from '../../src/job-guard/job-guard.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cp, writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { rootsForKind, walkFolders } from './discover.mjs';
import { claimEngine, finishJob, holdsLease, leaseState, releaseLeaseHolder, retainForWarmup } from './gpu-lease.mjs';
import { globalResourceBroker } from '../../src/resource-broker.mjs';
/* ACE 的低显存分界只有一处定义（src/hardware-profile.mjs） */
import { ACE_LOW_VRAM_MAX_GB as ACE_LOW_VRAM_MAX } from '../../src/hardware-profile.mjs';
let activeAceJobs = 0;
async function finishAceJob(keepWarmPort = -1) {
  if (--activeAceJobs !== 0) return;
  for (const [port, pending] of wakes) {
    if (port !== keepWarmPort) wakes.delete(port);
    else {
      // Bridge the gap between wake acknowledgement and the first status update.
      setTimeout(() => {
        if (wakes.get(port) === pending) wakes.delete(port);
      }, 10_000).unref();
    }
  }
  await finishJob('ace');
}

/** 复位本机实例的进程句柄/状态（不碰外部服务）。 */
function resetAceOwn() {
  own.child = null;
  own.pid = null;
  own.started = false;
  own.error = null;
}

/** 强杀本 Studio 起的 ACE 进程树（Windows taskkill 带子进程；其他平台退到句柄 kill）。 @param {number} pid */
function killAceTree(pid) {
  return new Promise((done) => {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => done(undefined));
    } else {
      try { own.child?.kill(); } catch { /* gone */ }
      done(undefined);
    }
  });
}

/** 把 ACE 租约还回去（没有活动任务时）；活动任务在跑时返回 busy，不强杀。 */
async function releaseAceOwnLease() {
  if (activeAceJobs) return { released: false, reason: 'busy' };
  await releaseLeaseHolder('ace');
  return { released: true };
}

/** Automatic handoff must never interrupt a song or kill an external service. */
export async function releaseAceLease() {
  if (activeAceJobs) return { released: false, reason: 'busy' };
  const health = await aceMusicHealth();
  /* 服务没起来 / 不是本 Studio 起的实例：失败启动留下的残留租约必须清掉，
     不能把 holder 卡在 ace 上挡住下一台引擎（2026-12-29 实测：超分被误判 busy）。 */
  if (!health.up) { await releaseLeaseHolder('ace'); return { released: true, reason: 'not-running' }; }
  if (!own.started) { await releaseLeaseHolder('ace'); return { released: true, reason: 'external-service' }; }
  const result = await stopAceMusic();
  return { released: result.stopped && !(await aceMusicHealth()).up };
}
import { studioHome } from './projects.mjs';
import { patchAceWarmupRuntimes } from './patches/ace-warmup.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';
import { MIN_DRIVER_MAJOR, driverShortfallNote, nvidiaDriver } from './gpu-driver.mjs';
import { vramGb } from '../../src/vram.mjs';

/** The id the model list uses for it. */
export const ACE_MUSIC_ID = 'ace-music-v1-flash';
/** The service's own default port. */
export const DEFAULT_PORT = 23765;
/** The last port it falls back to when the default is taken (docs/API.md). */
export const FALLBACK_PORT = 23784;
/** Said wherever the engine is named: code and weights are not the same licence. */
export const LICENSE = 'ACE Music v1 Flash 社区许可（权重，商用红线：年收入 > 50 万美元须书面告知、对外托管网站须另行许可）；代码 Apache-2.0';
/** Where ACE Music V1 Flash is by default on the computer this was built for. */
const DEFAULT_FOLDER = 'D:\\ACE-Music-V1-Flash';
/** The folder the portable build puts its program in. */
const EXE_SUBDIR = 'acemusic-windows-amd64';
/** 权重仓里这一套模型所在的文件夹名（总仓/安装目录里同名，见 aceModelsFolder）。 */
const ACE_MODELS_DIR = 'ACE-Music-V1-Flash';
/** A first start bootstraps uv/Python/torch (~2.2 GB); after that it is only the model load. */
const START_BUDGET_MS = 1_200_000;
/** 第一次在这台电脑上准备 Python 环境（uv + torch，走镜像约 2–4 GB）：给它 40 分钟，装的人不用盯着。 */
const SETUP_BUDGET_MS = 1_800_000;
const STATUS_TIMEOUT_MS = 1500;
/** 问一次 venv 里的 torch 要多久：torch 的 DLL 可能跨共享盘读，冷的时候实测几十秒。 */
const DEVICE_PROBE_TIMEOUT_MS = 240_000;
/** How long one flac download may take once a song is complete. */
const FETCH_TIMEOUT_MS = 120_000;
/** How often the events endpoint is polled while a song runs. */
const POLL_MS = 800;
/** The sample rate every `audio.end` is counted in (docs/API.md). */
const SAMPLE_RATE = 48_000;

/** The instance this Studio started, if it started one. */
const own = /** @type {{ pid: number | null, child: import('node:child_process').ChildProcess | null, error: string | null, started: boolean }} */ ({ pid: null, child: null, error: null, started: false });

/**
 * @typedef {{ folder: string, configured: boolean, running: boolean, ready: boolean, loading: boolean,
 *   progress: number | null, message: string, port: number, readiness: string, error?: string, license: string }} AceMusicStatus
 */

/** @param {string} p */
function isFile(p) {
  try { return statSync(p).isFile(); } catch { return false; }
}

/** The service's program inside a folder, or '' when it is not there. @param {string} folder */
export function aceMusicExe(folder) {
  if (!folder) return '';
  for (const at of [join(folder, EXE_SUBDIR, 'acemusic.exe'), join(folder, 'acemusic.exe')]) {
    if (isFile(at)) return at;
  }
  return '';
}

/** 一个路径是不是文件夹。
 * @param {string} p */
function isDir(p) {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

/**
 * 「权重在哪」：ACE 的 `--models`。默认是安装目录里的 `models`，但权重仓统一以后，权重可以只放在总仓里
 * （本机 `F:\HAIM\ACE-Music-V1-Flash\models`），安装目录只留程序（约 200 MB）。顺序：
 *
 *   `HHAI_ACEMUSIC_MODELS` 点名的 → 模型根（prefs.modelRoot）下的 `ACE-Music-V1-Flash\models`（要有 lm 与 dit 两层）
 *   → 安装目录的 `models`
 *
 * 最后一条是旧行为：老机器上安装目录里本来就有 models（或用目录联接指过去），一切照旧。
 * 这样换一台电脑，只要把 HAIM 挂上并把模型根指到它，ACE 不用再把 25 GB 权重抄一份到安装目录。
 * @param {string} folder @returns {string}
 */
export function aceModelsFolder(folder) {
  const env = typeof process.env.HHAI_ACEMUSIC_MODELS === 'string' ? process.env.HHAI_ACEMUSIC_MODELS.trim() : '';
  if (env && isDir(env)) return resolve(env);
  const root = readPrefs().modelRoot;
  if (typeof root === 'string' && root) {
    const at = join(root, ACE_MODELS_DIR, 'models');
    if (isDir(join(at, 'lm')) && isDir(join(at, 'dit'))) return at;
  }
  return folder ? join(folder, 'models') : '';
}

/** Whether a path is an ACE Music folder: its program and the `models` folder it is given. @param {string} folder */
export function hasAceMusic(folder) {
  if (!folder) return false;
  return Boolean(aceMusicExe(folder)) && isDir(aceModelsFolder(folder));
}

/** The folders an ACE Music may be in when the person has not said where it is: the model roots and their children,
 *  the default's parents, and the home folder. The walking itself lives in discover.mjs — one copy for every engine.
 *  @returns {string[]} */
function aceMusicCandidates() {
  const prefs = readPrefs();
  /** @type {{ root: string, depth: number }[]} */
  const roots = [
    ...rootsForKind(prefs, 'music', 2),
    { root: dirname(DEFAULT_FOLDER), depth: 1 },
    { root: dirname(dirname(DEFAULT_FOLDER)), depth: 2 },
    { root: homedir(), depth: 1 },
  ];
  /* 6000 folders is far more than a model root has; it is there so one bad root cannot hang the settings page */
  return walkFolders({ roots, maxDepth: 2, maxDirs: 6000 }).dirs;
}

/** The folder ACE Music is in as configured, else the first place it is actually found. @returns {string} */
export function aceMusicFolder() {
  const prefs = readPrefs();
  /* a folder the person gave is the answer whether or not it is right (status says whether it was found): falling back
     to somewhere else behind their back would start a different install than the one they pointed at */
  if (typeof prefs.aceMusicDir === 'string' && prefs.aceMusicDir) return prefs.aceMusicDir;
  const env = typeof process.env.HHAI_ACEMUSIC_DIR === 'string' ? process.env.HHAI_ACEMUSIC_DIR : '';
  if (env && hasAceMusic(env)) return env;
  if (hasAceMusic(DEFAULT_FOLDER)) return DEFAULT_FOLDER;
  return aceMusicCandidates().find((folder) => hasAceMusic(folder)) ?? '';
}

/** Whether ACE Music is on this computer (its program and its models folder). */
export function aceMusicFound() {
  return hasAceMusic(aceMusicFolder());
}

/** ACE Music V1 Flash as the engine list says it: a service of its own, offered like Breeze's and IndexTTS's. */
export function aceMusicEngine() {
  const folder = aceMusicFolder();
  const found = hasAceMusic(folder);
  return {
    id: ACE_MUSIC_ID,
    name: 'ACE Music V1 Flash',
    engine: 'ace-music',
    by: 'ACE Music (TimeDomain)',
    kinds: ['music'],
    installed: found,
    on: found,
    available: found,
    license: LICENSE,
    ...(found ? {} : { code: 'engine-missing', reason: '没有找到 ACE Music V1 Flash 的目录（里面有 acemusic-windows-amd64\\acemusic.exe 与 models）；在 设置 → 服务 → 本机服务 里指定它的位置。' }),
  };
}

/** The file the service writes its real address to. */
export function serviceJsonPath() {
  return join(homedir(), '.config', 'acemusic', 'service.json');
}

/**
 * The port named in the service's own `service.json`, or null: `port`, or a `url`/`address` that carries one. The file
 * is written under the person's home; its exact keys have drifted between versions, so several shapes are read.
 * @param {unknown} raw
 * @returns {number | null}
 */
export function portOfServiceJson(raw) {
  const said = raw && typeof raw === 'object' && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
  /** @param {unknown} value */
  const clean = (value) => {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
  };
  const direct = clean(said.port);
  if (direct) return direct;
  for (const key of ['url', 'address', 'base', 'endpoint']) {
    const value = said[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    const text = value.trim();
    /* `host:port` and `scheme://host:port` alike: a bare host:port is not a URL to the URL parser */
    const named = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:\[[^\]]+\]|[^\s/]+):(\d{1,5})(?:\/.*)?$/i.exec(text);
    const bare = named ? clean(named[1]) : null;
    if (bare) return bare;
    try { const p = clean(new URL(text).port); if (p) return p; } catch { /* not an address */ }
  }
  for (const key of ['service', 'server', 'listen']) {
    const nested = said[key];
    if (nested && typeof nested === 'object') {
      const p = portOfServiceJson(nested);
      if (p) return p;
    }
  }
  return null;
}

/** The port the service wrote down last time it started, or null. @returns {number | null} */
function serviceJsonPort() {
  try { return portOfServiceJson(JSON.parse(readFileSync(serviceJsonPath(), 'utf8'))); } catch { return null; }
}

/**
 * The ports health asks, in order. An address given by `HHAI_ACEMUSIC_URL` names one service and is the only one
 * asked: falling back to 23765 / 23784 could answer with a *different* instance than the one that was named (a
 * second install, or one left over from a profile), and Studio would then talk to a service nobody pointed it at.
 * Without it these are the ports `portsToTry` makes: what the service wrote down, its default and its last fallback.
 * @returns {number[]}
 */
export function healthPorts() {
  const env = String(process.env.HHAI_ACEMUSIC_URL || '').trim();
  if (env) {
    try {
      const p = Number(new URL(env).port);
      if (Number.isInteger(p) && p > 0 && p < 65536) return [p];
    } catch { /* not an address: fall through */ }
  }
  return portsToTry(serviceJsonPort());
}

/** The port this Studio will talk to: `HHAI_ACEMUSIC_URL`, else what the service wrote down, else its default. */
export function aceMusicPort() {
  return healthPorts()[0] ?? DEFAULT_PORT;
}

/**
 * The ports worth asking, in order, without repeats: the one this Studio believes, then the default and the last
 * fallback (a service that moved to 23784 still answers even before its `service.json` is read).
 * @param {number | null} [configured]
 * @returns {number[]}
 */
export function portsToTry(configured = null) {
  /** @type {number[]} */
  const out = [];
  for (const port of [configured, DEFAULT_PORT, FALLBACK_PORT]) {
    if (Number.isInteger(port) && /** @type {number} */ (port) > 0 && !out.includes(/** @type {number} */ (port))) out.push(/** @type {number} */ (port));
  }
  return out;
}

/** @param {number} port */
const base = (port) => `http://127.0.0.1:${port}`;

/** @param {number} ms */
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** ACE Music's words in Studio's own log (`~/.hhai-studio/logs/ace-music.log`), never in a reply. @param {string} line */
function logLine(line) {
  try {
    const at = join(studioHome(), 'logs', 'ace-music.log');
    mkdirSync(dirname(at), { recursive: true });
    appendFileSync(at, `${new Date().toISOString()} ${line}\n`);
  } catch { /* a log is not worth failing over */ }
}

/**
 * One JSON answer from the service.
 * @param {string} path @param {number} port @param {number} [timeoutMs]
 * @returns {Promise<any>}
 */
async function probeJson(path, port, timeoutMs = STATUS_TIMEOUT_MS) {
  const res = await fetch(`${base(port)}${path}`, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

import { inferenceEnv } from '../../src/inference-gate.mjs';
import { readAheadAce } from './ace-read-ahead.mjs';
import { portOpen } from './local-service-port.mjs';

/**
 * The service's answer to "are you there, and is your model ready?", asked over the ports worth trying.
 * @returns {Promise<{ up: boolean, ready: boolean, readiness: string, port: number }>}
 */
export async function aceMusicHealth() {
  const ports = healthPorts();
  const key = ports.join(',');
  const pending = probes.get(key);
  if (pending) return pending;
  const request = probeAcePorts(ports).finally(() => probes.delete(key));
  probes.set(key,request);
  return request;
}

/** @type {Map<string, ReturnType<typeof probeAcePorts>>} */
const probes = new Map();
/** @type {Map<number, Promise<void>>} */
const wakes = new Map();
let hintedAt = -Infinity;

/** @param {{busy?:boolean, running?:unknown, queued?:unknown, readiness?:string} | null} info */
export function idleColdAce(info) {
  /** @param {unknown} value */
  const empty = value => value === 0 || (value !== null && typeof value === 'object' && Object.keys(value).length === 0);
  return info?.readiness === 'cold' && info.busy === false && empty(info.running) && empty(info.queued);
}

/** Only an existing Studio service may be warmed speculatively. No prompt,
 * no session, no sidecar spawn and no transfer of GPU ownership. */
export async function hintAceWarmup() {
  const eligible = () => own.started && !process.env.HHAI_ACEMUSIC_URL && !activeAceJobs &&
    performance.now()-hintedAt >= 60_000;
  if (!eligible()) return {accepted:false};
  const health = await aceMusicHealth();
  if (!health.up || health.readiness !== 'cold') return {accepted:false};
  if (!idleColdAce(await probeJson('/api/info',health.port).catch(()=>null))) return {accepted:false};
  const retained = await retainForWarmup('ace',()=>{
    if (!eligible()) return false;
    activeAceJobs++;
    hintedAt=performance.now();
    return true;
  });
  if (!retained) return {accepted:false};
  try {
    await wakeOnce(health.port);
    return {accepted:wakes.has(health.port)};
  } finally { await finishAceJob(health.port); }
}

/* ---------- 打开面板就先热（read ahead）：省掉「点生成才开始加载」的那一次等待 ---------- */

/** 两次提前热之间至少隔这么久：面板开关几下不该反复把 9 GB 权重搬上卡。 */
export const AHEAD_GAP_MS = 120_000;
/** 上一次提前热的时间点（performance.now）。 */
let aheadAt = -Infinity;

/**
 * 忘掉「刚热过」（换位宽/换后端之后用）：位宽换了服务会被停掉，可如果这段「120 秒内不重复热」还记着，
 * 下一次「准备模型」只会回一句 recent 然后什么也不做 —— 用户点了没反应。停掉服务就该同时忘掉它。
 */
export function resetAceAhead() {
  aheadAt = -Infinity;
}

/**
 * 要不要替这个人先把模型热起来（纯判断，方便单测）。
 *
 * 前置条件只有一条：**这张卡现在真的空着**。有任务在跑、有重任务在排队、或者用户自己就选了
 * 「跑完立刻释放」（releaseAfterJob=always），都不许动——提前热把别人正在跑的图挤下卡是最坏的结果。
 * @param {{ up?: boolean, ready?: boolean, readiness?: string, busy?: boolean, active?: number,
 *   heavyQueued?: boolean, mode?: string, sinceHintMs?: number }} [said]
 * @returns {{ accepted: boolean, reason: string }}
 */
export function aceAheadDecision({ up = false, ready = false, readiness = 'cold', busy = false,
  active = 0, heavyQueued = false, mode = 'idle', sinceHintMs = Infinity } = {}) {
  if (busy) return { accepted: false, reason: 'busy' };
  if (up) return { accepted: false, reason: ready ? 'ready' : (readiness || 'up') };
  if (active > 0 || heavyQueued) return { accepted: false, reason: 'gpu-busy' };
  if (mode === 'always') return { accepted: false, reason: 'mode-always' };
  if (sinceHintMs < AHEAD_GAP_MS) return { accepted: false, reason: 'recent' };
  return { accepted: true, reason: 'cold' };
}

/**
 * 后台把服务起起来并热到 ready，**不等它**：面板一打开就调用，用户写提示词的时间正好用来加载。
 * 失败只写日志（真正的生成会自己再试一次并把原因说出来）。
 * @returns {Promise<{ accepted: boolean, reason: string }>}
 */
export async function startAceAhead() {
  if (process.env.HHAI_ACEMUSIC_URL) return { accepted: false, reason: 'external-service' };
  const health = await aceMusicHealth().catch(() => ({ up: false, ready: false, readiness: 'cold' }));
  const snap = globalResourceBroker()?.snapshot?.() ?? null;
  const decision = aceAheadDecision({
    up: health.up, ready: health.ready, readiness: health.readiness,
    busy: activeAceJobs > 0,
    active: snap ? snap.active.length : 0,
    heavyQueued: Boolean(snap?.hasHeavyQueue),
    mode: leaseState().mode,
    sinceHintMs: performance.now() - aheadAt,
  });
  if (!decision.accepted) return decision;
  aheadAt = performance.now();
  activeAceJobs++;
  logLine('read ahead: 面板打开，后台先热（不占前台等待）');
  void startAceShared(START_BUDGET_MS)
    .then(() => logLine('read ahead: ready'))
    .catch((e) => logLine(`read ahead 没热起来：${e instanceof Error ? e.message : String(e)}`))
    .finally(() => { void finishAceJob(); });
  return decision;
}

/** @param {number[]} ports */
async function probeAcePorts(ports) {
  for (const port of ports) {
    try {
      const identity = await probeJson('/api/identity', port);
      if (identity?.service !== 'acemusic') continue;
      const info = await probeJson('/api/info', port).catch(() => null);
      const readiness = typeof info?.readiness === 'string' && info.readiness ? info.readiness : 'unknown';
      if (readiness === 'ready' || readiness === 'failed') wakes.delete(port);
      return { up: true, ready: readiness === 'ready', readiness, port };
    } catch { /* not this port */ }
  }
  return { up: false, ready: false, readiness: 'cold', port: aceMusicPort() };
}

/**
 * A service that answers with `readiness: failed` will not become ready by waiting: its models failed to load and
 * the service says so (docs/CLI.md: read `service.log`, fix the cause, start it again). Waiting out the budget
 * would only end in a timeout that talks about the first start's download, which is not what happened — so this
 * says it now, with the loader's own words from `GET /api/startup` when it gives them.
 * @param {number} port
 * @returns {Promise<LocalError>}
 */
async function failedError(port) {
  let said = '';
  try {
    const startup = await probeJson('/api/startup', port, 5000);
    const models = Array.isArray(startup?.models) ? /** @type {Record<string, unknown>[]} */ (startup.models) : [];
    said = models
      .filter((one) => one && one.status === 'failed' && typeof one.error === 'string' && one.error)
      .map((one) => `${String(one.name ?? 'model')}：${String(one.error)}`)
      .join('；')
      .slice(0, 300);
  } catch { /* a service without /api/startup: the message stands without the loader's words */ }
  return new LocalError('engine-failed',
    `ACE Music V1 Flash 的模型没有加载起来（readiness: failed）${said ? `：${said}` : '。'}`,
    '看它的日志（~/.config/acemusic/service.log 与歌曲目录下 logs/），把原因修好后重启这个服务，再试一次。');
}

/**
 * The state of the service, as the page shows it.
 * @returns {Promise<AceMusicStatus>}
 */
export async function aceMusicStatus() {
  const folder = aceMusicFolder();
  const configured = hasAceMusic(folder);
  const now = await aceMusicHealth();
  const running = now.up;
  if (running) own.error = null;
  const ready = running && now.ready;
  const loading = running && !ready && now.readiness === 'warming';
  const error = running ? undefined : own.error ?? undefined;
  /* Triton 内核冒烟失败时回退了 transformers：把原因留在状态消息里，面板能看到「为什么没走量化」 */
  const lmNote = lastLmProbeError ? `（Triton 内核不可用，已回退 transformers：${lastLmProbeError}）` : '';
  const message = error
    ?? (running
      ? (ready ? `ACE Music V1 Flash 已就绪。${lmNote}`
        : now.readiness === 'failed' ? 'ACE Music V1 Flash 的模型加载失败（readiness: failed）；看它的日志（~/.config/acemusic/service.log），修好后重启这个服务。'
          : `ACE Music V1 Flash 已启动，模型还没就绪（${now.readiness}）；生成时会等它。${lmNote}`)
      : configured ? 'ACE Music V1 Flash 没有运行；生成时会自动启动。'
        : '没有找到 ACE Music V1 Flash 的目录（里面有 acemusic-windows-amd64\\acemusic.exe 与 models）；在 设置 → 服务 → 本机服务 里指定它的位置。');
  return { folder, configured, running, ready, loading, progress: null, message, port: now.port, readiness: now.readiness, ...(error ? { error } : {}), license: LICENSE };
}

/** The folder and its program, or why not. @returns {{ folder: string, exe: string }} */
function mustFolder() {
  const folder = aceMusicFolder();
  if (!hasAceMusic(folder)) {
    throw new LocalError('ace-music-missing', '没有找到 ACE Music V1 Flash 的目录。', '在 设置 → 服务 → 本机服务 里填写 ACE Music 文件夹（里面有 acemusic-windows-amd64\\acemusic.exe 与 models）。');
  }
  return { folder, exe: aceMusicExe(folder) };
}

/**
 * 语言模型后端的旗标。`quantized: false` 是 Transformers 基线（BF16，一个 token 一个 token 走通用 cache），
 * `quantized: true` 是服务自带的 nanovllm（把手写的 Qwen3.5 主干解一步捕成一张图）。
 *
 * 2026-12-27 本机实测（RTX 2060 12 GB，30 秒钢琴曲，同一条提示词/种子）：
 *   transformers BF16   解码 28.6 tok/s   就绪 98.6 s   出歌 50.4 s
 *   nanovllm BF16       解码 59.8 tok/s   就绪 98.6 s   出歌 32.9 s
 *   nanovllm INT8       解码 68.9 tok/s   就绪 81.4 s   出歌 34.1 s
 *   nanovllm INT4       解码 83.3 tok/s   就绪 67.4 s   出歌 31.1 s
 *
 * 2026-12-16 那次「nanovllm 在中文 Windows 上崩在 GBK→UTF-8」是误判：真正的原因是运行时 venv 里没有
 * Triton，worker 一 import 就 exit 1，父进程只看到 GBK 解不开的字节。装上 triton-windows 3.5.1（与 torch 2.9
 * 同一条 3.5 线）之后 nanovllm 正常，所以 `--precision int8` / `--bits` 现在真的会被读到。
 * @param {{ device?: 'cuda' | 'cpu' | string, quantized?: boolean, bits?: number }} [options]
 * @returns {string[]}
 */
export function serviceBackendArgs({ device = 'cuda', quantized = false, bits = 8 } = {}) {
  const lm = quantized ? ['--lm-backend', 'nanovllm', '--bits', String(bits)] : ['--lm-backend', 'transformers'];
  const where = device === 'cpu' ? ['--lm-device', 'cpu', '--audio-device', 'cpu'] : ['--lm-device', 'cuda', '--audio-device', 'cuda'];
  return ['--backend', 'pytorch', ...lm, ...where];
}

/** 没问过 Triton 之前的旗标（Transformers 基线），单测里当基线用。 @type {string[]} */
export const SERVICE_BACKEND_ARGS = serviceBackendArgs();

/**
 * Triton 冒烟脚本：`import triton` 能过，不等于内核真编得出来。新机上 triton 3.5.1 在 JIT 编译 cuda_utils.c 时
 * 调自带 tcc 失败，import 那一句照样返回，等到真正出歌才崩。这里直接在 CUDA 上编一个最小加法核并跑一遍：
 * 成了打 `HHAITRITON{版本}`，编不过打 `HHAITRITONFAIL{原因}`。
 */
export const TRITON_SMOKE = [
  'import sys',
  'try:',
  '    import torch, triton, triton.language as tl',
  '    if not torch.cuda.is_available():',
  '        print("HHAITRITONFAILno-cuda"); sys.exit(0)',
  '    @triton.jit',
  '    def _hhai_add(x, y, z, N, BLOCK: tl.constexpr):',
  '        off = tl.program_id(0) * BLOCK + tl.arange(0, BLOCK)',
  '        m = off < N',
  '        z[off] = tl.where(m, x[off] + y[off], 0)',
  '    N = 64',
  '    x = torch.ones(N, device="cuda")',
  '    y = torch.ones(N, device="cuda")',
  '    z = torch.zeros(N, device="cuda")',
  '    _hhai_add[(1,)](x, y, z, N, BLOCK=64)',
  '    torch.cuda.synchronize()',
  '    assert int(z.sum().item()) == 2 * N',
  '    print("HHAITRITON" + triton.__version__)',
  'except Exception as e:',
  '    print("HHAITRITONFAIL" + str(e)[:300].replace("\\n", " "))',
].join('\n');

/**
 * 量化后端怎么定：Triton 冒烟通过才走 nanovllm，按 `--bits` 现packing（`lm` 目录的 BF16 权重在加载时打包，不另要权重）。
 * `HHAI_ACE_LM_BACKEND=transformers` 强制回基线，`HHAI_ACE_BITS=4|8|16` 换档。
 * @param {{ triton?: string | null, probeFail?: string | null, preferred?: string, bits?: number }} [said]
 * @returns {{ quantized: boolean, bits: number }}
 */
export function aceLmDecision({ triton = null, probeFail = null, preferred = '', bits = 8 } = {}) {
  const want = String(preferred || '').trim().toLowerCase();
  if (want === 'transformers') return { quantized: false, bits: 16 };
  if (!triton || probeFail) return { quantized: false, bits: 16 };
  const asked = Number(bits);
  const width = asked === 4 || asked === 16 ? asked : 8;
  return { quantized: want === 'nanovllm' || want === '' || want === 'auto', bits: width };
}

/** 最近一次 Triton 冒烟失败的原话（日志/面板用）；null＝Triton 可用或还没探过。 @type {string | null} */
let lastLmProbeError = null;

/** 读最近一次 Triton 冒烟失败的原话。 */
export function lastAceLmProbeError() {
  return lastLmProbeError;
}

/** 问过就不再问：Triton 不会在两次生成之间自己长出来。 @type {{ quantized: boolean, bits: number } | null} */
let lmChoice = null;

/** venv + torch 指纹（换解释器、换 torch 池或 torch 升级即失效），纯 fs 读取毫秒级完成。 */
function venvProbeStamp(/** @type {string} */ python) {
  if (!python) return '';
  const venv = dirname(dirname(python));
  let torchInfo = '';
  try {
    const pth = join(venv, 'Lib', 'site-packages', 'torch-cu128.pth');
    if (isFile(pth)) {
      const pool = readFileSync(pth, 'utf8').split(/\r?\n/).map((s) => s.trim()).find(Boolean) || '';
      const init = join(pool, 'torch', '__init__.py');
      if (isFile(init)) torchInfo = `${init}:${statSync(init).mtimeMs}`;
    }
  } catch { /* .pth 不可读时退回 venv 内 torch */ }
  if (!torchInfo) {
    try {
      const init = join(venv, 'Lib', 'site-packages', 'torch', '__init__.py');
      torchInfo = isFile(init) ? `${init}:${statSync(init).mtimeMs}` : '';
    } catch { torchInfo = ''; }
  }
  return `${python}|${torchInfo}`;
}

function probeCacheFile() {
  return join(studioHome(), 'ace-probe-cache.json');
}

/** 读落盘探测缓存（Studio 重启后不再重跑 10–21s 的 torch CUDA 探测）。纯 fs、可传 file 便于单测。 @returns {Record<string, any>} */
export function readAceProbeCache(/** @type {string} */ file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch { return {}; }
}

/** @param {string} file @param {Record<string, unknown>} data */
export function writeAceProbeCache(file, data) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), 'utf8');
    renameSync(tmp, file);
  } catch { /* 缓存写不进去不碍事，下次再探一遍 */ }
}

/** @param {string} field @param {Record<string, unknown> | null} entry */
function updateProbeCacheEntry(field, entry) {
  const file = probeCacheFile();
  const data = readAceProbeCache(file);
  if (!entry && !(field in data)) return;
  if (entry) data[field] = entry;
  else delete data[field];
  writeAceProbeCache(file, data);
}

/** 忘掉 Triton 的探测结果（装上 triton 之后、或单测用）。 */
export function resetAceLm() {
  lmChoice = null;
  lastLmProbeError = null;
  updateProbeCacheEntry('lm', null);
}

/**
 * 问一句 venv 里的 Triton 内核能不能真编出 CUDA 算子（约 1–3 秒），定下这次生成用哪个语言模型后端。
 * @param {string} folder @returns {Promise<{ quantized: boolean, bits: number }>}
 */
export async function aceLmBackend(folder) {
  if (lmChoice) return lmChoice;
  const python = aceVenvPython(folder);
  const forced = process.env.HHAI_ACE_LM_BACKEND || '';
  /* 位宽：环境变量（一行覆盖一台机器）优先，其次是设置页的「语言模型精度」（prefs.aceBits，默认 INT8） */
  const envBits = process.env.HHAI_ACE_BITS || '';
  const setBits = Number(readPrefs().aceBits) === 4 ? 4 : 8;
  const cacheKey = `${venvProbeStamp(python)}|${forced}|${envBits || setBits}`;
  const cached = readAceProbeCache(probeCacheFile()).lm;
  if (python && cached && cached.key === cacheKey
    && typeof cached.at === 'number' && Date.now() - cached.at < 30 * 24 * 3600 * 1000
    && cached.choice && typeof cached.choice.quantized === 'boolean') {
    const restored = /** @type {{ quantized: boolean, bits: number }} */ (cached.choice);
    lmChoice = restored;
    lastLmProbeError = typeof cached.reason === 'string' ? cached.reason : null;
    return restored;
  }
  /** @type {{ version: string | null, fail: string | null } | null} */
  let answer = null;
  if (python) {
    answer = await new Promise((done) => {
      let child;
      try {
        child = spawn(python, ['-c', TRITON_SMOKE], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch { return done(null); }
      let out = '';
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } done(null); }, 30_000);
      timer.unref?.();
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk) => { out = `${out}${chunk}`.slice(-2048); });
      child.once('error', () => { clearTimeout(timer); done(null); });
      child.once('close', () => {
        clearTimeout(timer);
        const lines = out.split(/\r?\n/);
        const failLine = lines.find((one) => one.startsWith('HHAITRITONFAIL'));
        const okLine = lines.find((one) => one.startsWith('HHAITRITON'));
        if (failLine) done({ version: null, fail: failLine.slice('HHAITRITONFAIL'.length).trim() || 'kernel compile failed' });
        else if (okLine) done({ version: okLine.slice('HHAITRITON'.length).trim() || 'yes', fail: null });
        else done(null);
      });
    });
  }
  const choice = aceLmDecision({ triton: answer?.version ?? null, probeFail: answer?.fail ?? null, preferred: forced, bits: envBits ? Number(envBits) : setBits });
  lmChoice = choice;
  lastLmProbeError = answer?.fail ?? null;
  /* 探针真的回答了（成功或冒烟失败都算回答）才落盘：python 还没拷好时不缓存，下次重问 */
  if (python && answer !== null) {
    updateProbeCacheEntry('lm', { key: cacheKey, choice, reason: answer?.fail ?? null, at: Date.now() });
  }
  const why = choice.quantized
    ? `nanovllm INT${choice.bits}（Triton ${answer?.version}）`
    : `transformers BF16（${answer?.fail ? `Triton 内核冒烟失败：${answer.fail}` : answer?.version ? 'Triton 可用，按档位回基线' : 'Triton 没装上'}${forced === 'transformers' ? '，HHAI_ACE_LM_BACKEND 指定回基线' : ''}）`;
  logLine(`语言模型后端：${why}`);
  return choice;
}

/**
 * The environment the service is started with: no auto-config (it would rewrite a runtime that may have been built by
 * hand), and — on a card up to 12 GB — the low-VRAM profile this build was tuned on.
 *
 * `ACEMUSIC_DECODER_HALF` is deliberately absent, although `service.md:100` recommends it for 12 GB: as soon as a C
 * compiler is visible in the environment (`CC`), the decoder worker takes the Triton path and dies before the first
 * window, and the only thing the parent reports is a GBK byte it cannot decode. Without `CC` it warms in 8–12 s.
 * The measured fix is to keep `CC` out of this service's environment; ComfyUI may still be given one of its own.
 */
export const SERVICE_ENV = {
  ACEMUSIC_AUTO_CONFIG: '0', ACEMUSIC_LOW_VRAM: '1',
  /* 预热只试唱 8 秒（厂商默认整窗 30.7 秒）。2026-12-27 实测：整窗预热就绪 71.6 s，
     8 秒预热 44.8 s，而首首/第二首仍是 34.5 / 34.0 s —— 预热省下的是「按整窗长度出 token」，
     网络真的跑热、显存分配定下来的那部分没变（再缩到 4 秒只到 45.5 s，已经到底）。
     这个变量要靠 engine.py 里的 hhai_warmup_seconds() 补丁才生效（patches/ace-warmup.mjs）；
     厂商运行时被换掉时补丁会丢，变量退化成无操作，不影响正确性。 */
  ACEMUSIC_WARMUP_SECONDS: process.env.ACEMUSIC_WARMUP_SECONDS ?? '8',
  /* 自举环境（uv → venv → torch）要联网：国内直连 pypi.org 与 astral.sh 常常不通，统一走清华镜像。
     与 MX 里那颗 uv.exe（ACE-Music-V1-Flash\tools\uv.exe）配合，别人的电脑第一次点生成就能自己把环境装起来。 */
  UV_DEFAULT_INDEX: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  UV_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  PIP_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  UV_PYTHON_INSTALL_MIRROR: 'https://registry.npmmirror.com/-/binary/python-build-standalone',
};

/**
 * 低显存档的分界（GiB）：上游 `profile/device.py:361` 自己也是「total ≤ 12 GiB 才装 LOW_VRAM」。我方过去把这张表
 * 无条件注入，48 GB 的卡（Quadro RTX 8000）也被钉在 12 GB 档：DiT 与解码器轮流上卡（`worker.py` take_turns）、
 * 文本编码器 tower 被 `.to('cpu')` park 在主机内存（`dit.py`），于是显存永远看着用不满。
 *
 * 这个数字现在只有一处定义（`src/hardware-profile.mjs`）：96 GB、128 GB 的卡同样走上游大卡档，不需要第三个档位。
 */
export const ACE_LOW_VRAM_MAX_GB = ACE_LOW_VRAM_MAX;

/**
 * 这台卡该用的 ACE 环境变量：≤12 GB（或问不到显存）走低显存档，>12 GB 不写 `ACEMUSIC_LOW_VRAM`，交上游自己的
 * 大卡档（DiT/解码器同时在卡、编码器常驻显存）。`ACEMUSIC_AUTO_CONFIG` 永远是 0：手搭的运行时不被改写。
 * @param {number | null} [vram] nvidia-smi 报的总显存 GiB；null/NaN＝问不到，按保守的低显存档
 * @returns {Record<string, string>}
 */
export function aceServiceEnv(vram = null) {
  const gb = typeof vram === 'number' && Number.isFinite(vram) ? vram : null;
  if (gb !== null && gb > ACE_LOW_VRAM_MAX_GB) {
    const { ACEMUSIC_LOW_VRAM: _low, ...big } = SERVICE_ENV;
    return { ...big };
  }
  return { ...SERVICE_ENV };
}

/** ACE 自己的 home（`%LOCALAPPDATA%\acemusic`）：运行时、uv 与锁文件都在这里，不属于模型库。 @returns {string} */
function aceHome() {
  const at = typeof process.env.LOCALAPPDATA === 'string' && process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA : join(homedir(), 'AppData', 'Local');
  return join(at, 'acemusic');
}

/** 这台电脑上的 Python 环境好了没有：`runtime\<hash>\venv\Scripts\python.exe` 在，就是装好了。 @returns {boolean} */
export function aceRuntimeReady() {
  const root = join(aceHome(), 'runtime');
  let children = [];
  try { children = readdirSync(root, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => join(root, one.name)); } catch { return false; }
  return children.some((one) => isFile(join(one, 'venv', 'Scripts', 'python.exe')) || isFile(join(one, 'venv', 'bin', 'python')));
}

/**
 * 自举要用的 uv：本机没有时，把模型库里的那颗拷进 `%LOCALAPPDATA%\acemusic\runtime\tools`。
 * 没有它，`acemusic` 会先去 astral.sh 下载（国内多半被墙，服务永远起不来）。
 * @param {string} folder @returns {string} 放好的 uv.exe，或空串（没有可拷的）
 */
function seedUv(folder) {
  const tools = join(aceHome(), 'runtime', 'tools');
  const have = join(tools, 'uv.exe');
  if (isFile(have)) return have;
  for (const at of [join(folder, 'tools', 'uv.exe'), join(folder, 'uv.exe')]) {
    if (!isFile(at)) continue;
    try {
      mkdirSync(tools, { recursive: true });
      copyFileSync(at, have);
      logLine(`seeded uv from ${at}`);
      return have;
    } catch { /* 库是只读的也没关系：那就让它自己去装 */ }
  }
  return '';
}

/**
 * 模型库里那份「可搬运行时」：`<ACE 文件夹>\runtime\<hash>\`（venv + acemusic 源码 + project + ready）。
 *
 * 它把 ACE 的 Python 环境从「每台电脑联网装一遍」变成「从总仓拷一遍」：venv 由 `Z:\MX\runtime\comfyui\python_embeded`
 * 那个 Python 建（3.12.10），依赖照旧装在 venv 里，torch 借用同一套 ComfyUI 的 cu130（见 patchRuntimePaths 的
 * `comfy-torch.pth`），所以不占第二份 torch。目录名就是 `acemusic` 自己算出来的哈希（`ready` 里也是它）。
 * @param {string} folder @returns {{ from: string, hash: string } | null}
 */
export function portableAceRuntime(folder) {
  if (!folder) return null;
  const root = join(folder, 'runtime');
  /** @type {string[]} */
  let names = [];
  try { names = readdirSync(root, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name); } catch { return null; }
  for (const name of names) {
    const at = join(root, name);
    if (isFile(join(at, 'venv', 'Scripts', 'python.exe')) && isDir(join(at, 'src'))) return { from: at, hash: name };
  }
  return null;
}

/**
 * 总仓里那份独立的 CPython（`<MX>\runtime\pybase\cpython-3.12*`），有就返回路径，没有返回空串。
 *
 * 为什么要它：`venv\pyvenv.cfg` 的 `home` 决定这个 venv 的 stdlib 与依赖从哪儿来。指向 ComfyUI 的
 * `python_embeded` 时那是「嵌入版」——它的标准库在 `python312.zip`、扩展模块靠 registry 找回系统 Python，
 * 换一台没装 Python 的电脑，`import ssl`、`import torch` 里 `torch.fx` 要的 `sympy` 全都没了。
 * 这份是 python-build-standalone（uv 装的），自带完整 `Lib` 与 DLL，拷到哪台电脑都能自己站起来。
 * @param {string} folder @returns {string}
 */
export function acePythonBase(folder) {
  if (!folder) return '';
  const at = join(dirname(folder), 'runtime', 'pybase');
  try {
    const hits = readdirSync(at, { withFileTypes: true })
      .filter((one) => one.isDirectory() && /^cpython-3\.12/.test(one.name))
      .map((one) => join(at, one.name))
      .filter((one) => isFile(join(one, 'python.exe')) && isFile(join(one, 'Lib', 'os.py')));
    return hits[0] ?? '';
  } catch { return ''; }
}

/**
 * 拷过来的运行时里写死的几条绝对路径，每次准备都按这台电脑改一遍——盘符每个人不一样（`Z:` 在这台、`W:` 在别人那）：
 *
 *   `venv\pyvenv.cfg` 的 `home`            → `<MX>\runtime\pybase\cpython-3.12*`（独立 CPython；老仓库里没有才退回 ComfyUI 的嵌入版）
 *   `Lib\site-packages\acemusic-src.pth`  → 本地那份 `src`（拷在 `%LOCALAPPDATA%` 里，跟盘符无关）
 *   `Lib\site-packages\torch-cu128.pth`   → `<MX>\runtime\torch-cu128`（ACE 自己那份 torch）
 *
 * 为什么不再借 ComfyUI 的 torch（2026-12-24 定案）：ComfyUI 那份是 `2.9.1+cu130`，CUDA 13 要求 NVIDIA 驱动 ≥ 580
 * （NVIDIA CUDA 13.0 Release Notes，Table 2：13.x 需 ≥ 580，12.x 只需 ≥ 525）。RTX 3060 + 驱动 576.52 的机器上它
 * 用不了显卡，而 Studio 又把设备写死成 cuda，于是模型一加载就失败。总仓里现在放一份 `torch 2.7.1+cu128`，
 * 驱动 525 以上都能跑；那份不在（老仓库）时才退回借 ComfyUI 的。
 * @param {string} venv @param {string} src @param {string} folder ACE 文件夹（`<MX>\ACE-Music-V1-Flash`）
 */
function patchRuntimePaths(venv, src, folder) {
  /* MX 里的 ComfyUI 运行时是默认位置；有人把 ComfyUI 放在别处（prefs.mossFolder）时按他那份来，torch 从这儿借 */
  const mx = dirname(folder);
  const own = aceTorchPool(folder);
  const base = acePythonBase(folder);
  /** @type {string[]} */
  const candidates = [join(mx, 'runtime', 'comfyui', 'python_embeded')];
  const moss = readPrefs().mossFolder;
  if (typeof moss === 'string' && moss) candidates.push(moss);
  const embedded = candidates.find((one) => isFile(join(one, 'python.exe'))) ?? candidates[0];
  /* 有独立底座就用它：venv 从此自给自足，哪台电脑都不必先装 Python。没有（老仓库）才回到嵌入版 + 借 ComfyUI 的依赖 */
  const home = base || embedded;
  const cfg = join(venv, 'pyvenv.cfg');
  try {
    const kept = readFileSync(cfg, 'utf8').split(/\r?\n/)
      .filter((line) => line.trim() && !/^home\s*=/.test(line) && !/^include-system-site-packages\s*=/.test(line));
    /* 独立底座的 site-packages 是空的，别把系统环境混进来（混进来会让「这台能不能跑」说不清） */
    const include = base ? 'false' : 'true';
    writeFileSync(cfg, [`home = ${home}`, ...kept, `include-system-site-packages = ${include}`].join('\r\n') + '\r\n');
  } catch { /* 没有 pyvenv.cfg 也不致命：script 目录里自带解释器 */ }
  const sp = join(venv, 'Lib', 'site-packages');
  try {
    writeFileSync(join(sp, 'acemusic-src.pth'), `${src}\r\n`);
    if (own) {
      writeFileSync(join(sp, 'torch-cu128.pth'), `${own}\r\n`);
      /* 借 ComfyUI 的那份必须摘掉：两个 torch 同时在 sys.path 上，先命中的是哪一个说不清 */
      try { rmSync(join(sp, 'comfy-torch.pth'), { force: true }); } catch { /* 没有就算了 */ }
    } else {
      writeFileSync(join(sp, 'comfy-torch.pth'), `${join(embedded, 'Lib', 'site-packages')}\r\n`);
    }
  } catch { /* 写不进去就让 import 去报，别掩盖 */ }
  logLine(`runtime paths pointed at ${home}; torch from ${own || join(embedded, 'Lib', 'site-packages')}`);
}

/**
 * 总仓里 ACE 自己那份 torch 池（`<MX>\runtime\torch-cu128`），有就返回路径，没有返回空串。
 * @param {string} folder @returns {string}
 */
export function aceTorchPool(folder) {
  if (!folder) return '';
  const at = join(dirname(folder), 'runtime', 'torch-cu128');
  return isFile(join(at, 'torch', '__init__.py')) ? at : '';
}

/**
 * 已经拷好过、但 MX 换了盘符：把三条路径按现在的位置重写一遍（只动自己拷的那份，手工搭的运行时一律不碰）。
 * @param {string} folder
 */
function refreshRuntimePaths(folder) {
  const portable = portableAceRuntime(folder);
  if (!portable) return;
  const local = join(aceHome(), 'runtime', portable.hash);
  if (!isDir(join(local, 'src')) || !isFile(join(local, 'venv', 'Scripts', 'python.exe'))) return;
  patchRuntimePaths(join(local, 'venv'), join(local, 'src'), folder);
}

/** 这台电脑上 ACE 的 venv 解释器（`%LOCALAPPDATA%\acemusic\runtime\<hash>\venv\Scripts\python.exe`），没有返回空串。 */
export function aceVenvPython(/** @type {string} */ folder) {
  /** @type {string[]} */
  const names = [];
  const portable = portableAceRuntime(folder);
  if (portable) names.push(portable.hash);
  try {
    for (const one of readdirSync(join(aceHome(), 'runtime'), { withFileTypes: true })) {
      if (one.isDirectory() && !names.includes(one.name)) names.push(one.name);
    }
  } catch { /* 还没有 runtime 目录 */ }
  for (const name of names) {
    const at = join(aceHome(), 'runtime', name, 'venv', 'Scripts', 'python.exe');
    if (isFile(at)) return at;
  }
  return '';
}

/**
 * 在 venv 里问一句：torch 什么版本、看不看得见显卡。打印一行 `HHAIPROBE{…}`。
 * 每条语句各自成行地写、只用 `;` 拼语句——字典必须留在同一条语句里，跨行拼 `;` 会在花括号中间塞分号（语法错）。
 */
export const DEVICE_PROBE = [
  'import json,torch',
  'ok=torch.cuda.is_available()',
  'p={"torch":torch.__version__,"cu":torch.version.cuda or "","ok":ok,"name":(torch.cuda.get_device_name(0) if ok else ""),"cc":(list(torch.cuda.get_device_capability(0)) if ok else [])}',
  'print("HHAIPROBE"+json.dumps(p))',
].join(';');

/**
 * 探测结果的判词（不碰进程，纯函数）：能不能上显卡、上不了是为什么。
 *
 * CUDA 的驱动下限是 NVIDIA 自己的表（CUDA 13.0 Release Notes，Table 2）：13.x 需 ≥ 580，12.x 需 ≥ 525，11.x ≥ 450。
 * 所以驱动旧了不是「CPU 行不行」的问题，而是「这份 torch 用不了显卡」——话要照实说。
 *
 * `driver` 是本机驱动（gpu-driver.mjs 读的 `nvidia-smi`，见 `nvidiaDriver()`）：有它就把「这台装的是几」说成数字，
 * 并且当它低于 580 时顺带提醒——ACE 自己那份 cu128 到 525 就够，但随包 ComfyUI 的 cu130 内核要 580，
 * 只升到 525 的人会在这里修好、去画布继续坏。
 * @param {{ torch: string, cu: string, ok: boolean, name?: string, cc?: number[] } | null} probe
 * @param {{ driver: string, cuda: string } | null} [driver]
 * @returns {{ state: 'cuda' | 'no-gpu' | 'unavailable', code: string, message: string, fix: string }}
 */
export function aceDeviceDecision(probe, driver = null) {
  if (!probe || !probe.torch) {
    return {
      state: 'unavailable', code: 'ace-torch-missing',
      message: '这台电脑上 ACE Music 的 PyTorch 没有加载起来（venv 里 import torch 失败）。',
      fix: '把公共盘 MX 映射好（里面有 runtime\\torch-cu128 与 runtime\\comfyui），再点一次生成；第一次会自己把运行时拷到本机。',
    };
  }
  if (!probe.ok) {
    const cu = String(probe.cu || '');
    const need = /^13\./.test(cu) ? '580' : /^12\./.test(cu) ? '525' : '450';
    const driverSaid = driver?.driver
      ? `这台电脑的 NVIDIA 驱动是 ${driver.driver}${driver.cuda ? `（CUDA ${driver.cuda}）` : ''}。`
      : '';
    return {
      state: 'no-gpu', code: 'ace-gpu-missing',
      message: `ACE 的 PyTorch ${probe.torch}（CUDA ${cu || '未知'}）在这台电脑上看不到可用的显卡。${driverSaid}`.trim(),
      fix: [
        `多半是 NVIDIA 驱动太旧：CUDA ${cu || '这个版本'} 要求驱动 ${need} 以上，把显卡驱动更新到 ${need} 以上再试；如果这台电脑没有 NVIDIA 显卡，ACE Music 只能走 CPU，一首歌要几小时，不建议用。`,
        driverShortfallNote(driver, { need: MIN_DRIVER_MAJOR }),
      ].filter(Boolean).join(' '),
    };
  }
  const cc = Array.isArray(probe.cc) ? probe.cc : [];
  if (cc.length === 2 && cc[0] < 7) {
    return {
      state: 'no-gpu', code: 'ace-gpu-old',
      message: `这台电脑的显卡太老（算力 ${cc.join('.')}），ACE 的 PyTorch 不支持。`,
      fix: '换一台带 RTX 20 系及以上（算力 7.5+）NVIDIA 显卡的电脑再来生成音乐。',
    };
  }
  return { state: 'cuda', code: 'ace-gpu-ok', message: `显卡可用：${probe.name || 'CUDA'}（torch ${probe.torch}，CUDA ${probe.cu || '?'}）`, fix: '' };
}

/** 探测结果记住一次就够了：这不像显存，机器不变它就不变。
 *  @type {{ state: 'cuda' | 'no-gpu' | 'unavailable', code: string, message: string, fix: string } | null} */
let deviceCache = null;
/** 忘掉探测结果（换驱动、换机器、单测用）。 */
export function resetAceDevice() {
  deviceCache = null;
  updateProbeCacheEntry('device', null);
}

/**
 * 问一次 venv 里的 torch（约 20–90 秒：它可能要跨共享盘读 DLL），按 aceDeviceDecision 判词。
 * 命中的「可用显卡」结论会落盘到 `<studioHome>/ace-probe-cache.json`（按 venv/torch 指纹校验，30 天有效），
 * Studio 重启后省掉约 10–21 s 的 CUDA 上下文探测；只缓存可用结论，驱动/显卡问题每次都重查。
 * @param {string} folder @param {{ force?: boolean }} [options]
 * @returns {Promise<{ state: 'cuda' | 'no-gpu' | 'unavailable', code: string, message: string, fix: string }>}
 */
export async function aceDevice(folder, { force = false } = {}) {
  if (deviceCache && !force) return deviceCache;
  const python = aceVenvPython(folder);
  const cacheKey = venvProbeStamp(python);
  if (!force && python) {
    const cached = readAceProbeCache(probeCacheFile()).device;
    if (cached && cached.key === cacheKey && cached.verdict?.state === 'cuda'
      && typeof cached.at === 'number' && Date.now() - cached.at < 30 * 24 * 3600 * 1000) {
      deviceCache = cached.verdict;
      logLine(`device: cuda — 命中落盘探测缓存（跳过 torch 冷启探测）`);
      return cached.verdict;
    }
  }
  const said = await new Promise((done) => {
    const python = aceVenvPython(folder);
    if (!python) return done(null);
    let child;
    try {
      child = spawn(python, ['-c', DEVICE_PROBE], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch { return done(null); }
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, DEVICE_PROBE_TIMEOUT_MS);
    timer.unref?.();
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => { out = `${out}${chunk}`.slice(-8192); });
    child.stderr?.on('data', (chunk) => { err = `${err}${chunk}`.slice(-2048); });
    child.once('error', () => { clearTimeout(timer); done(null); });
    child.once('close', () => {
      clearTimeout(timer);
      const line = out.split(/\r?\n/).find((one) => one.startsWith('HHAIPROBE'));
      if (!line) {
        logLine(`device probe said nothing${err ? `: ${err.trim().slice(-300)}` : ''}`);
        return done(null);
      }
      try { done(JSON.parse(line.slice('HHAIPROBE'.length))); } catch { done(null); }
    });
  });
  const verdict = aceDeviceDecision(said, said && !said.ok ? nvidiaDriver() : null);
  /* 「问不到」不算答案：环境还没就位（第一次用、正在拷运行时）时下一次还要再问 */
  if (said) deviceCache = verdict;
  if (said && verdict.state === 'cuda' && python) {
    updateProbeCacheEntry('device', { key: cacheKey, verdict, at: Date.now() });
  }
  logLine(`device: ${verdict.state} — ${verdict.message}`);
  return verdict;
}

/** ACE 线性注意力内核加速包（MIT，2026-12-27 实测 GDN 单层 L=269：torch ref 74.2ms → fla 3.4ms，cosine sim 0.99999）。 */
const ACE_FLA_PACKAGES = ['flash-linear-attention==0.6.2', 'fla-core==0.6.2'];
/** @type {Map<string, Promise<boolean>>} */
const flaInstalls = new Map();

/**
 * 确保 ACE venv 里装了 `fla`（`fla-core` 提供 `fla/ops`，缺了会退回 74ms/层的 PyTorch GDN 参考实现）。
 * 安装严格 `--no-deps`（只动这两个 MIT 包，绝不顺带升降 torch / triton），失败只记日志不阻断服务启动（回退 torch 参考实现）。
 * 注意 fla 走 Triton JIT，首次换 Triton 缓存的机器第一次 prefill 会编译内核（本机缓存已在 `~/.triton/cache`）。
 * @param {string} folder
 */
export function ensureAceFla(folder) {
  const python = aceVenvPython(folder);
  if (!python) return Promise.resolve(false);
  const sp = join(dirname(dirname(python)), 'Lib', 'site-packages');
  if (isDir(join(sp, 'fla', 'ops'))) return Promise.resolve(true);
  const running = flaInstalls.get(python);
  if (running) return running;
  const task = /** @type {Promise<boolean>} */ (new Promise((done) => {
    const uv = seedUv(folder) || (isFile(join(folder, 'tools', 'uv.exe')) ? join(folder, 'tools', 'uv.exe') : '');
    if (!uv) { logLine('fla: 没有 uv 可用，跳过内核加速包（回退 torch GDN）'); done(false); return; }
    const args = ['pip', 'install', '--python', python, '--no-deps', ...ACE_FLA_PACKAGES, '--index-url', SERVICE_ENV.UV_INDEX_URL];
    let child;
    try {
      child = spawn(uv, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, UV_INDEX_URL: SERVICE_ENV.UV_INDEX_URL } });
    } catch (e) { logLine(`fla: uv 启动失败（${e instanceof Error ? e.message : String(e)}），回退 torch GDN`); done(false); return; }
    let tail = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    const onData = (/** @type {string} */ c) => { tail = `${tail}${c}`.slice(-2000); };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 180_000);
    timer.unref?.();
    child.once('error', () => { clearTimeout(timer); logLine('fla: uv 进程错误，回退 torch GDN'); done(false); });
    child.once('close', (code) => {
      clearTimeout(timer);
      const ok = code === 0 && isDir(join(sp, 'fla', 'ops'));
      logLine(ok ? `fla: 已安装 ${ACE_FLA_PACKAGES.join(' + ')}（线性注意力 Triton 内核加速开启）` : `fla: 安装未完成（exit ${code}），回退 torch GDN：${tail.slice(-200).trim()}`);
      done(ok);
    });
  })).finally(() => { flaInstalls.delete(python); });
  flaInstalls.set(python, task);
  return task;
}

/** 起服务前把已验证的 engine.py 短预热 v2 补丁补到模型库与本机运行时（幂等，自愈被覆盖的副本）。 */
export function applyAceRuntimePatches(/** @type {string} */ folder) {
  try {
    const r = patchAceWarmupRuntimes({ folder, aceHomeDir: aceHome() });
    if (r.patched.length || r.errors.length) {
      logLine(`ace warmup patch: ${r.patched.length}/${r.seen} updated${r.errors.length ? `; errors: ${r.errors.join(' | ').slice(0, 300)}` : ''}`);
    }
    return r;
  } catch (e) {
    logLine(`ace warmup patch skipped: ${e instanceof Error ? e.message : String(e)}`);
    return { seen: 0, patched: [], errors: [String(e)] };
  }
}

/**
 * 这台电脑上第一次用它。顺序：
 *   1. 模型库里带了可搬运行时 → 整份拷进 `%LOCALAPPDATA%\acemusic\runtime\<hash>`，改路径，写 ready（不联网）
 *   2. 没带 → `acemusic setup -q` 把 uv / Python / torch 装进 `%LOCALAPPDATA%\acemusic`（约 2–4 GB，走镜像）
 * 已经有环境就直接返回；装不上不在这里抛，交给 `service start` 与就绪等待去说。
 * @param {string} folder @param {string} exe @returns {Promise<boolean>}
 */
export async function prepareAceRuntime(folder, exe) {
  if (aceRuntimeReady()) {
    refreshRuntimePaths(folder);
    return true;
  }
  const portable = portableAceRuntime(folder);
  if (portable) {
    const local = join(aceHome(), 'runtime', portable.hash);
    logLine(`copying the portable runtime from ${portable.from}`);
    try {
      mkdirSync(join(aceHome(), 'runtime'), { recursive: true });
      await cp(portable.from, local, { recursive: true, force: true });
      writeFileSync(join(local, 'ready'), portable.hash);
      patchRuntimePaths(join(local, 'venv'), join(local, 'src'), folder);
      if (aceRuntimeReady()) {
        logLine('portable runtime is in place (nothing downloaded)');
        return true;
      }
      logLine('portable runtime copied but venv python is missing; falling back to setup');
    } catch (e) {
      logLine(`portable runtime copy failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  seedUv(folder);
  const out = outDir();
  mkdirSync(out, { recursive: true });
  mkdirSync(join(studioHome(), 'logs'), { recursive: true });
  const log = join(studioHome(), 'logs', 'ace-music-setup.log');
  logLine('preparing the Python environment (acemusic setup)');
  return await new Promise((done) => {
    let fd = -1;
    try { fd = openSync(log, 'a'); } catch { fd = -1; }
    let child;
    try {
      child = spawn(exe, ['setup', '-q'], {
        cwd: folder, env: { ...inferenceEnv(), ...SERVICE_ENV }, windowsHide: true,
        stdio: fd >= 0 ? ['ignore', fd, fd] : 'ignore',
      });
    } catch (e) {
      if (fd >= 0) { try { closeSync(fd); } catch { /* closed */ } }
      logLine(`setup did not start: ${e instanceof Error ? e.message : String(e)}`);
      return done(false);
    }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, SETUP_BUDGET_MS);
    timer.unref?.();
    child.once('error', (e) => { clearTimeout(timer); logLine(`setup failed: ${e.message}`); done(false); });
    child.once('exit', (code) => {
      clearTimeout(timer);
      logLine(`setup exited with ${code ?? 'unknown'}`);
      done(code === 0 || aceRuntimeReady());
    });
  });
}

/**
 * The command that starts the service, as the CLI's own words (docs/API.md, `acemusic service start --help`), with the
 * backend `serviceBackendArgs` chose: `--lm-backend nanovllm --bits 8` when the runtime has Triton, otherwise the
 * Transformers baseline. Both halves on the GPU.
 *
 * `--staged` is never passed: on this machine it unloads the LM to reload a worker and that worker dies at once (exit
 * code 5), so the song simply fails. The default streaming path is the one that works.
 * @param {string} folder @param {string} outDir @param {string} [models] 权重目录，默认按 aceModelsFolder 定
 * @returns {string[]}
 */
/**
 * @param {string} folder @param {string} outDir @param {string} [models] @param {string | null} [device]
 * @param {{ quantized?: boolean, bits?: number } | null} [lm]
 */
export function serviceStartArgs(folder, outDir, models = aceModelsFolder(folder), device = null, lm = null) {
  const want = device ?? (process.env.HHAI_ACE_LM_DEVICE === 'cpu' ? 'cpu' : 'cuda');
  const backend = serviceBackendArgs({ device: want, quantized: Boolean(lm?.quantized), bits: lm?.bits ?? 8 });
  return ['service', 'start', '--models', models || join(folder, 'models'), '--out', outDir, ...backend, '--json'];
}

/**
 * The one-song fallback command (`acemusic run …`), for a machine whose service cannot be started here but whose
 * environment the person ran by hand: the same request, one process, `--json` on stdout (docs/CLI.md).
 * @param {string} caption @param {{ lyrics?: string, duration?: number, seed?: number }} body @param {string} outPath
 * @returns {string[]}
 */
export function runArgs(caption, body, outPath) {
  const args = ['run', caption, '-o', outPath, '--json', '--quiet'];
  if (typeof body.duration === 'number' && Number.isFinite(body.duration)) args.push('--duration', String(body.duration));
  if (typeof body.seed === 'number' && Number.isInteger(body.seed)) args.push('--seed', String(body.seed));
  if (typeof body.lyrics === 'string' && body.lyrics) args.push('--lyrics', body.lyrics);
  return args;
}

/** Where the service writes what it makes: Studio's own home, so no project folder is touched by it. */
function outDir() {
  return join(studioHome(), 'acemusic');
}

/**
 * Where the id of a song we made is kept. `generate()` already returns the id, but a provider that only keeps
 * the path loses it — and retake / cover (the next step) need the session id to build on this song.
 * @param {string} id
 */
export function songRecordPath(id) {
  return join(outDir(), 'songs', `${String(id).replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
}

/**
 * 把「权重在哪」写进 ACE 自己的设置（`%USERPROFILE%\.config\acemusic\settings.json`）。
 *
 * 为什么非写不可：`--models` 只在**第一次**把服务带起来时有话语权，ACE 之后每次 `service start` 都以这份设置里的
 * `models` 为准。本机实测（2026-12-24）：设置里还留着一代机器上的 `F:\HAIM\ACE-Music-V1-Flash\models`，F 盘早就
 * 没有这个目录，于是服务照常起来、模型加载失败（`readiness: failed`），音乐与音效一起报「模型没有加载起来」。
 * 权重统一进总仓 MX 以后，这条路径每次启动都要跟着我们解析出来的那一份走，换盘符也不会再留下死路径。
 * @param {string} models @param {string} out
 */
export function syncSettings(models, out) {
  const folder = String(models).replace(/[\\/]+$/, '');
  /* 只有真权重目录才写：测试里的假目录（没有 lm / dit 两层）不去动人的设置文件 */
  if (!existsSync(join(folder, 'lm')) && !existsSync(join(folder, 'dit'))) return;
  const at = join(homedir(), '.config', 'acemusic', 'settings.json');
  /** @type {Record<string, unknown>} */
  let settings = {};
  try { settings = JSON.parse(readFileSync(at, 'utf8')); } catch { settings = {}; }
  if (settings.models === folder && settings.audio === out) return;
  settings.models = folder;
  settings.audio = out;
  try {
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    logLine(`settings.json models -> ${folder}`);
  } catch (e) {
    logLine(`settings.json 没写成：${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Spawn `acemusic service start` in a process of its own; its words go to Studio's log, and it is waited on by
 * `/api/info` (the command itself returns once the service is ready, and the service keeps running afterwards).
 * @param {string} folder @param {string} exe @param {'cuda' | 'cpu'} [device]
 * @param {{ quantized?: boolean, bits?: number } | null} [lm] 语言模型后端（`aceLmBackend` 问来的）
 * @param {number | null} [vram] 这张卡的总显存 GiB（`vramGb()`）；≤12 GB 走低显存档，>12 GB 交上游大卡档
 */
function spawnSidecar(folder, exe, device = 'cuda', lm = null, vram = null) {
  /* 任何起 sidecar 的路径都先确认短预热补丁在（幂等纯文件检查，已打补丁时只读不写） */
  applyAceRuntimePatches(folder);
  if (own.child) return;
  own.error = null;
  const out = outDir();
  mkdirSync(out, { recursive: true });
  mkdirSync(join(studioHome(), 'logs'), { recursive: true });
  syncSettings(aceModelsFolder(folder) || join(folder, 'models'), out);
  let fd = -1;
  try { fd = openSync(join(studioHome(), 'logs', 'ace-music-service.log'), 'a'); } catch { fd = -1; }
  let child;
  const env = aceServiceEnv(vram);
  try {
    child = spawn(exe, serviceStartArgs(folder, out, undefined, device, lm), {
      cwd: folder,
      /* a runtime built by hand is not rewritten; the VRAM profile follows the card (aceServiceEnv) */
      env: { ...inferenceEnv(), ...env },
      windowsHide: true,
      detached: true,
      stdio: fd >= 0 ? ['ignore', fd, fd] : 'ignore',
    });
  } catch (e) {
    own.pid = null;
    own.child = null;
    own.error = `ACE Music V1 Flash 没有启动（${e instanceof Error ? e.message : String(e)}）；看它的日志（~/.hhai-studio/logs/ace-music-service.log）。`;
    logLine(`spawn failed: ${own.error}`);
    if (holdsLease('ace')) void releaseAceOwnLease();
    return;
  } finally {
    if (fd >= 0) { try { closeSync(fd); } catch { /* already closed */ } }
  }
  own.pid = child.pid ?? null;
  own.child = child;
  void assignToEngineJob(child);
  own.started = true;
  logLine(`started ${exe} service start --models ${join(folder, 'models')} (pid ${child.pid ?? '?'})`);
  logLine(`ACE VRAM profile: ${env.ACEMUSIC_LOW_VRAM === '1' ? `low (card ${vram ?? '?'} GB)` : `full (card ${vram ?? '?'} GB, LOW_VRAM off)`}`);
  child.once('error', (e) => {
    if (own.child !== child) return;
    own.started = false;
    own.pid = null;
    own.child = null;
    own.error = `ACE Music V1 Flash 没有启动（${e.message}）；看它的日志（~/.hhai-studio/logs/ace-music-service.log）。`;
    logLine(`spawn failed: ${e.message}`);
    if (holdsLease('ace')) void releaseAceOwnLease();
  });
  child.once('exit', (code) => {
    if (own.child !== child) return;
    if (code !== 0) own.started = false;
    own.pid = null;
    own.child = null;
    /* 非零退出＝进程崩了：把残留租约还回去，别让下一台引擎被误判 busy */
    if (code !== 0 && holdsLease('ace')) void releaseAceOwnLease();
    /* `service start` itself exits once the service is ready: that is normal, and `/api/info` is what is watched */
    logLine(`service start exited with ${code ?? 'unknown'}`);
  });
  /* not kept alive by this handle: the service outlives an idle event loop, and Studio ends it in dispose */
  child.unref();
}

/**
 * Wait until `readiness == ready`, asking a cold service to wake once.
 * @param {number} waitMs @param {AbortSignal} [signal] @returns {Promise<boolean>}
 */
async function waitReady(waitMs, signal) {
  const until = Date.now() + waitMs;
  let woke = false;
  while (Date.now() < until) {
    if (signal?.aborted) throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
    if (own.error) throw new LocalError('engine-missing', own.error, '检查 ACE Music 的目录、Python 运行环境与显卡驱动，或重启它后再试。');
    const now = await aceMusicHealth();
    if (now.ready) return true;
    /* a failed load is not a slow one: it is said at once instead of being waited out */
    if (now.up && now.readiness === 'failed') throw await failedError(now.port);
    if (now.up && now.readiness === 'cold' && !woke) {
      woke = true;
      await wakeOnce(now.port, signal);
    }
    await waitWakePoll(until,signal);
  }
  return false;
}

/** 共享启动 Promise：并发请求复用同一次装环境 + spawn + 等待就绪，避免两个并发 prepareAceRuntime / spawn 互相踩踏。 */
/** @type {Promise<void> | null} */
let startingAce = null;

/** @param {number} waitMs */
function startAceShared(waitMs) {
  if (startingAce) return startingAce;
  const prefetch = new AbortController();
  startingAce = (async () => {
    try {
      await claimEngine('ace');
      /* ACE 的语言模型 + DiT + 解码器加起来 5 GB 上下：先要卡，把 ComfyUI 那边的权重卸掉，别让两边挤一张 12 GB 的卡 */
      const now = await aceMusicHealth();
      if (!now.ready) {
        /* the service picks the next port itself when its default is taken; a busy default is not a refusal */
        if (!now.up) {
          const { folder, exe } = mustFolder();
          if (await portOpen(DEFAULT_PORT) && !(await portOpen(FALLBACK_PORT))) {
            /* 23765 is someone else's: the service will take 23784, which is fine */
            logLine('default port busy; the service will fall back');
          }
          if (!own.child && process.env.HHAI_ACE_READ_AHEAD === '1') {
            void readAheadAce(aceModelsFolder(folder), { signal: prefetch.signal })
              .then((r) => logLine('read ahead ' + JSON.stringify(r)))
              .catch(() => logLine('read ahead unavailable'));
          }
          /* 换一台电脑第一次用：先把这台电脑的 Python 环境装起来（uv 从模型库拷，源走清华镜像），再起服务 */
          if (!(await prepareAceRuntime(folder, exe))) {
            throw new LocalError('runtime-missing', '这台电脑上 ACE Music 的 Python 环境没装成（第一次用它要联网装一次，约 2–4 GB）。',
              '装的时候的日志在 ~/.hhai-studio/logs/ace-music-setup.log；确认这台电脑能访问 https://pypi.tuna.tsinghua.edu.cn（清华镜像），再点一次生成重试。');
          }
          /* 环境就位后：先把 v2 短预热补丁补上；再问一句 torch 看不看得见显卡，看不见就说清是驱动旧还是没卡 */
          applyAceRuntimePatches(folder);
          const [device] = await Promise.all([aceDevice(folder)]);
          if (device.state !== 'cuda' && String(process.env.HHAI_ACE_DEVICE || '').toLowerCase() !== 'cpu') {
            /* 记在状态里：音乐面板只轮询 /api/ace-music/status，服务没起来时它只会说「没有运行」，
               那句「为什么没起来」不落到 own.error 上，人点「准备模型」就看不到任何反应 */
            own.error = device.fix ? `${device.message}${device.fix}` : device.message;
            throw new LocalError(device.code, device.message, device.fix);
          }
          /* 再问一句 Triton 内核能不能真编出来：能就走 nanovllm 量化解码（本机实测解码 28.6 → 68.9 tok/s），不能就回 BF16 */
          const lm = device.state === 'cuda' ? await aceLmBackend(folder) : { quantized: false, bits: 16 };
          /* fla 线性注意力内核同样走 Triton JIT：只有纳米 vLLM 量化路径才装；回基线 transformers 时不装，
             免得在 Triton 内核编不过的机器上再白装一个同样会 JIT 失败的包 */
          if (lm.quantized) await ensureAceFla(folder);
          /* 这张卡多大，决定 LOW_VRAM 写不写：48 GB 的卡不该跑 12 GB 的低显存档（见 aceServiceEnv） */
          const vram = device.state === 'cuda' ? await vramGb() : null;
          if (!own.child && !(await aceMusicHealth()).up) {
            spawnSidecar(folder, exe, device.state === 'cuda' ? 'cuda' : 'cpu', lm, vram);
          }
        }
        if (!(await waitReady(waitMs, prefetch.signal))) {
          const said = readlogTail();
          throw new LocalError('timeout', `ACE Music V1 Flash 在 ${Math.round(waitMs / 1000)} 秒内没有就绪。${said ? ` ${said}` : ''}`,
            '这台电脑上第一次用它时，装 Python 环境（acemusic setup，走清华镜像）与加载 5 GB 权重都算在内；装到一半失败的话看 ~/.hhai-studio/logs/ace-music-setup.log 与 ace-music-service.log，装着的时候别点第二次。');
        }
      }
    } catch (e) {
      /* 启动失败（装环境 / 看不见显卡 / 超时）：服务没起来就把拿到的租约还回去，别让 holder 卡在 ace 上 */
      if (!(await aceMusicHealth()).up) await releaseAceOwnLease();
      throw e;
    } finally {
      prefetch.abort();
    }
  })().finally(() => { startingAce = null; });
  return startingAce;
}

/**
 * Start the service if it is not already answering, waiting for the model (a first start bootstraps Python and torch,
 * so 20 minutes at most; an instance already answering is reused).
 * @param {{ waitMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<AceMusicStatus & { ok: true }>}
 */
export async function startAceMusic({ waitMs = START_BUDGET_MS, signal } = {}) {
  checkWakeCancelled(signal);
  activeAceJobs++;
  try {
    const shared = startAceShared(waitMs);
    if (signal) {
      await new Promise((done, fail) => {
        const onAbort = () => fail(new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）'));
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener('abort', onAbort, { once: true });
        shared.then(
          (v) => { signal.removeEventListener('abort', onAbort); done(v); },
          (e) => { signal.removeEventListener('abort', onAbort); fail(e); },
        );
      });
    } else {
      await shared;
    }
    checkWakeCancelled(signal);
    return { ok: true, ...(await aceMusicStatus()) };
  } finally {
    await finishAceJob();
  }
}

/** The last lines of the service's own log, as one line, for a failure's message. @returns {string} */
function readlogTail() {
  try {
    const said = readFileSync(join(studioHome(), 'logs', 'ace-music-service.log'), 'utf8');
    return said.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 400);
  } catch { return ''; }
}

/**
 * Stop the service Studio started itself, through its own `POST /api/shutdown`, and wait for the port to refuse. An
 * instance the person started is left alone: it is not ours to end.
 * @returns {Promise<{ ok: boolean, stopped: boolean, status: AceMusicStatus }>}
 */
export async function stopAceMusic() {
  const before = await aceMusicHealth();
  const wasOurs = Boolean(own.child || own.pid);
  /* 外部起的实例（服务在跑但不是本 Studio 拉起来的）：不杀它，只清我们自己的句柄与残留租约。 */
  if (before.up && !own.started) {
    resetAceOwn();
    await releaseAceOwnLease();
    return { ok: true, stopped: false, status: await aceMusicStatus() };
  }
  /* 服务没起来、也没有我们的句柄：失败启动残留的租约必须清掉，否则下一台引擎会被误判 busy。 */
  if (!before.up && !wasOurs) {
    resetAceOwn();
    await releaseAceOwnLease();
    return { ok: true, stopped: false, status: await aceMusicStatus() };
  }
  if (before.up) {
    try {
      await fetch(`${base(before.port)}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json' }, body: '{}' });
    } catch { /* it may already be gone */ }
    const until = Date.now() + 15_000;
    while (Date.now() < until) {
      if (!(await aceMusicHealth()).up) break;
      await sleep(400);
    }
  }
  const stillUp = (await aceMusicHealth()).up;
  if (stillUp && own.pid) {
    logLine('shutdown did not answer; killing the child tree');
    await killAceTree(own.pid);
  }
  resetAceOwn();
  await releaseAceOwnLease();
  logLine(stillUp ? 'stopped after killing the child tree' : 'stopped through /api/shutdown');
  return { ok: true, stopped: true, status: await aceMusicStatus() };
}

/**
 * The body of `POST /api/sessions`, from what the panel asked for: only the fields the first version uses.
 * `caption` is required; lyrics left empty means pure music; duration is clamped to the service's own 0.08–600 s.
 * The plan-level parameters (`bpm` / `keyscale` / `timesignature`) pass through as they are given — the same names the
 * whole chain uses — and stay out of the body entirely when they were not asked for (the engine then plans on its own).
 * @param {unknown} caption @param {{ lyrics?: unknown, duration?: unknown, maxDuration?: unknown, seed?: unknown, abc?: unknown,
 *   music?: unknown, bpm?: unknown, keyscale?: unknown, timesignature?: unknown }} [opts]
 * @returns {{ caption: string, lyrics?: string, duration?: number, max_duration?: number, seed?: number, abc?: boolean,
 *   music?: boolean, bpm?: number, keyscale?: string, timesignature?: number, score?: string }}
 */
export function buildSessionBody(caption, opts = {}) {
  const said = typeof caption === 'string' ? caption.trim() : '';
  if (!said) throw new LocalError('bad-request', '音乐生成需要一句描述（caption）。', '写一句想要的风格、乐器与情绪，再试一次。');
  /** @type {{ caption: string, lyrics?: string, duration?: number, max_duration?: number, seed?: number, abc?: boolean,
   *   music?: boolean, bpm?: number, keyscale?: string, timesignature?: number, score?: string }} */
  const body = { caption: said };
  const lyrics = typeof opts.lyrics === 'string' ? opts.lyrics.trim() : '';
  if (lyrics) body.lyrics = lyrics;
  const duration = Number(opts.duration);
  if (Number.isFinite(duration) && duration > 0) body.duration = Math.min(600, Math.max(0.08, duration));
  /* 上限和目标不是一回事：用户说「最长不超过 N 秒」时只发 max_duration，绝不发 duration，
     否则引擎会按 N 秒规划一整首歌（12GB 卡上很慢），得到的也不是"不超过"。不传时这个键根本不出现。 */
  const ceiling = Number(opts.maxDuration);
  if (Number.isFinite(ceiling) && ceiling > 0) body.max_duration = Math.min(600, Math.max(0.08, ceiling));
  const seed = Number(opts.seed);
  if (Number.isInteger(seed)) body.seed = seed;
  /* 计划级参数（docs/PROMPTING.md）：进 plan 后整条链（乐谱、旋律、和声）都跟着走。同名透传，不填就不出现这个键
     —— 不填 = 引擎自己定，保持「没填参数时结果跟从前一样」的可复现性。 */
  const bpm = Number(opts.bpm);
  if (Number.isFinite(bpm) && bpm > 0) body.bpm = bpm;
  const keyscale = typeof opts.keyscale === 'string' ? opts.keyscale.trim() : '';
  if (keyscale) body.keyscale = keyscale;
  const timesignature = Number(opts.timesignature);
  if (Number.isFinite(timesignature) && timesignature > 0) body.timesignature = timesignature;
  /* 服务端的 abc 默认是 true：生成前会先花约 58 秒做一遍 ABC 谱（实测 abc:true 一条约 114 秒，abc:false 约 26 秒）。
     面板没有要 ABC / 乐谱时一律显式发 false；真的选了才发 true。 */
  body.abc = opts.abc === true;
  if (typeof opts.music === 'boolean') body.music = opts.music;
  return body;
}

/**
 * How long the song is, from its events: the last `audio.end` (a sample count at 48 kHz) over 48 000. Null when no
 * audio was ever announced.
 * @param {unknown} events
 * @returns {number | null}
 */
export function durationFromEvents(events) {
  let end = 0;
  for (const one of Array.isArray(events) ? events : []) {
    if (!one || typeof one !== 'object') continue;
    const event = /** @type {{ event?: unknown, end?: unknown }} */ (one);
    if (event.event !== 'audio') continue;
    const at = Number(event.end);
    if (Number.isFinite(at) && at > 0) end = at;
  }
  return end > 0 ? end / SAMPLE_RATE : null;
}

/**
 * What a refused `POST /api/sessions` means for the person: 503 is "not ready yet", never "the request was wrong".
 * @param {number} status @param {string} [said]
 * @returns {LocalError | null}
 */
export function readinessError(status, said = '') {
  if (status !== 503) return null;
  return new LocalError('engine-not-ready', 'ACE Music V1 Flash 还没就绪（模型在加载或冷启动），这次没有排上。',
    '等它就绪后再试；首次启动要联网自举约 2.2 GB，可能要好几分钟。', { detail: said.slice(0, 240) });
}

/**
 * The one-line why of a refused request that is not a readiness problem.
 * @param {number} status @param {string} said
 * @returns {LocalError}
 */
function refusal(status, said) {
  const detail = said.trim().replace(/\s+/g, ' ').slice(0, 240);
  if (status === 400) {
    return new LocalError('bad-request', `ACE Music 没有接受这次请求${detail ? `：${detail}` : ''}。`, '把描述改短一些、去掉不支持的字段，再试一次。', { detail });
  }
  return new LocalError('engine-failed', 'ACE Music V1 Flash 在生成时出错了。', '看它的日志（~/.hhai-studio/logs/ace-music.log），或稍后重试。', { detail });
}

/**
 * Ask the service to stop the song going on; best effort, never waited on.
 * @param {number} port @param {string} id
 */
function cancelSession(port, id) {
  void fetch(`${base(port)}/api/sessions/${encodeURIComponent(id)}/stop`, {
    method: 'POST', signal: AbortSignal.timeout(3000), headers: { 'content-type': 'application/json' }, body: '{}',
  }).catch(() => {});
}

/**
 * The service answering and its model ready, without starting anything: the check `generate()` made before every
 * session. Up but not ready is a 503 of its own kind; not answering at all is "not on".
 * @returns {Promise<{ port: number }>}
 */
async function readyPort() {
  const now = await aceMusicHealth();
  if (!now.up) {
    throw new LocalError('engine-missing', 'ACE Music V1 Flash 的服务没有回答。', '确认它已启动（设置 → 服务 → 本机服务 → ACE Music V1 Flash），再试一次。');
  }
  if (!now.ready) {
    if (now.readiness === 'failed') throw await failedError(now.port);
    throw new LocalError('engine-not-ready', `ACE Music V1 Flash 还没就绪（${now.readiness}）。`, '等它就绪后再试；首次启动要联网自举约 2.2 GB。');
  }
  return { port: now.port };
}

/** The fetch's own signal and a bounded one together, so a hung service cannot hold a song forever. @param {AbortSignal | undefined} signal @param {number} ms */
function bounded(signal, ms) {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
}

/**
 * One session of the service: `POST /api/sessions` with the body `buildSessionBody` made. The reply is the song's own
 * object: its `id`, and the `options` the service actually took (`duration` among them).
 * @param {Record<string, unknown>} body @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<{ id: string, options: Record<string, unknown> }>}
 */
async function createSession(body, { signal } = {}) {
  const { port } = await readyPort();
  let created;
  try {
    created = await fetch(`${base(port)}/api/sessions`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: bounded(signal, 30_000),
    });
  } catch (e) {
    throw new LocalError('engine-missing', '没有连上 ACE Music V1 Flash 服务。', '确认它已启动（设置 → 服务 → 本机服务），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
  }
  if (!created.ok) {
    const said = await created.text().catch(() => '');
    throw readinessError(created.status, said) ?? refusal(created.status, said);
  }
  const started = /** @type {{ id?: unknown, options?: Record<string, unknown> }} */ (await created.json().catch(() => ({})));
  const id = typeof started?.id === 'string' ? started.id : '';
  if (!id) throw new LocalError('engine-failed', 'ACE Music V1 Flash 没有说这首曲子的编号。', '看它的日志（~/.hhai-studio/logs/ace-music.log），再试一次。');
  return { id, options: started?.options && typeof started.options === 'object' ? started.options : {} };
}

/** A `fork` event as the service says it (docs/API.md: fields `source` and `seed`): whose song this continues. The
 *  real cut is named only in prose, not as a field of the event; it is measured when a real retake runs (T05).
 *  @param {{ source?: unknown, seed?: unknown }} event */
function forkOf(event) {
  const seed = Number(event.seed);
  return {
    source: typeof event.source === 'string' ? event.source : '',
    seed: Number.isInteger(seed) ? seed : null,
  };
}

/**
 * Follow one session to its end and bring its audio back: the events are polled until the song is complete, then the
 * flac is downloaded and written to `out`, and a record of the song (`songRecordPath`) is kept beside the songs the
 * service made, with whether it carries a score and, for a retake, the fork it came from.
 *
 * `paused` ends the wait instead of holding it forever: the song went no further, and the person is told so. It is not
 * stopped from here — a paused song is one that can be resumed where it was.
 * @param {string} id @param {{ target?: number | null, out?: string, timeoutMs?: number, hasScore?: boolean, seed?: number | null,
 *   onProgress?: (ratio: number, note?: string) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ path: string, duration: number | null, id: string, hasScore: boolean, fork?: { source: string, seed: number | null } }>}
 */
async function followSessionInner(id, { target = null, out, timeoutMs, hasScore = false, seed = null, onProgress = () => {}, signal } = {}) {
  const { port } = await readyPort();
  const startedAt = Date.now();
  let until = startedAt + sessionBudgetMs(target, timeoutMs);
  let since = 0;
  let lastEnd = 0;
  let reportedEnd = -1;
  let planned = target;
  /** @type {string | null} */
  let failure = null;
  /** @type {string} */
  let status = 'running';
  /** @type {{ source: string, seed: number | null } | null} */
  let fork = null;
  let done = false;
  while (!done) {
    if (signal?.aborted) {
      cancelSession(port, id);
      throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
    }
    if (Date.now() > until) {
      cancelSession(port, id);
      throw new LocalError('timeout', 'ACE Music V1 Flash 这次生成超时了。', '把时长调短一些再试；12 GB 的显卡上长曲子会明显变慢。');
    }
    /** @type {{ events?: unknown[], status?: unknown } | null} */
    let page = null;
    try { page = await probeJson(`/api/sessions/${encodeURIComponent(id)}/events?since=${since}`, port, 15_000); } catch { page = null; }
    if (!page) { await sleep(POLL_MS); continue; }
    const events = Array.isArray(page.events) ? page.events : [];
    for (const one of events) {
      const event = /** @type {{ seq?: unknown, event?: unknown, metadata?: {duration?: unknown}, end?: unknown, message?: unknown, status?: unknown, source?: unknown, cut?: unknown, seconds?: unknown, seed?: unknown }} */ (one);
      if (Number.isInteger(event.seq) && /** @type {number} */ (event.seq) > since) since = /** @type {number} */ (event.seq);
      // Auto and max_duration sessions reveal a plan only after the LM stage.
      if (event.event === 'metadata' && !target) {
        const seconds = Number(event.metadata?.duration);
        if (Number.isFinite(seconds) && seconds > 0 && seconds <= 600) {
          planned = seconds;
          // Count from session start, so repeated metadata cannot postpone the deadline.
          until = Math.max(until, startedAt + sessionBudgetMs(planned, timeoutMs));
        }
      }
      if (event.event === 'audio') {
        const at = Number(event.end);
        if (Number.isFinite(at) && at > lastEnd) lastEnd = at;
      }
      if (event.event === 'error' && typeof event.message === 'string') failure = event.message;
      if (event.event === 'status' && typeof event.status === 'string') status = event.status;
      /* retake 专有：这条歌接在谁的后面、引擎真实切在哪里（不是用户填的数，向下取整到 80 ms 的那个） */
      if (event.event === 'fork') fork = forkOf(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (event)));
    }
    if (typeof page.status === 'string' && page.status) status = page.status;
    const seconds = lastEnd / SAMPLE_RATE;
    if (planned && planned > 0 && reportedEnd !== lastEnd) {
      reportedEnd = lastEnd;
      // Only the complete, saved FLAC should show 100%.
      onProgress(Math.min(0.99, seconds / planned), seconds.toFixed(1) + ' / ' + planned.toFixed(0) + ' s');
    }
    if (status === 'complete') done = true;
    else if (status === 'failed') {
      const memory = /out of memory|cuda_error_out_of_memory|allocation failed|显存不足/i.test(failure ?? '');
      logLine('session failed; target=' + (target ?? 'auto') + '; memory=' + memory + '; generatedSeconds=' + seconds.toFixed(1));
      if (memory) throw new LocalError('engine-failed', 'ACE Music 生成期间内存或显存不足。',
        '把时长上限设为 30 秒，减少同时运行的模型后重试。', {detail:failure ?? ''});
      throw new LocalError('engine-failed', `ACE Music V1 Flash 没有做出来${failure ? `：${failure}` : ''}。`, '把描述或时长改一下再试；显存不足时关掉占显存的程序。', { detail: failure ?? '' });
    } else if (status === 'stopped') {
      throw new LocalError('engine-failed', 'ACE Music V1 Flash 的这首曲子被停下了，只生成了一部分。', '重新生成一次；已经有音频的部分不会再补。', { detail: failure ?? '' });
    } else if (status === 'paused') {
      /* 有人（网页、CLI）把它暂停了：死等下去永远等不完，在这里停下并把话说清 */
      throw new LocalError('paused', '这首曲子被暂停了（可能在 ACE 那边暂停的），只生成到一半。', '在 ACE Music 那边把它恢复（resume），或重新生成一次。');
    }
    if (!done) await sleep(POLL_MS);
  }

  let flac;
  try {
    flac = await fetch(`${base(port)}/api/sessions/${encodeURIComponent(id)}/flac`, { signal: bounded(signal, FETCH_TIMEOUT_MS) });
  } catch (e) {
    throw new LocalError('engine-failed', 'ACE Music V1 Flash 做出了曲子，但音频没取回来。', '再试一次；看它的日志（~/.hhai-studio/logs/ace-music.log）。', { detail: e instanceof Error ? e.message : String(e) });
  }
  if (!flac.ok) {
    const said = await flac.text().catch(() => '');
    if (flac.status === 400) throw new LocalError('engine-failed', 'ACE Music 说这首曲子还没有音频。', '换一句描述或更长一点的时长，再生成一次。', { detail: said.slice(0, 240) });
    throw refusal(flac.status, said);
  }
  if (!flac.body) throw new LocalError('engine-failed', 'ACE Music V1 Flash 没有返回音频。', '再试一次；看它的日志（~/.hhai-studio/logs/ace-music.log）。');
  const duration = lastEnd > 0 ? lastEnd / SAMPLE_RATE : null;
  const path = typeof out === 'string' && out ? out : join(outDir(), `${id}.flac`);
  mkdirSync(dirname(path), { recursive: true });
  // Stream beside the destination. A cancelled download must leave an older take intact.
  const partial = path + '.' + randomUUID() + '.part';
  const writer = createWriteStream(partial, { flags: 'wx' });
  try {
    const reader = flac.body.getReader();
    async function* chunks() {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) return;
          yield value;
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
    await pipeline(chunks(), writer, { signal });
    if (!writer.bytesWritten) throw new LocalError('engine-failed', 'ACE Music 没有返回音频。', '请检查服务日志后重试。');
    signal?.throwIfAborted();
    await rename(partial, path);
  } catch (error) {
    await rm(partial, { force:true }).catch(() => {});
    if (signal?.aborted) throw new LocalError('cancelled', '已取消音频下载。', '原文件已保留。');
    throw error;
  }
  /* keep the song id beside the file, and hand it back with it: a later retake / cover builds on this session.
     `hasScore` says whether the song carries its own score (generated with `abc`, or built on one) — a cover of it
     then needs nothing else installed. A record that cannot be written must not lose an otherwise finished song. */
  try {
    const record = songRecordPath(id);
    mkdirSync(dirname(record), { recursive: true });
    await writeFile(record, JSON.stringify({
      id, path, duration, at: new Date().toISOString(), seed,
      hasScore,
      ...(fork ? { fork } : {}),
    }));
  } catch { /* the song is already on disk; the record is a convenience, not the result */ }
  onProgress(1, 'complete');
  return { path, duration, id, hasScore, ...(fork ? { fork } : {}) };
}

/**
 * 一首歌等到做完为止；收尾时按 prefs.releaseAfterJob 把这张卡还回去（T2）：默认立刻卸，出图不必再等它腾地方。
 * 参数与返回值和 followSessionInner 一样，说明见上。
 * @param {string} id
 * @param {{ target?: number | null, out?: string, timeoutMs?: number, hasScore?: boolean, seed?: number | null,
 *   onProgress?: (ratio: number, note?: string) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ path: string, duration: number | null, id: string, hasScore: boolean, fork?: { source: string, seed: number | null } }>}
 */
async function followSession(id, opts = {}) {
  return followSessionInner(id, opts);
}

/**
 * One song, made by the service and written to `opts.out`: a session is created, its events are polled until it is
 * complete, and its flac is downloaded. Progress (0–1) is reported from `audio.end / 48000 / metadata.duration`.
 *
 * A service that is not ready is started and waited for (`ensure`); `readiness != ready` answers 503 and is a
 * `LocalError('engine-not-ready')`, not a bad request.
 * @param {unknown} caption
 * @param {{ lyrics?: unknown, duration?: unknown, maxDuration?: unknown, seed?: unknown, abc?: unknown, music?: unknown,
 *   bpm?: unknown, keyscale?: unknown, timesignature?: unknown,
 *   out?: string, ensure?: boolean, waitMs?: number, timeoutMs?: number }} [opts]
 * @param {(ratio: number, note?: string) => void} [onProgress]
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ path: string, duration: number | null, id: string }>}
 */
export async function generate(caption, opts = {}, onProgress = () => {}, signal) {
  activeAceJobs++;
  try {
    await claimEngine('ace');
    const body = buildSessionBody(caption, opts);
    if (opts.ensure !== false) {
      const now = await aceMusicHealth();
      if (!now.ready) await startAceMusic({ waitMs: opts.waitMs ?? START_BUDGET_MS, signal });
    }
    const started = await createSession(body, { signal });
    const wanted = Number(started.options.duration);
    const target = Number.isFinite(wanted) && wanted > 0 ? wanted : (body.duration ?? null);
    const made = await followSession(started.id, {
      target, out: opts.out, timeoutMs: opts.timeoutMs, onProgress, signal,
      hasScore: body.abc === true || typeof body.score === 'string', seed: body.seed ?? null,
    });
    return { path: made.path, duration: made.duration, id: made.id };
  } finally {
    await finishAceJob();
  }
}

/** @param {number} port @param {string} id */
function sessionOf(port, id) {
  return probeJson('/api/sessions/' + encodeURIComponent(id), port, 15_000).catch(() => null);
}

/**
 * A retake of one song (续写): the first `seconds` of its audio are kept and the rest is written again. The original
 * stays whole. A song still going is stopped first — ACE takes a retake only of a paused or stopped song
 * (docs/API.md) — and the new song answers with a `fork` event naming the real cut.
 * @param {unknown} sourceId
 * @param {{ seconds?: unknown, seed?: unknown, out?: string, onProgress?: (ratio: number, note?: string) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ path: string, duration: number | null, id: string, hasScore: boolean, fork?: { source: string, seed: number | null } }>}
 */
export async function retakeSong(sourceId, { seconds, seed, out, onProgress = () => {}, signal } = {}) {
  activeAceJobs++;
  try {
    await claimEngine('ace');
    const id = typeof sourceId === 'string' ? sourceId.trim() : '';
    if (!id) throw new LocalError('bad-request', '续写需要源歌的 ACE 编号。', '从结果里选一首 ACE Music 生成的歌（它带着编号），再续写。');
    const cut = Number(seconds);
    if (!Number.isFinite(cut) || cut <= 0 || cut > 600) {
      throw new LocalError('bad-request', `保留的秒数要是 1 到 600 之间的数字（收到的是 ${String(seconds)}）。`, '填一个 1 到 600 的秒数，再试一次。');
    }
    const { port } = await readyPort();
    const source = await sessionOf(port, id);
    const state = typeof source?.status === 'string' ? source.status : '';
    /* a song that is still going is stopped first (docs/API.md: "Pause or stop a running song first"); one already
       finished, failed or stopped is left as it is */
    if (state === 'created' || state === 'queued' || state === 'running' || state === 'pausing') {
      await fetch(`${base(port)}/api/sessions/${encodeURIComponent(id)}/stop`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: bounded(signal, 10_000),
      }).catch(() => { /* best effort: the retake says for itself when the song may not be touched */ });
    }
    let retaken;
    try {
      retaken = await fetch(`${base(port)}/api/sessions/${encodeURIComponent(id)}/retake`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ seconds: cut, ...(Number.isInteger(Number(seed)) && String(seed ?? '') !== '' ? { seed: Number(seed) } : {}) }),
        signal: bounded(signal, 30_000),
      });
    } catch (e) {
      throw new LocalError('engine-missing', '没有连上 ACE Music V1 Flash 服务。', '确认它已启动（设置 → 服务 → 本机服务），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
    }
    if (!retaken.ok) {
      const said = await retaken.text().catch(() => '');
      throw readinessError(retaken.status, said) ?? refusal(retaken.status, said);
    }
    const made = /** @type {{ id?: unknown, options?: Record<string, unknown> }} */ (await retaken.json().catch(() => ({})));
    const nextId = typeof made?.id === 'string' ? made.id : '';
    if (!nextId) throw new LocalError('engine-failed', 'ACE Music V1 Flash 没有说续写这首曲子的编号。', '看它的日志（~/.hhai-studio/logs/ace-music.log），再试一次。');
    const wanted = Number(made?.options?.duration);
    const target = Number.isFinite(wanted) && wanted > 0 ? wanted : cut;
    return await followSession(nextId, {
      target, out, onProgress, signal,
      hasScore: false, seed: Number.isInteger(Number(seed)) && String(seed ?? '') !== '' ? Number(seed) : null,
    });
  } finally {
    await finishAceJob();
  }
}

/**
 * The score of one song (its ABC notation), taken from the service. A song generated with a score carries it
 * (`source: 'song'`); any other song needs SheetSage2 to transcribe its audio first — the service answers 409 for
 * that, and here it becomes its own kind of refusal, with what to install and what it costs.
 * @param {unknown} songId @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<{ abc: string, source: string, seconds: number | null }>}
 */
export async function songScore(songId, { signal } = {}) {
  activeAceJobs++;
  try {
    await claimEngine('ace');
    const id = typeof songId === 'string' ? songId.trim() : '';
    if (!id) throw new LocalError('bad-request', '取乐谱需要这首歌的 ACE 编号。', '从结果里选一首 ACE Music 生成的歌，再复刻。');
    /* 转谱要 SheetSage2 在显卡上跑，同样是这个引擎占着卡；复刻时它已经被 coverSong 拿到了，这里是幂等的 */
    const { port } = await readyPort();
    let scored;
    try {
      scored = await fetch(`${base(port)}/api/sessions/${encodeURIComponent(id)}/score`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
        /* a song without its own score is transcribed first: SheetSage2 takes minutes, not seconds */
        signal: bounded(signal, 600_000),
      });
    } catch (e) {
      throw new LocalError('engine-missing', '没有连上 ACE Music V1 Flash 服务。', '确认它已启动（设置 → 服务 → 本机服务），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
    }
    if (scored.status === 409) {
      const said = await scored.text().catch(() => '');
      throw new LocalError('sheetsage2-missing', '这首歌没有现成的乐谱，转谱要 SheetSage2，而这台电脑还没装它。',
        '装上 SheetSage2（约 2.7 GB，权重是 CC BY-NC 4.0，仅限非商用）并在 设置 → 服务 → 本机服务 里指定它的目录；'
        + '或者复刻一首用「留乐谱」生成的歌——那样的歌自带乐谱，什么都不用装。', { detail: said.slice(0, 240) });
    }
    if (!scored.ok) {
      const said = await scored.text().catch(() => '');
      throw readinessError(scored.status, said) ?? refusal(scored.status, said);
    }
    const made = /** @type {{ abc?: unknown, source?: unknown, seconds?: unknown }} */ (await scored.json().catch(() => ({})));
    const abc = typeof made?.abc === 'string' ? made.abc : '';
    if (!abc) throw new LocalError('engine-failed', 'ACE Music 没有给出这首曲子的乐谱。', '再试一次；看它的日志（~/.hhai-studio/logs/ace-music.log）。');
    const seconds = Number(made?.seconds);
    return { abc, source: typeof made?.source === 'string' ? made.source : '', seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null };
  } finally {
    await finishAceJob();
  }
}

/**
 * A cover of one song (复刻): a new song that follows its score — melody and harmony kept, arrangement said anew.
 * The original's length and (unless lyrics were given) its lyrics are carried over; the score comes from the source
 * song, so a song made with 「留乐谱」 covers with nothing else installed.
 * @param {{ sourceId?: unknown, caption?: unknown, lyrics?: unknown, duration?: unknown, seed?: unknown, out?: string,
 *   onProgress?: (ratio: number, note?: string) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ path: string, duration: number | null, id: string, hasScore: boolean, fork?: { source: string, seed: number | null } }>}
 */
export async function coverSong({ sourceId, caption, lyrics, duration, seed, out, onProgress = () => {}, signal } = {}) {
  activeAceJobs++;
  try {
    await claimEngine('ace');
    const id = typeof sourceId === 'string' ? sourceId.trim() : '';
    if (!id) throw new LocalError('bad-request', '复刻需要源歌的 ACE 编号。', '从结果里选一首 ACE Music 生成的歌（它带着编号），再复刻。');
    /* 歌词的三种语义（docs/API.md:332 与 :197）：给了非空就照用；**显式给空串是「纯音乐」**（instrumental）；
       完全没给才沿用原歌词（docs/CLI.md:205 "unless you give lyrics, its lyrics"）。 */
    const givenLyrics = typeof lyrics === 'string' ? lyrics.trim() : undefined;
    const body = buildSessionBody(caption, { lyrics: givenLyrics || undefined, duration, seed });
    const { port } = await readyPort();
    /* the original's own words and length, carried over unless they were said otherwise (docs/CLI.md: "The cover has
       the length of the original and, unless you give lyrics, its lyrics"). The song must be finished for its score to
       be taken (docs/API.md: "The song must be finished") — a song still going is said here, not at the score endpoint. */
    const source = await sessionOf(port, id);
    const state = typeof source?.status === 'string' ? source.status : '';
    if (state !== 'complete') {
      throw new LocalError('bad-request', `这首曲子还没有做完（${state || '状态未知'}），做完了才能复刻它。`, '等它做完再复刻；或者换一首已经做完了的歌。');
    }
    const saidLyrics = typeof source?.options?.lyrics === 'string' ? source.options.lyrics : '';
    const saidSeconds = Number(source?.options?.duration);
    if (givenLyrics === '') body.lyrics = '';
    else if (givenLyrics === undefined && saidLyrics) body.lyrics = saidLyrics;
    if (body.duration === undefined && Number.isFinite(saidSeconds) && saidSeconds > 0) {
      body.duration = Math.min(600, Math.max(0.08, saidSeconds));
    }
    /* the score is the whole point of a cover: without it there is nothing to follow */
    const score = await songScore(id, { signal });
    body.score = score.abc;
    const started = await createSession(body, { signal });
    const wanted = Number(started.options.duration);
    const target = Number.isFinite(wanted) && wanted > 0 ? wanted : (body.duration ?? null);
    return await followSession(started.id, {
      target, out, onProgress, signal,
      hasScore: true, seed: body.seed ?? null,
    });
  } finally {
    await finishAceJob();
  }
}

/**
 * The model made ready before a song is asked of it: the service started if it was not answering, a cold model woken
 * (`POST /api/model/wake`), and then waited for (`readiness == ready`). A first start bootstraps Python and torch, so
 * the budget is the service's own twenty minutes.
 * @param {{ waitMs?: number, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ ok: boolean, readiness: string, ms: number }>}
 */
export async function wakeModel({ waitMs = START_BUDGET_MS, signal } = {}) {
  checkWakeCancelled(signal);
  activeAceJobs++;
  try {
    await claimEngine('ace');
    const began = Date.now();
    const before = await aceMusicHealth();
    if (before.up && before.readiness === 'failed') throw await failedError(before.port);
    if (!before.up) {
      await startAceMusic({ waitMs, signal });
      const now = await aceMusicHealth();
      return { ok: now.ready, readiness: now.readiness, ms: Date.now() - began };
    }
    if (before.readiness === 'cold') {
      await wakeOnce(before.port, signal);
    }
    let now = before;
    const until = Date.now() + waitMs;
    while (!now.ready && Date.now() < until) {
      if (signal?.aborted) throw new LocalError('cancelled', '这次准备被停掉了。', '（不用做什么；模型下次生成时会自己加载。）');
      await waitWakePoll(until,signal);
      now = await aceMusicHealth();
      if (now.up && now.readiness === 'failed') throw await failedError(now.port);
    }
    checkWakeCancelled(signal);
    return { ok: now.ready, readiness: now.readiness, ms: Date.now() - began };
  } finally {
    await finishAceJob();
  }
}

/** @param {number} until @param {AbortSignal} [signal] */
async function waitWakePoll(until,signal) {
  try { await delay(Math.min(1000,Math.max(0,until-Date.now())),undefined,{signal}); }
  catch (error) { checkWakeCancelled(signal); throw error; }
}

/** @param {AbortSignal} [signal] */
function checkWakeCancelled(signal) {
  if (signal?.aborted) throw new LocalError('cancelled', '这次准备被停掉了。', '下次生成时会自动加载。');
}

/** Acknowledging wake does not mean weights are ready. Keep the acknowledgement
 * while other callers poll the same cold cycle. Only cancel the caller's wait.
 * @param {number} port @param {AbortSignal} [signal] */
async function wakeOnce(port,signal) {
  checkWakeCancelled(signal);
  let pending = wakes.get(port);
  if (!pending) {
    pending = fetch(`${base(port)}/api/model/wake`, {
      method:'POST',signal:AbortSignal.timeout(10_000),headers:{'content-type':'application/json'},body:'{}',
    }).then(async response=>{
      await response.body?.cancel();
      if (!response.ok && wakes.get(port) === pending) wakes.delete(port);
    }).catch(()=>{ if (wakes.get(port) === pending) wakes.delete(port); });
    wakes.set(port,pending);
  }
  if (!signal) return pending;
  let stop = () => {};
  const cancelled = new Promise((resolve) => {
    stop = () => resolve(undefined);
    signal.addEventListener('abort',stop,{once:true});
  });
  try { await Promise.race([pending,cancelled]); checkWakeCancelled(signal); }
  finally { signal.removeEventListener('abort',stop); }
}

/**
 * Whether SheetSage2 (the transcriber a cover of a song without its own score needs) is set up on the service.
 * @returns {Promise<{ ready: boolean, folder: string, device: string, error?: string }>}
 */
export async function coverStatus() {
  const now = await aceMusicHealth();
  if (!now.up) return { ready: false, folder: '', device: '', error: 'ACE Music V1 Flash 没有运行；启动它再看 SheetSage2 的状态。' };
  try {
    const said = await probeJson('/api/cover', now.port);
    return {
      ready: said?.ready === true,
      folder: typeof said?.folder === 'string' ? said.folder : '',
      device: typeof said?.device === 'string' ? said.device : '',
      ...(typeof said?.error === 'string' && said.error ? { error: said.error } : {}),
    };
  } catch (e) {
    return { ready: false, folder: '', device: '', error: `读不到 SheetSage2 的状态（${e instanceof Error ? e.message : String(e)}）。` };
  }
}

/**
 * The folder SheetSage2 is in, checked by the service itself and remembered there: it must hold `SheetSage2/`,
 * `MERT-v2-FullSong/` and `.venv/` (docs/API.md, `POST /api/cover/setup`).
 * @param {unknown} folder
 * @returns {Promise<{ ready: boolean, folder: string, device: string, error?: string }>}
 */
export async function coverSetup(folder) {
  const at = typeof folder === 'string' ? folder.trim() : '';
  if (!at) throw new LocalError('bad-request', 'SheetSage2 的目录不能是空的。', '填 SheetSage2 所在的目录（里面要有 SheetSage2/、MERT-v2-FullSong/ 与 .venv/）。');
  const { port } = await readyPort();
  let said;
  try {
    said = await fetch(`${base(port)}/api/cover/setup`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder: at }),
      signal: bounded(undefined, 30_000),
    });
  } catch (e) {
    throw new LocalError('engine-missing', '没有连上 ACE Music V1 Flash 服务。', '确认它已启动（设置 → 服务 → 本机服务），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
  }
  if (!said.ok) {
    const text = await said.text().catch(() => '');
    throw new LocalError('bad-request', `SheetSage2 的目录没有被接受${text ? `：${text.trim().slice(0, 240)}` : ''}。`,
      '目录里要有 SheetSage2/、MERT-v2-FullSong/ 与 .venv/ 三个东西。', { detail: text.slice(0, 240) });
  }
  return await said.json().catch(() => ({}));
}

/**
 * Where the song really landed, written back into its record: the sidecar only ever sees the temporary flac it
 * downloaded, but the song the person plays is the wav the provider lands in the project — and that is the name a
 * retake or cover has to find later. Best effort: a record that cannot be read or written loses only the lookup, not
 * the song.
 * @param {unknown} songId @param {unknown} landed the landed file's path (the wav in the project)
 * @returns {boolean} whether the record now names it
 */
export function landSong(songId, landed) {
  const id = typeof songId === 'string' ? songId.trim() : '';
  const at = typeof landed === 'string' && landed.trim() ? landed.trim() : '';
  if (!id || !at) return false;
  try {
    const record = songRecordPath(id);
    const said = /** @type {Record<string, unknown>} */ (JSON.parse(readFileSync(record, 'utf8')));
    said.landed = at;
    mkdirSync(dirname(record), { recursive: true });
    writeFileSync(record, JSON.stringify(said));
    return true;
  } catch { return false; }
}

/**
 * The ACE number of a song made here, found by the name of the file it landed as: the record kept beside the service's
 * songs (`songRecordPath`) carries the id a retake or a cover builds on, whether the song carries its own score, and
 * how long it is. The name that counts is the one the person plays — the record's `landed` wav, written back when the
 * song landed; the sidecar's own flac is only a fallback. Null when no record names it — an uploaded file, or a song
 * whose record never got written.
 * @param {unknown} path
 * @returns {{ id: string, hasScore: boolean, duration: number | null, at: string, seed: number | null, caption?: string } | null}
 */
export function songIdForPath(path) {
  const name = typeof path === 'string' ? basename(path).replace(/\.[a-z0-9]+$/i, '').toLowerCase() : '';
  if (!name) return null;
  const dir = join(outDir(), 'songs');
  /** @type {string[]} */
  let records = [];
  try { records = readdirSync(dir).filter((one) => one.endsWith('.json')); } catch { return null; }
  for (const one of records) {
    try {
      const said = /** @type {{ id?: unknown, path?: unknown, landed?: unknown, duration?: unknown, at?: unknown, seed?: unknown, hasScore?: unknown }} */ (JSON.parse(readFileSync(join(dir, one), 'utf8')));
      /* the name the person plays first; the sidecar's temporary flac is the fallback (and every run of a batch
         shares one, so it is matched only when nothing landed was written) */
      const landed = typeof said.landed === 'string' ? basename(said.landed).replace(/\.[a-z0-9]+$/i, '').toLowerCase() : '';
      const flac = typeof said.path === 'string' ? basename(said.path).replace(/\.[a-z0-9]+$/i, '').toLowerCase() : '';
      if (!name || (name !== landed && name !== flac)) continue;
      const duration = Number(said.duration);
      const seed = Number(said.seed);
      return {
        id: typeof said.id === 'string' ? said.id : '',
        hasScore: said.hasScore === true,
        duration: Number.isFinite(duration) && duration > 0 ? duration : null,
        at: typeof said.at === 'string' ? said.at : '',
        seed: Number.isInteger(seed) ? seed : null,
      };
    } catch { /* not a record of a song */ }
  }
  return null;
}

/**
 * The folder the person chose for ACE Music: an absolute path with its program and its models folder.
 * @param {unknown} raw
 * @returns {string} the folder kept
 */
export function setAceMusicFolder(raw) {
  const at = typeof raw === 'string' ? raw.trim() : '';
  if (!at || !isAbsolute(at)) {
    throw new LocalError('bad-request', '这个文件夹路径无效。', '选 ACE Music 的根目录这一层（里面有 acemusic-windows-amd64\\acemusic.exe 与 models）。');
  }
  const folder = resolve(at);
  if (!hasAceMusic(folder)) {
    throw new LocalError('bad-request', '这个文件夹不是 ACE Music V1 Flash：里面要有 acemusic-windows-amd64\\acemusic.exe 与 models。', '选 ACE-Music-V1-Flash 这一层文件夹。');
  }
  writePrefs({ aceMusicDir: folder });
  return folder;
}

/** Stop the instance Studio started itself, when Studio goes away (not waited on: it must not hold up closing).
 *  只停「这个 Studio 进程自己起的」实例：aceMusicHealth() 的端口表里永远带着默认 23765/23784，本机另开的
 *  Studio、单测里起的临时 Studio 关掉时也会走到这里——不认 own.started 就朝别人的服务发 /api/shutdown，
 *  正在生成的歌会被 ACE 取消成 paused（2026-12-29 实测：并发跑单测时 ACE 连续 paused / 模型加载超时）。 */
export function dispose() {
  const mine = own.started;
  resetAceOwn();
  void releaseAceOwnLease();
  if (!mine) return;
  void aceMusicHealth().then((now) => {
    if (!now.up) return;
    return fetch(`${base(now.port)}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(3000), headers: { 'content-type': 'application/json' }, body: '{}' });
  }).catch(() => {});
}

/** Failures as the API answers them: one line in Chinese and what to do, never the service's traceback. */
const STATUS = /** @type {Record<string, number>} */ ({
  'ace-music-missing': 424, 'engine-missing': 424, 'engine-not-ready': 503, 'engine-failed': 500,
  'timeout': 504, 'cancelled': 408, 'bad-request': 400,
  /* a song someone paused outside this request is not a crash: it may be resumed where it was */
  'paused': 409,
  /* 转谱要 SheetSage2 而这台电脑没装：是「要装东西」，不是「这次坏了」——409 让界面给出安装的下一步 */
  'sheetsage2-missing': 409,
});

/** @param {unknown} e */
function answer(e) {
  if (e instanceof HttpError) return e;
  const err = explain(e);
  return new HttpError(STATUS[err.code] ?? 500, err.message, { code: err.code, ...(err.action ? { action: err.action } : {}) });
}

/** A song found by its path, as `GET /api/ace-music/song` answers it. `caption` is the original's own description,
 * fetched from the service's session when it still answers (the record does not keep it). @typedef {{ id: string, hasScore: boolean, duration: number | null, at: string, seed: number | null, caption?: string }} SongHit */

/**
 * The API above.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function aceMusicRoute(req, res, parts) {
  try {
    if (parts.length === 1 && parts[0] === 'status' && req.method === 'GET') return json(res, 200, await aceMusicStatus());
    if (parts.length === 1 && parts[0] === 'start' && req.method === 'POST') return json(res, 200, await startAceMusic());
    /* 提前热：冷着但卡空着就后台起（不等回答），正在跑/排队/刚热过则什么都不做。
       面板打开就调它，用户写提示词的时间正好用来加载，点生成时几乎立刻开始。 */
    if (parts.length === 1 && parts[0] === 'prepare' && req.method === 'POST') {
      const hinted = await hintAceWarmup();
      if (hinted.accepted) return json(res, 200, { accepted: true, action: 'wake' });
      const ahead = await startAceAhead();
      return json(res, 200, { accepted: ahead.accepted, action: ahead.accepted ? 'start' : 'none', reason: ahead.reason });
    }
    if (parts.length === 1 && parts[0] === 'stop' && req.method === 'POST') return json(res, 200, await stopAceMusic());
    if (parts.length === 1 && parts[0] === 'folder' && req.method === 'PUT') {
      const body = await readJson(req);
      setAceMusicFolder(body?.path);
      return json(res, 200, await aceMusicStatus());
    }
    /* 准备模型：服务没起就起，冷着的就唤醒，等到 ready（首次约 7 分钟，暖启约 2 分钟） */
    if (parts.length === 1 && parts[0] === 'wake' && req.method === 'POST') {
      /* the wait is the service's own twenty minutes: it ends with the request, so a client that gives up (or a page
         that is closed) does not leave that wait running behind it */
      const gone = new AbortController();
      res.on('close', () => { if (!res.writableEnded) gone.abort(); });
      return json(res, 200, await wakeModel({ signal: gone.signal }));
    }
    /* SheetSage2：复刻一首没带谱的歌（或外部音频）前，看它装了没有、装在哪 */
    if (parts.length === 1 && parts[0] === 'cover' && req.method === 'GET') return json(res, 200, await coverStatus());
    if (parts.length === 1 && parts[0] === 'cover' && req.method === 'PUT') {
      const body = await readJson(req);
      return json(res, 200, await coverSetup(body?.folder));
    }
    /* 按路径反查歌的 ACE 编号（复刻/续写的源歌选择器用）：没有编号的歌答 null，不是 404。
       找到时顺手把原歌的 caption 带回来（它只在服务的会话里，record 不存它）：复刻的「新编曲风格」
       能预填它（Q3）；服务不在或会话没了就不带 —— 反查本身不依赖它。 */
    if (parts.length === 1 && parts[0] === 'song' && req.method === 'GET') {
      const at = new URL(req.url ?? '', 'http://studio').searchParams.get('path') ?? '';
      const found = songIdForPath(at);
      if (found?.id) {
        try {
          const { port } = await readyPort();
          const said = await probeJson(`/api/sessions/${encodeURIComponent(found.id)}`, port, 5_000);
          const saidCaption = said?.options?.caption;
          if (typeof saidCaption === 'string' && saidCaption.trim()) found.caption = saidCaption.trim();
        } catch { /* 服务不在或会话没了：没有 caption 也照样能选 */ }
      }
      return json(res, 200, found);
    }
    throw new HttpError(404, 'no such thing');
  } catch (e) {
    throw answer(e);
  }
}
/** @param {number | null} seconds @param {number} [explicitMs] */
export function sessionBudgetMs(seconds, explicitMs) {
  return explicitMs ?? Math.max(120_000, (seconds ?? 180) * 20_000);
}
