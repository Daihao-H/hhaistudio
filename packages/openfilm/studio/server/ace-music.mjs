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
import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { claimEngine, finishJob } from './gpu-lease.mjs';
let activeAceJobs = 0;

/** Automatic handoff must never interrupt a song or kill an external service. */
export async function releaseAceLease() {
  if (activeAceJobs) return { released: false, reason: 'busy' };
  const health = await aceMusicHealth();
  if (!health.up) return { released: false, reason: 'not-running' };
  if (!own.started) return { released: false, reason: 'external-service' };
  const result = await stopAceMusic();
  return { released: result.stopped && !(await aceMusicHealth()).up };
}
import { studioHome } from './projects.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';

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
const STATUS_TIMEOUT_MS = 1500;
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
 *  the default's parents, and the home folder. @returns {string[]} */
function aceMusicCandidates() {
  const prefs = readPrefs();
  const music = prefs.modelFoldersByKind?.music;
  /** @type {{ root: string, depth: number }[]} */
  const roots = [
    ...(music?.root ? [{ root: music.root, depth: 2 }] : []),
    ...(music?.folders ?? []).map((root) => ({ root, depth: 2 })),
    ...(prefs.modelRoot ? [{ root: prefs.modelRoot, depth: 2 }] : []),
    { root: dirname(DEFAULT_FOLDER), depth: 1 },
    { root: dirname(dirname(DEFAULT_FOLDER)), depth: 2 },
    { root: homedir(), depth: 1 },
  ];
  /** Folders never worth opening while looking: big trees and system folders. */
  const SKIP = /^(node_modules|\.git|AppData|Windows|Program Files( \(x86\))?|\$Recycle\.Bin|System Volume Information)$/i;
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir @param {number} left how many levels below `dir` still to look */
  const walk = (dir, left) => {
    out.push(dir);
    if (left <= 0) return;
    /** @type {string[]} */
    let children = [];
    try { children = readdirSync(dir, { withFileTypes: true }).filter((one) => one.isDirectory() && !SKIP.test(one.name)).map((one) => join(dir, one.name)); } catch { return; }
    for (const child of children) walk(child, left - 1);
  };
  for (const { root, depth } of roots) walk(root, depth);
  return out;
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
import { portOpen } from './local-service-port.mjs';

/**
 * The service's answer to "are you there, and is your model ready?", asked over the ports worth trying.
 * @returns {Promise<{ up: boolean, ready: boolean, readiness: string, port: number }>}
 */
export async function aceMusicHealth() {
  for (const port of healthPorts()) {
    try {
      const identity = await probeJson('/api/identity', port);
      if (identity?.service !== 'acemusic') continue;
      const info = await probeJson('/api/info', port).catch(() => null);
      const readiness = typeof info?.readiness === 'string' && info.readiness ? info.readiness : 'unknown';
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
  const message = error
    ?? (running
      ? (ready ? 'ACE Music V1 Flash 已就绪。'
        : now.readiness === 'failed' ? 'ACE Music V1 Flash 的模型加载失败（readiness: failed）；看它的日志（~/.config/acemusic/service.log），修好后重启这个服务。'
          : `ACE Music V1 Flash 已启动，模型还没就绪（${now.readiness}）；生成时会等它。`)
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

/** The backend flags of `serviceStartArgs`, kept apart so a test can say what they are. @type {string[]} */
export const SERVICE_BACKEND_ARGS = [
  '--backend', 'pytorch',
  '--lm-backend', 'transformers',
  // 2026-12-16 实测：`--precision int8` 只有 vLLM / nanovllm 后端会读，transformers 后端传了也当没看见（`service.log`
  // 仍然打印 weight_precision: BF16），所以这里不传，免得日志和面板让人以为跑的是 INT8。官方 12 GB 档的 INT8 建议
  // 在 skills/acemusic/references/service.md:100，但本机两条 INT8 路都走不通：nanovllm 在中文 Windows 上崩在
  // GBK→UTF-8 的协议解码（0xce），transformers 根本不加载 lm-int8。
  '--lm-device', 'cuda',
  '--audio-device', 'cuda',
];

/**
 * The environment the service is started with: no auto-config (it would rewrite a runtime that may have been built by
 * hand), and the low-VRAM profile the 12 GB card of this build needs.
 *
 * `ACEMUSIC_DECODER_HALF` is deliberately absent, although `service.md:100` recommends it for 12 GB: as soon as a C
 * compiler is visible in the environment (`CC`), the decoder worker takes the Triton path and dies before the first
 * window, and the only thing the parent reports is a GBK byte it cannot decode. Without `CC` it warms in 8–12 s.
 * The measured fix is to keep `CC` out of this service's environment; ComfyUI may still be given one of its own.
 */
export const SERVICE_ENV = { ACEMUSIC_AUTO_CONFIG: '0', ACEMUSIC_LOW_VRAM: '1' };

/**
 * The command that starts the service, as the CLI's own words (docs/API.md, `acemusic service start --help`), with the
 * backend this build was measured on: `--backend pytorch --lm-backend transformers` (the vLLM / int8 one needs another
 * 232 MB wheel and is not this round), both halves on the GPU.
 *
 * `--staged` is never passed: on this machine it unloads the LM to reload a worker and that worker dies at once (exit
 * code 5), so the song simply fails. The default streaming path is the one that works.
 * @param {string} folder @param {string} outDir @param {string} [models] 权重目录，默认按 aceModelsFolder 定
 * @returns {string[]}
 */
export function serviceStartArgs(folder, outDir, models = aceModelsFolder(folder)) {
  const backend = [...SERVICE_BACKEND_ARGS];
  if (process.env.HHAI_ACE_LM_DEVICE === 'cpu') backend[backend.indexOf('--lm-device') + 1] = 'cpu';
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
 * Spawn `acemusic service start` in a process of its own; its words go to Studio's log, and it is waited on by
 * `/api/info` (the command itself returns once the service is ready, and the service keeps running afterwards).
 * @param {string} folder @param {string} exe
 */
function spawnSidecar(folder, exe) {
  own.error = null;
  const out = outDir();
  mkdirSync(out, { recursive: true });
  mkdirSync(join(studioHome(), 'logs'), { recursive: true });
  let fd = -1;
  try { fd = openSync(join(studioHome(), 'logs', 'ace-music-service.log'), 'a'); } catch { fd = -1; }
  let child;
  try {
    child = spawn(exe, serviceStartArgs(folder, out), {
      cwd: folder,
      /* a runtime built by hand is not rewritten, and the 12 GB card runs in its low-VRAM profile (SERVICE_ENV) */
      env: { ...inferenceEnv(), ...SERVICE_ENV },
      windowsHide: true,
      detached: true,
      stdio: fd >= 0 ? ['ignore', fd, fd] : 'ignore',
    });
  } catch (e) {
    own.pid = null;
    own.child = null;
    own.error = `ACE Music V1 Flash 没有启动（${e instanceof Error ? e.message : String(e)}）；看它的日志（~/.hhai-studio/logs/ace-music-service.log）。`;
    logLine(`spawn failed: ${own.error}`);
    return;
  } finally {
    if (fd >= 0) { try { closeSync(fd); } catch { /* already closed */ } }
  }
  own.pid = child.pid ?? null;
  own.child = child;
  own.started = true;
  logLine(`started ${exe} service start --models ${join(folder, 'models')} (pid ${child.pid ?? '?'})`);
  child.once('error', (e) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    own.error = `ACE Music V1 Flash 没有启动（${e.message}）；看它的日志（~/.hhai-studio/logs/ace-music-service.log）。`;
    logLine(`spawn failed: ${e.message}`);
  });
  child.once('exit', (code) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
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
      await fetch(`${base(now.port)}/api/model/wake`, { method: 'POST', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    }
    await sleep(1000);
  }
  return false;
}

/**
 * Start the service if it is not already answering, waiting for the model (a first start bootstraps Python and torch,
 * so 20 minutes at most; an instance already answering is reused).
 * @param {{ waitMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<AceMusicStatus & { ok: true }>}
 */
export async function startAceMusic({ waitMs = START_BUDGET_MS, signal } = {}) {
  activeAceJobs++;
  try {
    await claimEngine('ace');
    /* ACE 的语言模型 + DiT + 解码器加起来 5 GB 上下：先要卡，把 ComfyUI 那边的权重卸掉，别让两边挤一张 12 GB 的卡 */
    const now = await aceMusicHealth();
    if (!now.ready) {
      const { folder, exe } = mustFolder();
      /* the service picks the next port itself when its default is taken; a busy default is not a refusal */
      if (!now.up) {
        if (await portOpen(DEFAULT_PORT) && !(await portOpen(FALLBACK_PORT))) {
          /* 23765 is someone else's: the service will take 23784, which is fine */
          logLine('default port busy; the service will fall back');
        }
        spawnSidecar(folder, exe);
      }
      if (!(await waitReady(waitMs, signal))) {
        const said = readlogTail();
        throw new LocalError('timeout', `ACE Music V1 Flash 在 ${Math.round(waitMs / 1000)} 秒内没有就绪。${said ? ` ${said}` : ''}`,
          '首次启动要联网自举 uv / Python / torch（约 2.2 GB；其中 vLLM 的 wheel 来自 GitHub Releases）。网络不可达时它永远到不了 ready：先在一台能联网的机器上跑一次 acemusic service start，再把运行时与缓存带过来，或稍后重试。');
      }
    }
    return { ok: true, ...(await aceMusicStatus()) };
  } finally {
    if (--activeAceJobs === 0) await finishJob('ace');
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
  if (!before.up || !own.started) return { ok: true, stopped: false, status: await aceMusicStatus() };
  try {
    await fetch(`${base(before.port)}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json' }, body: '{}' });
  } catch { /* it may already be gone */ }
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    if (!(await aceMusicHealth()).up) break;
    await sleep(400);
  }
  if ((await aceMusicHealth()).up) return { ok: false, stopped: false, status: await aceMusicStatus() };
  own.child = null;
  own.pid = null;
  own.started = false;
  own.error = null;
  logLine('stopped through /api/shutdown');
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
    if (--activeAceJobs === 0) await finishJob('ace');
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
    if (--activeAceJobs === 0) await finishJob('ace');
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
    if (--activeAceJobs === 0) await finishJob('ace');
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
    if (--activeAceJobs === 0) await finishJob('ace');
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
      await fetch(`${base(before.port)}/api/model/wake`, {
        method: 'POST', signal: bounded(signal, 10_000), headers: { 'content-type': 'application/json' }, body: '{}',
      }).catch(() => { /* the wait below says for itself whether it worked */ });
    }
    let now = before;
    const until = Date.now() + waitMs;
    while (!now.ready && Date.now() < until) {
      if (signal?.aborted) throw new LocalError('cancelled', '这次准备被停掉了。', '（不用做什么；模型下次生成时会自己加载。）');
      await sleep(1000);
      now = await aceMusicHealth();
      if (now.up && now.readiness === 'failed') throw await failedError(now.port);
    }
    return { ok: now.ready, readiness: now.readiness, ms: Date.now() - began };
  } finally {
    if (--activeAceJobs === 0) await finishJob('ace');
  }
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

/** Stop the instance Studio started itself, when Studio goes away (not waited on: it must not hold up closing). */
export function dispose() {
  if (!own.started) return;
  own.started = false;
  own.child = null;
  own.pid = null;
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
