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
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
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

/** Whether a path is an ACE Music folder: its program and the `models` folder it is given. @param {string} folder */
export function hasAceMusic(folder) {
  if (!folder) return false;
  try {
    return Boolean(aceMusicExe(folder)) && statSync(join(folder, 'models')).isDirectory();
  } catch { return false; }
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

/** The port this Studio will talk to: `HHAI_ACEMUSIC_URL`, else what the service wrote down, else its default. */
export function aceMusicPort() {
  const env = String(process.env.HHAI_ACEMUSIC_URL || '').trim();
  if (env) {
    try {
      const p = Number(new URL(env).port);
      if (Number.isInteger(p) && p > 0 && p < 65536) return p;
    } catch { /* not an address: fall through */ }
  }
  return serviceJsonPort() ?? DEFAULT_PORT;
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

/**
 * Whether something listens on a port, so that a refusal is said before a spawn rather than after it.
 * @param {number} port @returns {Promise<boolean>}
 */
function portOpen(port) {
  return new Promise((done) => {
    let settled = false;
    const finish = (/** @type {boolean} */ open) => { if (settled) return; settled = true; socket.destroy(); done(open); };
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(400, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/**
 * The service's answer to "are you there, and is your model ready?", asked over the ports worth trying.
 * @returns {Promise<{ up: boolean, ready: boolean, readiness: string, port: number }>}
 */
export async function aceMusicHealth() {
  for (const port of portsToTry(aceMusicPort())) {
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
      ? (ready ? 'ACE Music V1 Flash 已就绪。' : `ACE Music V1 Flash 已启动，模型还没就绪（${now.readiness}）；生成时会等它。`)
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
export const SERVICE_BACKEND_ARGS = ['--backend', 'pytorch', '--lm-backend', 'transformers', '--lm-device', 'cuda', '--audio-device', 'cuda'];

/**
 * The environment the service is started with: no auto-config (it would rewrite a runtime that may have been built by
 * hand), and the low-VRAM profile the 12 GB card of this build needs.
 */
export const SERVICE_ENV = { ACEMUSIC_AUTO_CONFIG: '0', ACEMUSIC_LOW_VRAM: '1' };

/**
 * The command that starts the service, as the CLI's own words (docs/API.md, `acemusic service start --help`), with the
 * backend this build was measured on: `--backend pytorch --lm-backend transformers` (the vLLM / int8 one needs another
 * 232 MB wheel and is not this round), both halves on the GPU.
 *
 * `--staged` is never passed: on this machine it unloads the LM to reload a worker and that worker dies at once (exit
 * code 5), so the song simply fails. The default streaming path is the one that works.
 * @param {string} folder @param {string} outDir
 * @returns {string[]}
 */
export function serviceStartArgs(folder, outDir) {
  return ['service', 'start', '--models', join(folder, 'models'), '--out', outDir, ...SERVICE_BACKEND_ARGS, '--json'];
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
      env: { ...process.env, ...SERVICE_ENV },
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
 * @returns {Promise<{ ok: true, stopped: boolean, status: AceMusicStatus }>}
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
 * @param {unknown} caption @param {{ lyrics?: unknown, duration?: unknown, maxDuration?: unknown, seed?: unknown, abc?: unknown, music?: unknown }} [opts]
 * @returns {{ caption: string, lyrics?: string, duration?: number, max_duration?: number, seed?: number, abc?: boolean, music?: boolean }}
 */
export function buildSessionBody(caption, opts = {}) {
  const said = typeof caption === 'string' ? caption.trim() : '';
  if (!said) throw new LocalError('bad-request', '音乐生成需要一句描述（caption）。', '写一句想要的风格、乐器与情绪，再试一次。');
  /** @type {{ caption: string, lyrics?: string, duration?: number, max_duration?: number, seed?: number, abc?: boolean, music?: boolean }} */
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
 * One song, made by the service and written to `opts.out`: a session is created, its events are polled until it is
 * complete, and its flac is downloaded. Progress (0–1) is reported from `audio.end / 48000 / metadata.duration`.
 *
 * A service that is not ready is started and waited for (`ensure`); `readiness != ready` answers 503 and is a
 * `LocalError('engine-not-ready')`, not a bad request.
 * @param {unknown} caption
 * @param {{ lyrics?: unknown, duration?: unknown, maxDuration?: unknown, seed?: unknown, abc?: unknown, music?: unknown,
 *   out?: string, ensure?: boolean, waitMs?: number, timeoutMs?: number }} [opts]
 * @param {(ratio: number, note?: string) => void} [onProgress]
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ path: string, duration: number | null, id: string }>}
 */
export async function generate(caption, opts = {}, onProgress = () => {}, signal) {
  const body = buildSessionBody(caption, opts);
  if (opts.ensure !== false) {
    const now = await aceMusicHealth();
    if (!now.ready) await startAceMusic({ waitMs: opts.waitMs ?? START_BUDGET_MS, signal });
  }
  const now = await aceMusicHealth();
  if (!now.up) {
    throw new LocalError('engine-missing', 'ACE Music V1 Flash 的服务没有回答。', '确认它已启动（设置 → 服务 → 本机服务 → ACE Music V1 Flash），再试一次。');
  }
  if (!now.ready) {
    throw new LocalError('engine-not-ready', `ACE Music V1 Flash 还没就绪（${now.readiness}）。`, '等它就绪后再试；首次启动要联网自举约 2.2 GB。');
  }
  const port = now.port;

  let created;
  try {
    created = await fetch(`${base(port)}/api/sessions`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new LocalError('engine-missing', '没有连上 ACE Music V1 Flash 服务。', '确认它已启动（设置 → 服务 → 本机服务），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
  }
  if (!created.ok) {
    const said = await created.text().catch(() => '');
    throw readinessError(created.status, said) ?? refusal(created.status, said);
  }
  const started = /** @type {{ id?: unknown, options?: { duration?: unknown } }} */ (await created.json().catch(() => ({})));
  const id = typeof started?.id === 'string' ? started.id : '';
  if (!id) throw new LocalError('engine-failed', 'ACE Music V1 Flash 没有说这首曲子的编号。', '看它的日志（~/.hhai-studio/logs/ace-music.log），再试一次。');
  const wanted = Number(started?.options?.duration);
  const target = Number.isFinite(wanted) && wanted > 0 ? wanted : (body.duration ?? null);

  const timeoutMs = opts.timeoutMs ?? Math.max(120_000, (target ?? 180) * 20_000);
  const until = Date.now() + timeoutMs;
  let since = 0;
  let lastEnd = 0;
  /** @type {string | null} */
  let failure = null;
  /** @type {string} */
  let status = 'running';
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
      const event = /** @type {{ seq?: unknown, event?: unknown, end?: unknown, message?: unknown, status?: unknown }} */ (one);
      if (Number.isInteger(event.seq) && /** @type {number} */ (event.seq) > since) since = /** @type {number} */ (event.seq);
      if (event.event === 'audio') {
        const at = Number(event.end);
        if (Number.isFinite(at) && at > lastEnd) lastEnd = at;
      }
      if (event.event === 'error' && typeof event.message === 'string') failure = event.message;
      if (event.event === 'status' && typeof event.status === 'string') status = event.status;
    }
    if (typeof page.status === 'string' && page.status) status = page.status;
    const seconds = lastEnd / SAMPLE_RATE;
    if (target && target > 0) onProgress(Math.min(1, seconds / target), `${seconds.toFixed(1)} / ${target.toFixed(0)} s`);
    if (status === 'complete') done = true;
    else if (status === 'failed') {
      throw new LocalError('engine-failed', `ACE Music V1 Flash 没有做出来${failure ? `：${failure}` : ''}。`, '把描述或时长改一下再试；显存不足时关掉占显存的程序。', { detail: failure ?? '' });
    } else if (status === 'stopped') {
      throw new LocalError('engine-failed', 'ACE Music V1 Flash 的这首曲子被停下了，只生成了一部分。', '重新生成一次；已经有音频的部分不会再补。', { detail: failure ?? '' });
    }
    if (!done) await sleep(POLL_MS);
  }

  let flac;
  try {
    flac = await fetch(`${base(port)}/api/sessions/${encodeURIComponent(id)}/flac`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (e) {
    throw new LocalError('engine-failed', 'ACE Music V1 Flash 做出了曲子，但音频没取回来。', '再试一次；看它的日志（~/.hhai-studio/logs/ace-music.log）。', { detail: e instanceof Error ? e.message : String(e) });
  }
  if (!flac.ok) {
    const said = await flac.text().catch(() => '');
    if (flac.status === 400) throw new LocalError('engine-failed', 'ACE Music 说这首曲子还没有音频。', '换一句描述或更长一点的时长，再生成一次。', { detail: said.slice(0, 240) });
    throw refusal(flac.status, said);
  }
  const bytes = Buffer.from(await flac.arrayBuffer());
  if (!bytes.length) throw new LocalError('engine-failed', 'ACE Music V1 Flash 没有返回音频。', '再试一次；看它的日志（~/.hhai-studio/logs/ace-music.log）。');
  const duration = lastEnd > 0 ? lastEnd / SAMPLE_RATE : null;
  const path = typeof opts.out === 'string' && opts.out ? opts.out : join(outDir(), `${id}.flac`);
  mkdirSync(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  /* keep the song id beside the file, and hand it back with it: a later retake / cover builds on this session.
     A record that cannot be written must not lose an otherwise finished song. */
  try {
    const record = songRecordPath(id);
    mkdirSync(dirname(record), { recursive: true });
    await writeFile(record, JSON.stringify({ id, path, duration, at: new Date().toISOString(), seed: body.seed ?? null }));
  } catch { /* the song is already on disk; the record is a convenience, not the result */ }
  onProgress(1, 'complete');
  return { path, duration, id };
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
});

/** @param {unknown} e */
function answer(e) {
  if (e instanceof HttpError) return e;
  const err = explain(e);
  return new HttpError(STATUS[err.code] ?? 500, err.message, { code: err.code, ...(err.action ? { action: err.action } : {}) });
}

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
    throw new HttpError(404, 'no such thing');
  } catch (e) {
    throw answer(e);
  }
}
