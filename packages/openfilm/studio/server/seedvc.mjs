// @ts-check
/**
 * Seed-VC v2, the voice-conversion engine of a Seed-VC folder on this computer. It is not one of the library's
 * models: Studio starts it beside itself, asks it to turn one voice into another, and stops it again.
 *
 *   GET  /api/seedvc/status   where it is, whether it answers, whether the model is loaded
 *   POST /api/seedvc/start    the service started if it was not already, waiting for the model
 *   POST /api/seedvc/stop     only an instance Studio started itself is stopped
 *
 * **What it does**: Seed-VC v2 (github.com/Plachtaa/seed-vc) keeps the words and the performance of a recording and
 * gives it another person's voice, from a short reference sample. Unlike "换音色" (which reads the words again in a
 * new voice), the performance here is the original's.
 *
 * The weights are under GPL-3.0: every answer that names this engine (and the page) must say so. Errors are one line
 * in Chinese with what to do about it; the engine's own words stay in its log, never in a reply.
 *
 * The folder it lives in: `app/server/app.py` (the service), `seed-vc/` (its code), `checkpoints/` (its
 * weights), `runtime.json` (where its Python is).
 */
import { execFile, spawn } from 'node:child_process';
import { assignToEngineJob } from '../../src/job-guard/job-guard.mjs';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { readPrefs, writePrefs } from './prefs.mjs';
import { studioHome } from './projects.mjs';
import { portOpen } from './local-service-port.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';

/** Where Seed-VC is looked for when the person has not said where it is. */
const DEFAULT_FOLDERS = ['F:\\Seed-VC-V2.0'];
/** Seed-VC's own default port (VoiceLab has 7870; this one sits next to it). */
const DEFAULT_PORT = 7871;
/** The id the model list uses for it. */
export const SEEDVC_ID = 'seed_vc_v2';
/** Said wherever the engine is named. */
export const LICENSE = 'GPL-3.0（Seed-VC）';
/** The same licence as a code, for the places that show it in the reader's own language. */
export const LICENSE_CODE = 'gpl-3.0';
const STATUS_TIMEOUT_MS = 1500;
/** How many of the engine's last stderr lines are kept for a failure's message. */
const SAID_KEEP = 20;
/** @type {string[]} */
let saidLines = [];

/**
 * @typedef {{ folder: string, configured: boolean, running: boolean, ready: boolean, loading: boolean,
 *   message: string, port: number, error?: string, license: string }} SeedVcStatus
 */

/** The instance this Studio started, if it started one. */
const own = /** @type {{ pid: number | null, child: import('node:child_process').ChildProcess | null, error: string | null, stopping: boolean, idleTimer: NodeJS.Timeout | null }} */ ({ pid: null, child: null, error: null, stopping: false, idleTimer: null });

/**
 * Studio 自己拉起的 Seed-VC：最后一条变声做完这么久仍没再用到，就把它停掉。
 *
 * 变声模型常驻显存（读权重要几百 MB 到 1 GB 多），空载时最沉的那几 GB 就是它。
 */
const IDLE_STOP_MS = 10 * 60_000;

/** (Re)arm the idle stop: only an instance Studio started itself is ever stopped. */
function armIdleStop() {
  if (own.idleTimer) {
    clearTimeout(own.idleTimer);
    own.idleTimer = null;
  }
  if (!own.child || !own.pid) return;
  own.idleTimer = setTimeout(() => {
    own.idleTimer = null;
    logLine('idle ' + Math.round(IDLE_STOP_MS / 60_000) + ' min: stopping its own instance');
    void stopSeedvc().catch(() => {});
  }, IDLE_STOP_MS);
  own.idleTimer.unref?.();
}

/**
 * Whether a path is a Seed-VC folder: its service, its code and its own description of where its Python is.
 * @param {string} folder
 */
export function hasSeedVc(folder) {
  const file = (/** @type {string} */ p) => { try { return statSync(p).isFile(); } catch { return false; } };
  return file(join(folder, 'app', 'server', 'app.py'))
    && file(join(folder, 'seed-vc', 'inference_v2.py'))
    && file(join(folder, 'runtime.json'));
}

/**
 * What the folder says about itself: where its Python is, where its code is, where its weights are.
 * @param {string} folder
 * @returns {{ python: string, repo: string, pylibs: string, hfHome: string, hfHub: string }}
 */
function runtimeOf(folder) {
  /** @type {any} */
  let said = {};
  try { said = JSON.parse(readFileSync(join(folder, 'runtime.json'), 'utf8')); } catch { /* no manifest: fall back below */ }
  const root = folder;
  return {
    python: typeof said.python === 'string' && said.python ? said.python : join(root, 'python', 'python.exe'),
    repo: typeof said.repo === 'string' && said.repo ? said.repo : join(root, 'seed-vc'),
    pylibs: typeof said.pylibs === 'string' && said.pylibs ? said.pylibs : join(root, 'pylibs'),
    hfHome: typeof said.hfHome === 'string' && said.hfHome ? said.hfHome : join(root, 'hf'),
    hfHub: typeof said.hfHome === 'string' && said.hfHome ? join(said.hfHome, 'hub') : join(root, 'hf', 'hub'),
  };
}

/**
 * The folder Seed-VC is in as configured, else the first place it is actually found. @returns {string}
 */
export function seedvcFolder() {
  const prefs = readPrefs();
  if (typeof prefs.seedvcFolder === 'string' && prefs.seedvcFolder) return prefs.seedvcFolder;
  return DEFAULT_FOLDERS.find((folder) => hasSeedVc(folder)) ?? '';
}

/**
 * The folder the person chose for Seed-VC: an absolute path with the service and its code in it.
 * @param {unknown} raw
 * @returns {string} the folder kept
 */
export function setSeedvcFolder(raw) {
  const at = typeof raw === 'string' ? raw.trim() : '';
  if (!at || !isAbsolute(at)) {
    throw new LocalError('bad-request', '这个文件夹路径无效。', '选 Seed-VC 根目录这一层（里面有 app、seed-vc 与 runtime.json）。');
  }
  const folder = resolve(at);
  if (!hasSeedVc(folder)) {
    throw new LocalError('bad-request', '这个文件夹不是 Seed-VC：里面要有 app\\server\\app.py、seed-vc 与 runtime.json。', '选 Seed-VC-V2.0 这一层文件夹。');
  }
  writePrefs({ seedvcFolder: folder });
  return folder;
}

/** The port Seed-VC answers on: the person's, else 7871. */
export function seedvcPort() {
  const prefs = readPrefs();
  const port = Number(prefs.seedvcPort);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

/** Whether Seed-VC is on this computer. */
export function seedvcFound() {
  return hasSeedVc(seedvcFolder());
}

/** The last lines the engine wrote, as one line, for a failure's message. */
const tail = () => saidLines.slice(-3).join(' | ').slice(0, 400);

/** The engine's own words in Studio's log, never in a reply. @param {string} line */
function logLine(line) {
  try {
    const at = join(studioHome(), 'logs', 'seedvc.log');
    mkdirSync(dirname(at), { recursive: true });
    appendFileSync(at, new Date().toISOString() + ' ' + line + '\n');
  } catch { /* a log is not worth failing over */ }
}

/** Keep the last lines of what the engine said; the whole of it goes to the log. @param {string} text */
function keepSaid(text) {
  for (const line of String(text).split(/\r?\n/)) {
    const said = line.trim();
    if (!said) continue;
    saidLines = [...saidLines, said].slice(-SAID_KEEP);
    logLine(said);
  }
}

/** @param {number} port */
const base = (port) => `http://127.0.0.1:` + port;

/** @param {number} ms */
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * One JSON answer from the engine, or a throw (it did not answer in time, or not with JSON).
 * @param {string} path @param {number} port @param {number} [timeoutMs]
 */
async function probeJson(path, port, timeoutMs = STATUS_TIMEOUT_MS) {
  const res = await fetch(base(port) + path, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ` + res.status);
  return await res.json();
}

/**
 * Its own status, or null when nothing answers on that port.
 * @param {number} port
 */
async function liveStatus(port) {
  try {
    const said = await probeJson('/api/status', port);
    return said && typeof said === 'object' ? said : null;
  } catch { return null; }
}

/**
 * What the engine's own error means for the person, in one line with what to do: never its traceback.
 * @param {unknown} raw
 */
function humanStatusError(raw) {
  const said = typeof raw === 'string' ? raw : '';
  if (!said) return null;
  if (/out of memory|OutOfMemory|显存|内存/i.test(said)) return '显存或内存不够，Seed-VC 没能加载模型；关掉占显存的程序再试。';
  if (/cuda/i.test(said)) return '显卡（CUDA）不可用，Seed-VC 没能加载模型；更新显卡驱动后再试。';
  if (/address already in use|EADDRINUSE|端口|port/i.test(said)) return '端口被其它程序占用，Seed-VC 没法启动；换一个端口再试。';
  return 'Seed-VC 报告了一个错误；看它的日志，再试一次。';
}

/**
 * The state of the engine, as the page shows it.
 * @returns {Promise<SeedVcStatus>}
 */
export async function seedvcStatus() {
  const folder = seedvcFolder();
  const configured = hasSeedVc(folder);
  const port = seedvcPort();
  const live = await liveStatus(port);
  const running = Boolean(live);
  if (running) own.error = null;
  const ready = running && live?.loaded === true && live?.phase !== 'loading';
  const loading = running && !ready && (live?.phase === 'loading' || live?.phase === 'busy');
  const error = running ? humanStatusError(live?.error) : own.error;
  const message = error
    ?? (!configured ? '没有找到 Seed-VC 的目录；在 设置 → 服务 → 本机服务 里指定它的位置。'
      : loading ? '模型正在加载（第一次要读几个 GB 的权重，可能要一两分钟）…'
        : ready ? 'Seed-VC v2 已就绪。'
          : running ? 'Seed-VC 已启动，模型还没加载；变声时会自动加载。'
            : 'Seed-VC 没有运行；变声时会自动启动。');
  return { folder, configured, running, ready, loading, message, port, ...(error ? { error } : {}), license: LICENSE };
}

/**
 * The folder and its Python, or a clear reason why not.
 * @returns {{ folder: string, python: string, runtime: ReturnType<typeof runtimeOf> }}
 */
function mustFolder() {
  const folder = seedvcFolder();
  if (!folder || !hasSeedVc(folder)) {
    throw new LocalError('engine-missing', '这台电脑上还没有 Seed-VC。', '在 设置 → 服务 → 本机服务 里指定 Seed-VC 的位置，再试一次。');
  }
  const runtime = runtimeOf(folder);
  if (!existsSync(runtime.python)) {
    throw new LocalError('engine-missing', 'Seed-VC 里没有它的 Python。', '把完整的 Seed-VC 文件夹放回原处（含 python 与 seed-vc 两个目录）。');
  }
  return { folder, python: runtime.python, runtime };
}

/**
 * Spawn the engine in a process of its own (its own Python); its words go to Studio's log, and its last lines are
 * kept for the message a failure shows.
 * @param {string} folder @param {string} python @param {ReturnType<typeof runtimeOf>} runtime @param {number} port
 */
function spawnSidecar(folder, python, runtime, port) {
  const entry = join(folder, 'app', 'server', 'app.py');
  const logs = join(folder, 'app', 'logs');
  mkdirSync(logs, { recursive: true });
  own.stopping = false;
  own.error = null;
  saidLines = [];
  let child;
  try {
    child = spawn(python, [entry, '--port', String(port)], {
      cwd: folder,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONPATH: runtime.pylibs,
        HF_HOME: runtime.hfHome,
        HF_HUB_CACHE: runtime.hfHub,
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
        TOKENIZERS_PARALLELISM: 'false',
      },
    });
  } catch (e) {
    own.pid = null;
    own.child = null;
    own.error = `Seed-VC 没有启动（` + (e instanceof Error ? e.message : String(e)) + `）`;
    logLine('spawn failed: ' + own.error);
    return;
  }
  own.pid = child.pid ?? null;
  own.child = child;
  void assignToEngineJob(child);
  logLine('started ' + python + ' --port ' + port + ' (pid ' + (child.pid ?? '?') + ')');
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding('utf8');
    stream?.on('data', (chunk) => keepSaid(String(chunk)));
  }
  child.once('error', (e) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    own.error = `Seed-VC 没有启动（` + e.message + `）`;
    logLine('spawn failed: ' + e.message);
  });
  child.once('exit', (code) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    logLine('exited with ' + (code ?? 'unknown'));
    if (!own.stopping && code !== 0) {
      own.error = `Seed-VC 启动后立刻退出了（退出码 ` + (code ?? '未知') + `）` + (tail() ? `：` + tail() : ``);
    }
  });
  child.unref();
  armIdleStop();
}

/**
 * Wait until the engine answers with its model loaded.
 * @param {number} port @param {number} waitMs @param {AbortSignal} [signal]
 */
async function waitReady(port, waitMs, signal) {
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (signal?.aborted) throw new LocalError('cancelled', '这次变声被停掉了。', '（不用做什么；可以再来一次。）');
    const live = await liveStatus(port);
    if (live) {
      own.error = null;
      if (live.loaded === true) return true;
      if (live.phase === 'error') {
        throw new LocalError('engine-failed', 'Seed-VC 没有加载成功。', '看它的日志（app\\logs），重启后再试。');
      }
    }
    await sleep(800);
  }
  return false;
}

/**
 * Start the engine if it is not already answering, and wait for its model.
 * @param {{ waitMs?: number }} [options]
 */
export async function startSeedvc({ waitMs = 300_000 } = {}) {
  const port = seedvcPort();
  if (!(await liveStatus(port))) {
    const { folder, python, runtime } = mustFolder();
    if (await portOpen(port)) {
      throw new LocalError('port-busy', `端口 ` + port + ` 已被其它程序占用，Seed-VC 没法启动。`, '关掉占用该端口的程序，或换一个端口。');
    }
    spawnSidecar(folder, python, runtime, port);
  }
  const ready = await waitReady(port, waitMs);
  if (!ready && !(await liveStatus(port))) {
    throw new LocalError('engine-missing', `Seed-VC 在 ` + Math.round(waitMs / 1000) + ` 秒内没有回应。`, '检查它的目录、显卡驱动与内存，再试一次。');
  }
  return { ok: true, ...(await seedvcStatus()) };
}

/**
 * Stop the instance Studio started itself. An instance the person started is left alone.
 */
export async function stopSeedvc() {
  const port = seedvcPort();
  const live = await liveStatus(port);
  const child = own.child;
  const pid = own.pid;
  if (own.idleTimer) {
    clearTimeout(own.idleTimer);
    own.idleTimer = null;
  }
  if (!child || !pid) return { ok: true, stopped: false, external: Boolean(live), status: await seedvcStatus() };
  own.stopping = true;
  if (process.platform === 'win32') {
    await new Promise((done) => execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => done(undefined)));
  } else {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  own.pid = null;
  own.child = null;
  return { ok: true, stopped: true, ...(live ? { wasRunning: true } : {}), status: await seedvcStatus() };
}

/**
 * Make sure the engine is up with its model loaded, waiting for it within a total budget.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 */
export async function ensureSeedvc({ timeoutMs = 300_000, signal } = {}) {
  const port = seedvcPort();
  if (!(await liveStatus(port))) {
    const { folder, python, runtime } = mustFolder();
    if (await portOpen(port)) {
      throw new LocalError('port-busy', `端口 ` + port + ` 已被其它程序占用，Seed-VC 没法启动。`, '关掉占用该端口的程序，或换一个端口。');
    }
    spawnSidecar(folder, python, runtime, port);
  }
  if (!(await waitReady(port, timeoutMs, signal))) {
    throw new LocalError('timeout', `Seed-VC 在 ` + Math.round(timeoutMs / 1000) + ` 秒内没有加载完。`, '第一次加载要读几个 GB 的权重，等它加载完再试。');
  }
  return { port };
}

/**
 * Turn one voice into another: the words and the performance stay, the voice becomes the reference's.
 * @param {{ source: string, target: string, out: string, strength?: number, signal?: AbortSignal, timeoutMs?: number }} asked
 * @returns {Promise<{ path: string, duration: number | null, seconds: number | null }>}
 */
export async function seedvcConvert({ source, target, out, strength = 0.7, signal, timeoutMs = 600_000 }) {
  const { folder } = mustFolder();
  await ensureSeedvc({ timeoutMs, signal });
  const port = seedvcPort();
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(base(port) + '/api/convert', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source, target, out, strength, steps: 30 }),
    });
    const said = await res.json().catch(() => ({}));
    if (!res.ok) {
      const why = typeof said?.error === 'string' ? said.error : ('HTTP ' + res.status);
      throw new LocalError('engine-failed', 'Seed-VC 没能做出声音。', '看它的日志（app\\logs），换一段干净的样本再试。', { detail: why });
    }
    return { path: String(said?.path ?? out), duration: Number(said?.duration) || null, seconds: Number(said?.seconds) || null };
  } catch (e) {
    if (e instanceof LocalError) throw e;
    if (signal?.aborted) throw new LocalError('cancelled', '这次变声被停掉了。', '（不用做什么；可以再来一次。）');
    throw new LocalError('engine-failed', 'Seed-VC 没能做出声音。', '看它的日志（app\\logs），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** Stop the instance Studio started itself, when Studio goes away. */
export function dispose() {
  const child = own.child;
  const pid = own.pid;
  own.stopping = true;
  own.child = null;
  own.pid = null;
  if (own.idleTimer) {
    clearTimeout(own.idleTimer);
    own.idleTimer = null;
  }
  if (!child || !pid) return;
  logLine('stopping pid ' + pid + ' with Studio');
  try { child.kill(); } catch { /* already gone */ }
}

/** Failures as the API answers them: one line in Chinese and what to do, never the engine's python traceback. */
const STATUS = /** @type {Record<string, number>} */ ({
  'engine-missing': 424, 'python-missing': 424, 'port-busy': 424, 'engine-failed': 500,
  'out-of-memory': 424, 'timeout': 504, 'cancelled': 408, 'bad-request': 400,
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
export async function seedvcRoute(req, res, parts) {
  try {
    if (parts.length === 1 && parts[0] === 'status' && req.method === 'GET') return json(res, 200, await seedvcStatus());
    if (parts.length === 1 && parts[0] === 'start' && req.method === 'POST') return json(res, 200, await startSeedvc());
    if (parts.length === 1 && parts[0] === 'stop' && req.method === 'POST') return json(res, 200, await stopSeedvc());
    if (parts.length === 1 && parts[0] === 'folder' && req.method === 'PUT') {
      const body = await readJson(req);
      setSeedvcFolder(body?.path);
      return json(res, 200, await seedvcStatus());
    }
    throw new HttpError(404, 'no such thing');
  } catch (e) {
    throw answer(e);
  }
}
