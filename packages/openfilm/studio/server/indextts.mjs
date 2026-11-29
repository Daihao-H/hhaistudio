// @ts-check
/**
 * IndexTTS 2, the speech engine of an IndexTTS folder on this computer. It is not one of the library's models: Studio
 * starts the service beside itself, asks it for speech over HTTP (src/local-engines.mjs), and stops it again — and never
 * starts Python itself unless the person asks for speech or presses Start.
 *
 *   GET  /api/local-indextts/status   where it is, whether it answers, whether the model is loaded
 *   POST /api/local-indextts/start    the service started if it was not already, waiting for it to answer (180 s at most)
 *   POST /api/local-indextts/stop     the service stopped by its own stop_server.bat (which only kills its server.py)
 *   PUT  /api/local-indextts/folder   the folder the person chose
 *
 * The folder is found like Breeze's VoiceLab (breeze.mjs): what the person chose, then `HHAI_INDEXTTS_DIR`, then the
 * old default only while it is still there, then a scan of the model roots — the install is often moved between drives
 * and folders. Errors are one line in Chinese with what to do about it; the service's own words stay in its log
 * (`logs/server_bg.log`), never in a reply.
 *
 * Nothing is spawned inside this module's load: the computer it runs on may have no IndexTTS at all, and Studio's own
 * server must start the same with or without it.
 */
import { execFile, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { studioHome } from './projects.mjs';
import { detectService, indexttsManifest } from './service-manifests.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';
import { forgetHealth } from '../../src/local-engines.mjs';

/** Where IndexTTS 2 used to be installed on the computer this was built for: used only while it is still there. */
const LEGACY_FOLDER = 'F:\\HHMXK\\HHMX\\TTS\\IndexTTS2.0_v4';
/** The service's own default port (start_server.bat's). */
const DEFAULT_PORT = 7860;
/** The id the model list uses for it (src/local-engines.mjs). */
export const INDEXXTS_ID = 'indextts2';
/** Said wherever the engine is named. */
export const LICENSE = 'bilibili 模型使用许可（IndexTTS 2）';
const STATUS_TIMEOUT_MS = 1500;

/** The instance this Studio started, if it started one. */
const own = /** @type {{ pid: number | null, child: import('node:child_process').ChildProcess | null, error: string | null }} */ ({ pid: null, child: null, error: null });

/** @typedef {{ folder: string, configured: boolean, running: boolean, ready: boolean, loading: boolean,
 *   progress: number | null, message: string, port: number, error?: string, license: string }} IndexTtsStatus */

/** Whether a path is an IndexTTS folder: its server script and the launcher. The pack's own manifest names the same
 *  two files (`BUILD_INFO.json`); a launchable folder still needs both, so a manifest never lowers that bar.
 *  @param {string} folder */
function hasIndextts(folder) {
  const file = (/** @type {string} */ p) => { try { return statSync(p).isFile(); } catch { return false; } };
  const manifest = indexttsManifest(folder);
  return detectService(folder) === 'indextts2'
    && file(join(folder, manifest?.entry ?? 'server.py'))
    && file(join(folder, manifest?.launcher ?? 'start_server.bat'));
}

/** The folders an IndexTTS may be in when the person has not said where it is: the TTS weights root and its children,
 *  the model root one level down (`HHMX\TTS\IndexTTS2.0_v4`), the old default's parents, and the home folder.
 *  @returns {string[]} */
function indexttsCandidates() {
  const prefs = readPrefs();
  const tts = prefs.modelFoldersByKind?.tts;
  /** Three levels from a model root (`F:\HHMXK` -> `HHMX` -> `TTS` -> `IndexTTS2.0_v4`), one from the home folder. */
  /** @type {{ root: string, depth: number }[]} */
  const roots = [
    ...(tts?.root ? [{ root: tts.root, depth: 3 }] : []),
    ...(tts?.folders ?? []).map((root) => ({ root, depth: 3 })),
    ...(prefs.modelRoot ? [{ root: prefs.modelRoot, depth: 3 }] : []),
    { root: dirname(LEGACY_FOLDER), depth: 2 },
    { root: dirname(dirname(LEGACY_FOLDER)), depth: 3 },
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

/** The folder IndexTTS is in as configured, else the first place it is actually found. @returns {string} */
export function indexttsFolder() {
  const prefs = readPrefs();
  /* a folder the person gave is the answer whether or not it is right (status says whether it was found): falling back
     to somewhere else behind their back would start a different IndexTTS than the one they pointed at */
  if (typeof prefs.indexttsFolder === 'string' && prefs.indexttsFolder) return prefs.indexttsFolder;
  const env = typeof process.env.HHAI_INDEXTTS_DIR === 'string' ? process.env.HHAI_INDEXTTS_DIR : '';
  if (env && hasIndextts(env)) return env;
  if (hasIndextts(LEGACY_FOLDER)) return LEGACY_FOLDER;
  return indexttsCandidates().find((folder) => hasIndextts(folder)) ?? '';
}

/** Whether IndexTTS is on this computer (its server script and launcher). */
export function indexttsFound() {
  return hasIndextts(indexttsFolder());
}

/** IndexTTS 2 as the voice engine list says it: a service of its own, offered like Breeze's VoiceLab, so the person can
 *  choose it in the workbench and it is started and loaded on the first run. Its pack's manifest gives the version and
 *  the precision `model_config.json` asks for; without one, only its name is known. */
export function indexttsEngine() {
  const folder = indexttsFolder();
  const found = hasIndextts(folder);
  const manifest = indexttsManifest(folder);
  const bits = [manifest?.version, manifest?.precision ? `(${manifest.precision})` : ''].filter(Boolean).join(' ');
  const suffix = manifest && bits ? ` · ${bits}` : '';
  return {
    id: INDEXXTS_ID,
    name: `IndexTTS 2${suffix}`,
    engine: 'indextts2',
    by: 'bilibili',
    kinds: ['tts', 'clon'],
    installed: found,
    on: found,
    available: found,
    license: LICENSE,
    ...(manifest?.version ? { version: manifest.version } : {}),
    ...(manifest?.precision ? { precision: manifest.precision } : {}),
    ...(found ? {} : { code: 'engine-missing', reason: '没有找到 IndexTTS 2 的目录；在 设置 → 服务 → 本机服务 里指定它的位置。' }),
  };
}

/** The service's address: the person's `HHAI_INDEXTTS_URL`, else 127.0.0.1:7860 (the same as src/local-engines.mjs). */
function indexttsBase() {
  const env = String(process.env.HHAI_INDEXTTS_URL || '').trim();
  return (env || `http://127.0.0.1:${DEFAULT_PORT}`).replace(/\/+$/, '');
}

/** The port it answers on, taken from the same address the engine generation uses. */
export function indexttsPort() {
  try {
    const port = Number(new URL(indexttsBase()).port);
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
  } catch { return DEFAULT_PORT; }
}

/** IndexTTS's words in Studio's own log (`~/.hhai-studio/logs/indextts.log`), never in a reply. @param {string} line */
function logLine(line) {
  try {
    const at = join(studioHome(), 'logs', 'indextts.log');
    mkdirSync(dirname(at), { recursive: true });
    appendFileSync(at, `${new Date().toISOString()} ${line}\n`);
  } catch { /* a log is not worth failing over */ }
}

/** The last lines of the service's own log, as one line, for a failure's message. @param {string} folder */
function tailOf(folder) {
  try {
    const said = readFileSync(join(folder, 'logs', 'server_bg.log'), 'utf8');
    return said.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 400);
  } catch { return ''; }
}

/** @param {number} ms */
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * The service's own answer to "are you there, and is your model in?".
 * @param {number} [timeoutMs]
 * @returns {Promise<{ up: boolean, loaded: boolean }>}
 */
async function live(timeoutMs = STATUS_TIMEOUT_MS) {
  try {
    const res = await fetch(`${indexttsBase()}/api/v1/health`, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
    if (!res.ok) return { up: false, loaded: false };
    const said = /** @type {{ model_loaded?: unknown }} */ (await res.json().catch(() => ({})));
    return { up: true, loaded: said?.model_loaded !== false };
  } catch {
    return { up: false, loaded: false };
  }
}

/**
 * Whether something listens on a port: a service that is not IndexTTS would make the start fail otherwise.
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
 * The state of the service, as the page shows it.
 * @returns {Promise<IndexTtsStatus>}
 */
export async function indexttsStatus() {
  const folder = indexttsFolder();
  const configured = hasIndextts(folder);
  const port = indexttsPort();
  const now = await live();
  const running = now.up;
  if (running) own.error = null;
  const ready = running && now.loaded;
  const loading = running && !ready;
  const error = running ? undefined : own.error ?? undefined;
  const message = error
    ?? (running
      ? (ready ? 'IndexTTS 2 已就绪。' : 'IndexTTS 2 已启动，模型还没加载；生成时会自动加载。')
      : configured ? 'IndexTTS 2 没有运行；生成时会自动启动。'
        : '没有找到 IndexTTS 2 的目录（里面有 server.py 与 start_server.bat）；在 设置 → 服务 → 本机服务 里指定它的位置。');
  return { folder, configured, running, ready, loading, progress: null, message, port, ...(error ? { error } : {}), license: LICENSE };
}

/** The folder and its launcher, or why not. @returns {string} */
function mustFolder() {
  const folder = indexttsFolder();
  if (!hasIndextts(folder)) {
    throw new LocalError('indextts-missing', '没有找到 IndexTTS 2 的目录。', '在 设置 → 服务 → 本机服务 里填写 IndexTTS 2 文件夹（里面有 server.py 与 start_server.bat）。');
  }
  return folder;
}

/**
 * Spawn the service through its own launcher, in a process of its own; its words go to its own log
 * (`logs/server_bg.log`), and the browser it would open is skipped.
 * @param {string} folder @param {number} port
 */
function spawnSidecar(folder, port) {
  own.error = null;
  const launcher = indexttsManifest(folder)?.launcher ?? 'start_server.bat';
  let child;
  try {
    child = spawn('cmd.exe', ['/c', launcher, String(port)], {
      cwd: folder,
      windowsHide: true,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, INDEXTTS_NO_BROWSER: '1' },
    });
  } catch (e) {
    /* an .bat that cannot be launched throws here rather than answering with an error */
    own.pid = null;
    own.child = null;
    own.error = `IndexTTS 2 没有启动（${e instanceof Error ? e.message : String(e)}）；看它的日志（logs\\last_error.txt）。`;
    logLine(`spawn failed: ${own.error}`);
    return;
  }
  own.pid = child.pid ?? null;
  own.child = child;
  logLine(`started start_server.bat ${port} (pid ${child.pid ?? '?'}) in ${folder}`);
  child.once('error', (e) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    own.error = `IndexTTS 2 没有启动（${e.message}）；看它的日志（logs\\last_error.txt）。`;
    logLine(`spawn failed: ${e.message}`);
  });
  child.once('exit', (code) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    logLine(`launcher exited with ${code ?? 'unknown'}`);
  });
  /* not kept alive by this handle: the service outlives an idle event loop, and Studio ends it in dispose */
  child.unref();
}

/**
 * Wait until the service answers (not until its model is loaded: that is watched through indexttsStatus).
 * @param {number} waitMs @param {AbortSignal} [signal] @returns {Promise<boolean>}
 */
async function waitUp(waitMs, signal) {
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (signal?.aborted) throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
    if (own.error) throw new LocalError('engine-missing', own.error, '检查 IndexTTS 2 的目录、Python 运行环境与显卡驱动，或重启它后再试。');
    if ((await live()).up) { own.error = null; return true; }
    await sleep(800);
  }
  return false;
}

/**
 * Ask the service to load its model. The request blocks until the load ends, so it is not waited on here: the page
 * follows it through `/status` (`model_loaded`), and `ensureIndextts` waits for it before a run.
 */
function askLoad() {
  void fetch(`${indexttsBase()}/api/v1/model/load`, { method: 'POST', signal: AbortSignal.timeout(900_000) })
    .then(async (res) => {
      const said = /** @type {{ ok?: unknown, error?: unknown } | null} */ (await res.json().catch(() => null));
      if (said?.ok === false) {
        const first = typeof said.error === 'string' ? said.error.split(/\r?\n/)[0].slice(0, 200) : '';
        own.error = `IndexTTS 2 没有加载成功${first ? `：${first}` : ''}；看它的日志（logs\\last_error.txt）。`;
        logLine(`load failed: ${own.error}`);
      }
    })
    .catch(() => { /* still loading, or the service went away: /status says it */ });
}

/**
 * Start the service if it is not already answering, ask it to load its model, and come back at once: the load itself
 * is followed through `/status` (180 s at most for the service to answer; an instance already answering is reused).
 * @param {{ waitMs?: number }} [options]
 * @returns {Promise<IndexTtsStatus & { ok: true }>}
 */
export async function startIndextts({ waitMs = 180_000 } = {}) {
  const port = indexttsPort();
  let folder = indexttsFolder();
  const now = await live();
  if (!now.up) {
    folder = mustFolder();
    if (await portOpen(port)) {
      throw new LocalError('port-busy', `端口 ${port} 已被其它程序占用，IndexTTS 2 没法启动。`, '关掉占用该端口的程序，或用它自己的 start_server.bat 换一个端口启动。');
    }
    spawnSidecar(folder, port);
    if (!(await waitUp(waitMs))) {
      const tail = tailOf(folder);
      throw new LocalError('engine-missing', `IndexTTS 2 在 ${Math.round(waitMs / 1000)} 秒内没有回应。${tail ? ` ${tail}` : ''}`, '检查 IndexTTS 2 的目录、Python 运行环境与显卡驱动，或重启它后再试。');
    }
  }
  if (!(await live()).loaded) askLoad();
  forgetHealth();
  return { ok: true, ...(await indexttsStatus()) };
}

/**
 * Make sure the service is up, and — unless `load` is false — its model loaded, waiting within a total budget.
 * A run calls this before it asks for speech, so the person does not have to start it by hand.
 * @param {{ timeoutMs?: number, signal?: AbortSignal, load?: boolean }} [options]
 * @returns {Promise<{ port: number, folder: string }>}
 */
export async function ensureIndextts({ timeoutMs = 600_000, signal, load = true } = {}) {
  const folder = mustFolder();
  const port = indexttsPort();
  let now = await live();
  if (!now.up) {
    if (await portOpen(port)) {
      throw new LocalError('port-busy', `端口 ${port} 已被其它程序占用，IndexTTS 2 没法启动。`, '关掉占用该端口的程序，或用它自己的 start_server.bat 换一个端口启动。');
    }
    spawnSidecar(folder, port);
    if (!(await waitUp(Math.min(timeoutMs, 120_000), signal))) {
      const tail = tailOf(folder);
      throw new LocalError('engine-missing', `IndexTTS 2 在 120 秒内没有回应。${tail ? ` ${tail}` : ''}`, '检查 IndexTTS 2 的目录、Python 运行环境与显卡驱动，或重启它后再试。');
    }
    now = await live();
  }
  if (!load) return { port, folder };
  if (!now.loaded) askLoad();
  const until = Date.now() + timeoutMs;
  while (!now.loaded) {
    if (signal?.aborted) throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
    if (own.error) throw new LocalError('engine-missing', own.error, '看它的日志（logs\\last_error.txt），处理后再试。');
    if (Date.now() > until) {
      throw new LocalError('timeout', `IndexTTS 2 的模型在 ${Math.round(timeoutMs / 1000)} 秒内没有加载完。`, '第一次加载最慢（大模型 6–15 分钟）；在 设置 → 服务 → 本机服务 里看它加载完，再试一次。');
    }
    await sleep(1000);
    now = await live();
  }
  forgetHealth();
  return { port, folder };
}

/**
 * Stop the service through its own stop_server.bat (which refuses to kill anything that is not its server.py, so a
 * copy the person started is safe to stop here too).
 */
export async function stopIndextts() {
  const folder = indexttsFolder();
  const port = indexttsPort();
  const before = await live();
  if (!before.up) {
    own.child = null;
    own.pid = null;
    return { ok: true, stopped: false, status: await indexttsStatus() };
  }
  if (!existsSync(join(folder, 'stop_server.bat'))) {
    throw new LocalError('indextts-missing', '没有找到 IndexTTS 2 的目录，没法停止它的服务。', '在 设置 → 服务 → 本机服务 里指定它的位置，或用它自己的 stop_server.bat 停止。');
  }
  await new Promise((done) => {
    execFile('cmd.exe', ['/c', 'stop_server.bat', String(port)], { cwd: folder, windowsHide: true, timeout: 15_000 }, () => done(undefined));
  });
  own.child = null;
  own.pid = null;
  own.error = null;
  const after = await live();
  forgetHealth();
  return { ok: true, stopped: !after.up, status: await indexttsStatus() };
}

/**
 * The folder the person chose for IndexTTS 2: an absolute path with server.py and start_server.bat in it.
 * @param {unknown} raw
 * @returns {string} the folder kept
 */
export function setIndexttsFolder(raw) {
  const at = typeof raw === 'string' ? raw.trim() : '';
  if (!at || !isAbsolute(at)) {
    throw new LocalError('bad-request', '这个文件夹路径无效。', '选 IndexTTS 2 的根目录这一层（里面有 server.py 与 start_server.bat）。');
  }
  const folder = resolve(at);
  if (!hasIndextts(folder)) {
    throw new LocalError('bad-request', '这个文件夹不是 IndexTTS 2：里面要有 server.py 与 start_server.bat。', '选 IndexTTS2.0_v4 这一层文件夹。');
  }
  writePrefs({ indexttsFolder: folder });
  return folder;
}

/** Stop the instance Studio started itself, when Studio goes away (not waited on: it must not hold up closing). */
export function dispose() {
  const child = own.child;
  const folder = indexttsFolder();
  own.child = null;
  own.pid = null;
  if (!child) return;
  if (!existsSync(join(folder, 'stop_server.bat'))) return;
  logLine(`stopping with Studio (port ${indexttsPort()})`);
  try {
    const bat = spawn('cmd.exe', ['/c', 'stop_server.bat', String(indexttsPort())], {
      cwd: folder, windowsHide: true, detached: true, stdio: 'ignore',
    });
    bat.unref();
  } catch { /* already gone */ }
}

/** Failures as the API answers them: one line in Chinese and what to do, never the service's python traceback. */
const STATUS = /** @type {Record<string, number>} */ ({
  'indextts-missing': 424, 'port-busy': 424, 'engine-failed': 500, 'engine-missing': 424,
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
export async function indexttsRoute(req, res, parts) {
  try {
    if (parts.length === 1 && parts[0] === 'status' && req.method === 'GET') return json(res, 200, await indexttsStatus());
    if (parts.length === 1 && parts[0] === 'start' && req.method === 'POST') return json(res, 200, await startIndextts());
    if (parts.length === 1 && parts[0] === 'stop' && req.method === 'POST') return json(res, 200, await stopIndextts());
    if (parts.length === 1 && parts[0] === 'folder' && req.method === 'PUT') {
      const body = await readJson(req);
      setIndexttsFolder(body?.path);
      return json(res, 200, await indexttsStatus());
    }
    throw new HttpError(404, 'no such thing');
  } catch (e) {
    throw answer(e);
  }
}
