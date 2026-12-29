// @ts-check
/**
 * Breeze TTS 2, the voice engine of a VoiceLab folder on this computer (VoiceLab V3, a service of its own). It is not
 * one of the library's models: Studio starts it beside itself, asks it for speech, and stops it again — and never starts
 * Python itself unless the person asks for speech or presses Start.
 *
 *   GET  /api/breeze/status   where it is, whether it answers, whether the model is loaded, and how far the load is
 *   POST /api/breeze/start    the service started if it was not already, waiting for the model (900 s at most, the
 *                             same budget a first generation gets: a 7 GB load takes minutes)
 *   POST /api/breeze/stop     only an instance Studio started itself is stopped
 *   GET  /api/breeze/voices   the built-in voice designs, and VoiceLab's own presets when it answers
 *
 * The weights of Breeze TTS 2 are under a non-commercial licence: every answer that names this engine (and the page)
 * must say so. Errors are one line in Chinese with what to do about it; VoiceLab's own words stay in its log folder
 * (`app/logs`), never in a reply.
 *
 * Nothing is spawned inside this module's load: the computer it runs on may have no VoiceLab at all, and Studio's own
 * server must start the same with or without it.
 */
import { execFile, spawn } from 'node:child_process';
import { assignToEngineJob } from '../../src/job-guard/job-guard.mjs';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { rootsForKind, walkFolders } from './discover.mjs';
import { studioHome } from './projects.mjs';
import { breezeManifest } from './service-manifests.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';
import { claimEngine, finishJob } from './gpu-lease.mjs';
import { driverNoteForSaid, driverShortfallNote, nvidiaDriver } from './gpu-driver.mjs';

/** Where VoiceLab is looked for when the person has not said where it is. */
/** Where VoiceLab used to be installed on the computers this was built for: last candidates, used only if still there. */
const LEGACY_FOLDERS = ['F:\\HHMXK\\TTS\\BreezeTTS2_V3', 'F:\\HHMXK\\HHMX\\TTS\\BreezeTTS2_V3'];
/** VoiceLab's own default port. */
const DEFAULT_PORT = 7870;
/** The id the model list uses for it. */
export const BREEZE_ID = 'breeze_tts_2';
/** Said wherever the engine is named. */
export const LICENSE = '非商业（BreezeBlue 研究与非商业许可）';
/** The same licence as a code, for the places that show it in the reader's own language. */
export const LICENSE_CODE = 'non-commercial';
const PRESETS_TIMEOUT_MS = 1500;
const STATUS_TIMEOUT_MS = 1500;
/** How many of VoiceLab's last stderr lines are kept for a failure's message. */
const SAID_KEEP = 20;
/** @type {string[]} */
let saidLines = [];

/** @typedef {{ id: string, name: string, lang: 'zh' | 'en', instruction: string }} DesignVoice */
/** @typedef {{ id: string, name: string, lang: 'zh' | 'en' | 'clone', kind: 'design' | 'preset', instruction?: string }} Voice */
/**
 * @typedef {{ folder: string, configured: boolean, running: boolean, ready: boolean, loading: boolean,
 *   progress: number | null, message: string, port: number, error?: string, license: string }} BreezeStatus
 */
/**
 * @typedef {{ text: string, instruction?: string, presetId?: string, refAudio?: string, refText?: string,
 *   cfgScale?: number, seed?: number, port?: number, out?: string, signal?: AbortSignal, timeoutMs?: number }} Speech
 */

/** The instance this Studio started, if it started one. */
const own = /** @type {{ pid: number | null, child: import('node:child_process').ChildProcess | null, error: string | null, stopping: boolean, idleTimer: NodeJS.Timeout | null }} */ ({ pid: null, child: null, error: null, stopping: false, idleTimer: null });
/** 正在 Breeze 里跑着的语音请求数：显卡租约卸载器只在它为 0（模型热着但空闲）时停掉 Breeze 释放显存。 */
let activeSpeech = 0;
/** 上一次自己起的 VoiceLab 以非 0 退出是何时：同一个端口短时间里反复起（每个都 `[Errno 10048]`）只会刷日志、
 *  还会把先起来的那个挤掉。失败后这么久的再起请求先不复试，让状态里那句原因留得住。 */
const SPAWN_COOLDOWN_MS = 15_000;
let failedSpawnAt = 0;

/** 测试用的注入点：不起真进程也能验「同一个端口只起一次」（`spawn` 换成假的 ChildProcess）。 */
export const testHooks = /** @type {{ spawn?: typeof spawn }} */ ({});

/**
 * 还该不该再起一个新进程：自己的那个还在启动/运行（`own.child`）时不起；
 * 刚起失败过（端口被占、进程立刻退）时等一会儿再试。
 * @param {number} port
 */
function shouldSpawn(port) {
  if (own.child) return false;
  if (failedSpawnAt && Date.now() - failedSpawnAt < SPAWN_COOLDOWN_MS) {
    logLine(`not spawning again for ${port} yet: the last attempt failed ${Math.round((Date.now() - failedSpawnAt) / 1000)} s ago (${tail() || own.error || 'no reason kept'})`);
    return false;
  }
  return true;
}

/**
 * Studio 自己拉起的 VoiceLab：最后一段语音做完这么久仍没再用到，就把它停掉。
 *
 * 首次加载模型要读约 7 GB、常驻 4–5 GB 内存（还可能占着显存）；面板一挂载就自动启动，
 * 之后人走开它也不会自己退——空载时最沉的那几 GB 就是它。做成「用完一段时间就还给电脑」，
 * 下次生成时 ensureBreeze 再拉起来（模型是本地读盘，不需要重新下载）。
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
    logLine(`idle ${Math.round(IDLE_STOP_MS / 60_000)} min: stopping its own instance`);
    void stopBreeze().catch(() => {});
  }, IDLE_STOP_MS);
  own.idleTimer.unref?.();
}

/** Whether a path is a VoiceLab folder: its own Python and the service's script. The pack's manifest says where its
 *  entry script is (`portable.profile.json`); without one, the old layout (`app/server/app.py`) is the answer.
 *  @param {string} folder */
export function hasVoiceLab(folder) {
  const file = (/** @type {string} */ p) => { try { return statSync(p).isFile(); } catch { return false; } };
  const manifest = breezeManifest(folder);
  if (manifest) return file(manifest.python) && file(join(manifest.appDir, manifest.entry));
  return file(join(folder, 'python', 'python.exe')) && file(join(folder, 'app', 'server', 'app.py'));
}

/** The folders a VoiceLab may be in when the person has not said where it is: the TTS weights root and its
 *  `BreezeTTS*` children, the model root one level down (`HHMX\TTS\BreezeTTS2_V3`), and the old default's parents.
 *  The install is often moved between drives and folders, and the engine should still be found. The walking itself
 *  lives in discover.mjs — one copy for every engine. @returns {string[]} */
function voiceLabCandidates() {
  const prefs = readPrefs();
  /** Three levels from a model root (`F:\HHMXK` -> `HHMX` -> `TTS` -> `BreezeTTS2_V3`), one from the home folder. */
  /** @type {{ root: string, depth: number }[]} */
  const roots = [
    ...rootsForKind(prefs, 'tts', 3),
    ...LEGACY_FOLDERS.map((one) => ({ root: dirname(one), depth: 2 })),
    ...LEGACY_FOLDERS.map((one) => ({ root: dirname(dirname(one)), depth: 3 })),
    { root: homedir(), depth: 1 },
  ];
  /* 6000 folders is far more than a model root has; it is there so one bad root cannot hang the settings page */
  return walkFolders({ roots, maxDepth: 3, maxDirs: 6000 }).dirs;
}

/** The folder VoiceLab is in as configured, else the first place it is actually found. @returns {string} */
export function breezeFolder() {
  const prefs = readPrefs();
  /* a folder the person gave is the answer whether or not it is right (status says whether it was found): falling back
     to somewhere else behind their back would start a different VoiceLab than the one they pointed at */
  if (typeof prefs.breezeFolder === 'string' && prefs.breezeFolder) return prefs.breezeFolder;
  return [...LEGACY_FOLDERS, ...voiceLabCandidates()].find((folder) => hasVoiceLab(folder)) ?? '';
}

/** Whether VoiceLab is on this computer (both its Python and its service). */
export function breezeFound() {
  return hasVoiceLab(breezeFolder());
}

/** Breeze TTS 2 as the voice engine list says it (the workbench offers it like the other speech engines). The pack's
 *  own manifest gives its version and the dtype of the weights it holds; without one, only its name is known. */
export function breezeEngine() {
  const found = breezeFound();
  const manifest = breezeManifest(breezeFolder());
  const suffix = manifest
    ? ` · VoiceLab${manifest.version ? ` ${manifest.version}` : ''}${manifest.precision ? ` (${manifest.precision})` : ''}`
    : '';
  return {
    id: BREEZE_ID,
    name: `Breeze TTS 2${suffix}`,
    engine: 'breeze',
    by: 'BreezeBlue',
    kinds: ['tts', 'clon'],
    installed: found,
    on: found,
    available: found,
    license: LICENSE,
    ...(manifest?.version ? { version: manifest.version } : {}),
    ...(manifest?.precision ? { precision: manifest.precision } : {}),
    ...(found ? {} : { code: 'engine-missing', reason: '没有找到 Breeze TTS 2 的 VoiceLab 目录；在 设置 → 服务 → 本机服务 里指定它的位置。' }),
  };
}

/** The port VoiceLab answers on: the person's, else 7870. */
export function breezePort() {
  const port = Number(readPrefs().breezePort);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

/** The last lines VoiceLab wrote, as one line, for a failure's message. */
const tail = () => saidLines.slice(-3).join(' | ').slice(0, 400);

/** VoiceLab's words in Studio's own log (`~/.hhai-studio/logs/breeze.log`), never in a reply. @param {string} line */
function logLine(line) {
  try {
    const at = join(studioHome(), 'logs', 'breeze.log');
    mkdirSync(dirname(at), { recursive: true });
    appendFileSync(at, `${new Date().toISOString()} ${line}\n`);
  } catch { /* a log is not worth failing over */ }
}

/** Keep the last lines of what VoiceLab said; the whole of it goes to the log. @param {string} text */
function keepSaid(text) {
  for (const line of String(text).split(/\r?\n/)) {
    const said = line.trim();
    if (!said) continue;
    saidLines = [...saidLines, said].slice(-SAID_KEEP);
    logLine(said);
  }
}

/** @param {number} port */
const base = (port) => `http://127.0.0.1:${port}`;

/** @param {number} ms */
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * One JSON answer from VoiceLab, or a throw (it did not answer in time, or not with JSON).
 * @param {string} path @param {number} port @param {number} [timeoutMs]
 * @returns {Promise<any>}
 */
async function probeJson(path, port, timeoutMs = STATUS_TIMEOUT_MS) {
  const res = await fetch(`${base(port)}${path}`, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

/**
 * VoiceLab's own status, or null when nothing answers on that port.
 * @param {number} port @returns {Promise<any | null>}
 */
async function liveStatus(port) {
  try {
    const said = await probeJson('/api/status', port);
    return said && typeof said === 'object' ? said : null;
  } catch { return null; }
}

/**
 * Its generation progress: the ratio it reports (0–1), when it is doing something.
 * @param {number} port @param {boolean} ready @returns {Promise<number | null>}
 */
async function liveProgress(port, ready) {
  try {
    const said = await probeJson('/api/progress', port);
    const ratio = Number(said?.ratio);
    if (!Number.isFinite(ratio)) return null;
    const clamped = Math.min(1, Math.max(0, ratio));
    return said?.active === true || (!ready && clamped > 0) ? clamped : null;
  } catch { return null; }
}

import { portOpen } from './local-service-port.mjs';

/**
 * What VoiceLab's own error means for the person, in one line with what to do: never its traceback.
 * @param {unknown} raw @param {number} port
 */
function humanStatusError(raw, port) {
  const said = typeof raw === 'string' ? raw : '';
  if (!said) return null;
  if (/cuda/i.test(said)) return `显卡（CUDA）不可用，Breeze TTS 2 没能加载模型；在 VoiceLab 里把设备切到 CPU，或更新显卡驱动后再试。${driverShortfallNote(nvidiaDriver())}`;
  if (/out of memory|OutOfMemory|显存|内存/i.test(said)) return '显存或内存不够，Breeze TTS 2 没能加载模型；关掉占显存的程序再试（模型本身要约 10–17 GB 内存）。';
  if (/address already in use|EADDRINUSE|端口|port/i.test(said)) return `端口 ${port} 已被其它程序占用；关掉占用它的程序，或在 VoiceLab 里换一个端口。`;
  return 'Breeze TTS 2 报告了一个错误；看 VoiceLab 的日志（app\\logs），重启后再试。';
}

/**
 * A failure VoiceLab's status reports, as something to tell the person.
 * @param {any} live @param {number} port
 */
function statusFailure(live, port) {
  const said = typeof live?.error === 'string' ? live.error : '';
  if (/out of memory|OutOfMemory|显存|内存/i.test(said)) {
    return new LocalError('out-of-memory', '显存或内存不够，Breeze TTS 2 没能加载模型。', '关掉占显存的程序再试；模型加载本身要约 10–17 GB 内存。');
  }
  if (/cuda/i.test(said)) {
    return new LocalError('engine-failed', '显卡（CUDA）不可用，Breeze TTS 2 没能加载模型。', '在 VoiceLab 里把设备切到 CPU（会慢一些），或更新显卡驱动后重启。');
  }
  if (/address already in use|EADDRINUSE|端口|port/i.test(said)) {
    return new LocalError('port-busy', `端口 ${port} 已被其它程序占用。`, '关掉占用该端口的程序，或在 VoiceLab 里换一个端口。');
  }
  return new LocalError('engine-failed', 'Breeze TTS 2 没有加载成功。', '看 VoiceLab 的日志（app\\logs），重启后再试。');
}

/**
 * The state of the sidecar, as the page shows it.
 * @returns {Promise<BreezeStatus>}
 */
export async function breezeStatus() {
  const folder = breezeFolder();
  const configured = hasVoiceLab(folder);
  const port = breezePort();
  const live = await liveStatus(port);
  const running = Boolean(live);
  if (running) own.error = null;
  const ready = running && live?.loaded === true && live?.phase !== 'loading';
  const loading = running && !ready && (live?.phase === 'loading' || live?.busy === true);
  const progress = running ? await liveProgress(port, ready) : null;
  const error = running ? humanStatusError(live?.error, port) : own.error;
  const message = error
    ?? (!configured ? '没有找到 Breeze TTS 2 的 VoiceLab 目录；在 设置 → 服务 → 本机服务 里指定它的位置。'
      : loading ? (progress === null ? '模型正在加载（首次可能要数分钟，大模型 6–15 分钟，可继续等待）…' : `模型正在加载（首次可能要数分钟，大模型 6–15 分钟，可继续等待；${Math.round(progress * 100)}%）…`)
        : ready ? 'Breeze TTS 2 已就绪。'
          : running ? 'VoiceLab 已启动，模型还没加载；生成时会自动加载。'
            : 'VoiceLab 没有运行；生成时会自动启动。');
  return { folder, configured, running, ready, loading, progress, message, port, ...(error ? { error } : {}), license: LICENSE };
}

/** Ask VoiceLab to load its model; it answers 409 while loading, which is fine. The 5 s is only for the request that
 * starts the load — the load itself is watched through `/api/status` (breezeStatus), never timed out here.
 * @param {number} port */
async function askLoad(port) {
  try { await fetch(`${base(port)}/api/model/load`, { method: 'POST', signal: AbortSignal.timeout(5000) }); }
  catch { /* the wait loop asks again */ }
}

/**
 * Spawn VoiceLab in a process of its own (its own Python); its words go to Studio's log, and its last lines are kept
 * for the message a failure shows.
 * @param {string} folder @param {string} python @param {number} port
 */
function spawnSidecar(folder, python, port) {
  const manifest = breezeManifest(folder);
  const app = manifest?.appDir ?? join(folder, 'app');
  const entry = join(app, manifest?.entry ?? join('server', 'app.py'));
  const pythonPath = (manifest?.pythonPathDirs?.length ? manifest.pythonPathDirs : ['repo'])
    .map((dir) => join(app, dir)).join(delimiter);
  const logs = join(app, 'logs');
  mkdirSync(logs, { recursive: true });
  own.stopping = false;
  own.error = null;
  saidLines = [];
  let child;
  try {
    child = (testHooks.spawn ?? spawn)(python, [entry, '--host', '127.0.0.1', '--port', String(port)], {
      cwd: app,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONPATH: pythonPath,
        ...(manifest?.offlineVars ?? { HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', TOKENIZERS_PARALLELISM: 'false' }),
        BREEZE_LOG_DIR: logs,
      },
    });
  } catch (e) {
    /* an .exe that is no program throws here rather than answering with an error */
    own.pid = null;
    own.child = null;
    own.error = `Breeze TTS 2 没有启动（${e instanceof Error ? e.message : String(e)}）${tail() ? `：${tail()}` : ''}；看 VoiceLab 的日志（app\\logs）。`;
    logLine(`spawn failed: ${own.error}`);
    return;
  }
  own.pid = child.pid ?? null;
  own.child = child;
  void assignToEngineJob(child);
  logLine(`started ${python} --port ${port} (pid ${child.pid ?? '?'})`);
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding('utf8');
    stream?.on('data', (chunk) => keepSaid(String(chunk)));
  }
  child.once('error', (e) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    own.error = `Breeze TTS 2 没有启动（${e.message}）${tail() ? `：${tail()}` : ''}；看 VoiceLab 的日志（app\\logs）。`;
    logLine(`spawn failed: ${e.message}`);
  });
  child.once('exit', (code) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    logLine(`exited with ${code ?? 'unknown'}`);
    if (!own.stopping && code !== 0) {
      failedSpawnAt = Date.now();
      own.error = `Breeze TTS 2 启动后立刻退出了（退出码 ${code ?? '未知'}）${tail() ? `：${tail()}` : ''}；常见原因是端口 ${port} 被占用，或显存/内存不足。日志：app\\logs。${driverNoteForSaid(tail())}`;
    }
  });
  /* not kept alive by this handle: the service outlives an idle event loop, and Studio ends it in dispose */
  child.unref();
  armIdleStop();
}

/** Stop the instance Studio started itself, when Studio goes away. */
export function dispose() {
  const child = own.child;
  const pid = own.pid;
  own.stopping = true;
  own.child = null;
  own.pid = null;
  failedSpawnAt = 0;
  if (own.idleTimer) {
    clearTimeout(own.idleTimer);
    own.idleTimer = null;
  }
  if (!child || !pid) return;
  logLine(`stopping pid ${pid} with Studio`);
  try { child.kill(); } catch { /* already gone */ }
}

/**
 * The folder VoiceLab is in, and its Python — or why not.
 * @returns {{ folder: string, python: string }}
 */
function mustFolder() {
  const folder = breezeFolder();
  if (!existsSync(join(folder, 'app', 'server', 'app.py'))) {
    throw new LocalError('breeze-missing', '没有找到 Breeze TTS 2（VoiceLab）的目录。', '在 设置 → 服务 → 本机服务 里填写 VoiceLab 文件夹（里面有 python 和 app 两个文件夹）。');
  }
  const python = join(folder, 'python', 'python.exe');
  if (!existsSync(python)) {
    throw new LocalError('python-missing', 'VoiceLab 里没有 python\\python.exe。', '把完整的 VoiceLab 文件夹（python 与 app 两个子目录）放回原处。');
  }
  return { folder, python };
}

/**
 * The folder the person chose for VoiceLab: an absolute path with python\python.exe and app\server\app.py in it.
 * @param {unknown} raw
 * @returns {string} the folder kept
 */
export function setBreezeFolder(raw) {
  const at = typeof raw === 'string' ? raw.trim() : '';
  if (!at || !isAbsolute(at)) {
    throw new LocalError('bad-request', '这个文件夹路径无效。', '选 VoiceLab 根目录这一层（里面有 python 和 app 两个文件夹）。');
  }
  const folder = resolve(at);
  if (!hasVoiceLab(folder)) {
    throw new LocalError('bad-request', '这个文件夹不是 VoiceLab（Breeze TTS 2）：里面要有 python\\python.exe 与 app\\server\\app.py。', '选 BreezeTTS2_V3 这一层文件夹。');
  }
  writePrefs({ breezeFolder: folder });
  return folder;
}

/**
 * Wait until VoiceLab answers with its model loaded, asking it to load once it is up.
 * @param {number} port @param {number} waitMs @param {AbortSignal} [signal]
 * @returns {Promise<boolean>} whether it became loaded in time
 */
async function waitReady(port, waitMs, signal) {
  const until = Date.now() + waitMs;
  let asked = false;
  let live = await liveStatus(port);
  while (Date.now() < until) {
    if (signal?.aborted) throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
    if (own.error && !live) throw new LocalError('engine-missing', own.error, '检查 VoiceLab 的目录、显卡驱动与内存，或重启 Breeze TTS 2 后再试。');
    if (live) {
      own.error = null;
      if (live.loaded === true) return true;
      if (live.phase === 'error') throw statusFailure(live, port);
      if (!asked && live.phase !== 'loading') { await askLoad(port); asked = true; }
    }
    await sleep(800);
    live = await liveStatus(port);
  }
  return false;
}

/**
 * Start VoiceLab if it is not already answering, and wait for its model (a first load reads 7 GB and takes minutes, so
 * 900 s at most — the same budget a first generation gets; an instance already answering on the port is reused).
 * @param {{ waitMs?: number }} [options]
 * @returns {Promise<BreezeStatus & { ok: true }>}
 */
export async function startBreeze({ waitMs = 900_000 } = {}) {
  const port = breezePort();
  const live = await liveStatus(port);
  if (!live && shouldSpawn(port)) {
    const { folder, python } = mustFolder();
    if (await portOpen(port)) {
      throw new LocalError('port-busy', `端口 ${port} 已被其它程序占用，Breeze TTS 2 没法启动。`, '关掉占用该端口的程序，或在 VoiceLab 里换一个端口。');
    }
    /* 上面那次 await 之后可能已经有人起了一个（状态轮询和生成撞在一起）：再问一次，只起一个 */
    if (shouldSpawn(port)) spawnSidecar(folder, python, port);
  }
  const ready = await waitReady(port, waitMs);
  if (!ready && !(await liveStatus(port))) {
    throw new LocalError('engine-missing', `VoiceLab 在 ${Math.round(waitMs / 1000)} 秒内没有回应。${tail() ? ` ${tail()}` : ''}`, '检查 VoiceLab 的目录、显卡驱动与内存，或重启 Breeze TTS 2 后再试。');
  }
  return { ok: true, ...(await breezeStatus()) };
}

/**
 * Stop the instance Studio started itself. An instance the person started (VoiceLab's launcher, or another Studio)
 * is left alone: it is not ours to end.
 */
export async function stopBreeze() {
  const port = breezePort();
  const live = await liveStatus(port);
  const child = own.child;
  const pid = own.pid;
  /* 停是人有意的动作：下一次起不许被「刚才失败过」的冷却挡着 */
  failedSpawnAt = 0;
  if (own.idleTimer) {
    clearTimeout(own.idleTimer);
    own.idleTimer = null;
  }
  if (!child || !pid) return { ok: true, stopped: false, external: Boolean(live), status: await breezeStatus() };
  own.stopping = true;
  try { await fetch(`${base(port)}/api/cancel`, { method: 'POST', signal: AbortSignal.timeout(3000) }); }
  catch { /* it may already be gone */ }
  if (process.platform === 'win32') {
    await new Promise((done) => execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => done(undefined)));
  } else {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  own.pid = null;
  own.child = null;
  return { ok: true, stopped: true, ...(live ? { wasRunning: true } : {}), status: await breezeStatus() };
}

/**
 * 显卡租约的 Breeze 卸载器（gpu-lease.mjs 注入）：Breeze 空闲（没有在配音）时停掉它自己拉起的实例，
 * 把常驻的 ~7 GB 显存还给图片 / 视频 / 音乐引擎。Breeze 正在配音或外部程序自己拉起时不强杀，报人话原因让租约等待。
 */
export async function releaseBreezeForLease() {
  if (activeSpeech > 0) return { ok: true, released: false, reason: '正在配音' };
  const said = await stopBreeze();
  if (said.stopped) logLine('gpu lease: idle Breeze stopped, VRAM released for another engine');
  if (said.stopped) return { ok: true, released: true };
  if (said.external) return { ok: true, released: false, reason: '外部程序拉起的 Breeze 正在常驻' };
  return { ok: true, released: true };
}

/**
 * Make sure VoiceLab is up with its model loaded, waiting for it within a total budget.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<{ port: number, folder: string }>}
 */
export async function ensureBreeze({ timeoutMs = 600_000, signal } = {}) {
  const { folder, python } = mustFolder();
  const port = breezePort();
  if (!(await liveStatus(port)) && shouldSpawn(port)) {
    if (await portOpen(port)) {
      throw new LocalError('port-busy', `端口 ${port} 已被其它程序占用，Breeze TTS 2 没法启动。`, '关掉占用该端口的程序，或在 VoiceLab 里换一个端口。');
    }
    if (shouldSpawn(port)) spawnSidecar(folder, python, port);
  }
  if (!(await waitReady(port, timeoutMs, signal))) {
    throw new LocalError('timeout', `Breeze TTS 2 在 ${Math.round(timeoutMs / 1000)} 秒内没有加载完。`, '第一次加载要读 7 GB 权重要几分钟；等它加载完再试。');
  }
  return { port, folder };
}

/** Ask VoiceLab to stop the generation going on; best effort, never waited on. @param {number} port */
function cancelGeneration(port) {
  void fetch(`${base(port)}/api/cancel`, { method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => {});
}

/**
 * One line of what VoiceLab said about a refused request, or nothing when it is its own traceback.
 * @param {string} said
 */
function readable(said) {
  if (/Traceback \(most recent call last\)|File "/.test(said)) return '';
  return said.trim().replace(/\s+/g, ' ').slice(0, 240);
}

/**
 * Speech from Breeze TTS 2: the words, in a voice design or a clone, as the WAV it answers with.
 *
 * `mode` is left to VoiceLab's own reading of the fields (auto): reference audio means clone, an instruction means
 * direction, both mean direction; `cfg_scale` (1–8, **1 by default**) only matters where there is an instruction —
 * VoiceLab refuses 4 for plain reading and cloning, so it is 1.0 there.
 *
 * ★★ Why 1 and not 4 (measured 2026-12-25): `cfg_scale` is how strongly the instruction is obeyed.
 * At 4 the voice obeys so hard that the pitch runs away — on the same words and the same description,
 * 37% of the frames ended up above 400 Hz (up to 660) and everything under 300 Hz vanished, which is
 * exactly the narrow 300–3400 Hz "telephone" band. At 1 the pitch stays put (only 10% of frames above
 * 400 Hz) while the description still lands (female 240 Hz vs male 150 Hz, slow 9.1 s vs fast 6.1 s).
 * **1 is also VoiceLab's own default** (`cfg_scale: float = Form(1.0)`), so this follows the engine
 * rather than second-guessing it.
 * @param {Speech} asked
 * @returns {Promise<{ bytes: Buffer, duration: number | null }>}
 */
export async function breezeSpeech({ text, instruction = '', presetId = '', refAudio = '', refText = '', cfgScale = 1, seed, port = breezePort(), out = '', signal, timeoutMs = 300_000 }) {
  const hasRef = Boolean(refAudio || presetId);
  const mode = hasRef ? (instruction ? 'direction' : 'clone') : (instruction ? 'design' : 'tts');
  const cfg = instruction ? Math.min(8, Math.max(1, Number.isFinite(Number(cfgScale)) ? Number(cfgScale) : 1)) : 1;
  const form = new FormData();
  form.set('mode', mode);
  form.set('text', text);
  form.set('cfg_scale', instruction ? String(cfg) : '1.0');
  if (instruction) form.set('instruction', instruction);
  if (presetId) form.set('preset_id', presetId.replace(/^preset:/, ''));
  if (typeof seed === 'number' && Number.isFinite(seed)) form.set('seed', String(Math.trunc(seed)));
  if (refAudio && !presetId) {
    const bytes = await readFile(refAudio).catch(() => null);
    if (!bytes?.length) throw new LocalError('sample-bad', '这段参考音频读不出来。', '换一段 5 到 60 秒、干净的人声样本。');
    form.set('ref_audio', new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }), basename(refAudio));
    if (refText) form.set('ref_text', refText);
  }

  const ctrl = new AbortController();
  const stop = () => { ctrl.abort(); cancelGeneration(port); };
  signal?.addEventListener('abort', stop, { once: true });
  /* 配音也要用 7 GB 以上的显存：开工前先向显卡租约拿卡（把 ComfyUI/ACE 等热权重请走），不能绕过租约跟出图互抢 */
  await claimEngine('breeze');
  const timer = setTimeout(stop, timeoutMs);
  timer.unref?.();
  activeSpeech += 1;
  try {
    const res = await fetch(`${base(port)}/api/tts`, { method: 'POST', body: form, signal: ctrl.signal });
    if (!res.ok) {
      const said = await res.text().catch(() => '');
      const detail = readable(said);
      let message = 'Breeze TTS 2 没有接受这次请求。';
      let action = '确认 VoiceLab 正常后再试；看它的日志（app\\logs）。';
      if (res.status === 409) {
        message = 'Breeze 正在做另一段音频，这次没有排上。';
        action = '等它做完，或先停止正在进行的生成。';
      } else if (res.status === 404) {
        message = '这个音色（预设）在 Breeze 里已经不存在了。';
        action = '换一个音色，或重新上传一段参考音频。';
      } else if (res.status >= 500) {
        message = 'Breeze TTS 2 在生成时出错了。';
        action = '把文字调短一些再试；显存不足时关掉占显存的程序。';
      } else if (detail) {
        message = `Breeze 没有接受这次请求：${detail}`;
      }
      throw new LocalError(res.status >= 500 ? 'engine-failed' : 'bad-request', message, action, { detail });
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length) throw new LocalError('engine-failed', 'Breeze TTS 2 没有返回音频。', '看 VoiceLab 的日志（app\\logs），再试一次。');
    const duration = Number(res.headers.get('x-duration'));
    if (out) await writeFile(out, bytes);
    /* 这台机器上这一段刚做完：空闲计时从现在重新数，下一段之前不会把它停掉 */
    armIdleStop();
    return { bytes, duration: Number.isFinite(duration) && duration > 0 ? duration : null };
  } catch (e) {
    if (e instanceof LocalError) throw e;
    if (signal?.aborted) throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
    if (ctrl.signal.aborted) throw new LocalError('timeout', 'Breeze TTS 2 这次生成超时了。', '把要读的文字调短一些，再试一次。');
    throw new LocalError('engine-failed', '没有连上 Breeze TTS 2 服务。', '确认 VoiceLab 已启动（设置 → 服务 → 本机服务 → Breeze TTS 2），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
  } finally {
    activeSpeech = Math.max(0, activeSpeech - 1);
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    /* 收尾按 prefs.releaseAfterJob 走租约保温/释放：'always' 与动态保温都记档，下次其它引擎来拿卡时可即时释放 */
    void finishJob('breeze').catch(() => {});
  }
}

/**
 * What the reference audio says: VoiceLab's own faster-whisper writes down the words in it.
 *
 * Breeze TTS 2 clones from a sample **and** the sentence in it. A voice that has its words written down
 * (`meta.json`'s `refText`) needs none of this; this is for the ones that do not — the sample is transcribed once
 * and remembered by the caller.
 *
 * `skipped` is VoiceLab's own word for "this time it did not listen" (near-silence, or its VAD is off): it is not
 * an error, but there are no words either, and the caller says so in its own words.
 * @param {{ audio: string, port?: number, signal?: AbortSignal, timeoutMs?: number }} asked
 * @returns {Promise<{ text: string, language: string, skipped: string | null, message: string }>}
 */
export async function breezeTranscribe({ audio, port = breezePort(), signal, timeoutMs = 180_000 }) {
  const bytes = await readFile(audio).catch(() => null);
  if (!bytes?.length) throw new LocalError('sample-bad', '这段参考音频读不出来。', '换一段 5 到 60 秒、干净的人声样本。');
  const form = new FormData();
  form.set('ref_audio', new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }), basename(audio));
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(`${base(port)}/api/transcribe`, { method: 'POST', body: form, signal: ctrl.signal });
    if (!res.ok) {
      const said = await res.text().catch(() => '');
      if (res.status === 503) {
        throw new LocalError('engine-failed', 'Breeze 的自动转写被关掉了。', '在 VoiceLab 里打开自动转写，或自己写下这段录音说的内容。', { detail: readable(said) });
      }
      throw new LocalError('engine-failed', 'Breeze 没有转写这段参考音频。', '看它的日志（app\\logs）；也可以自己写下这段录音说的内容。', { detail: readable(said) });
    }
    const body = await res.json().catch(() => ({}));
    return {
      text: String(body?.text ?? ''),
      language: String(body?.language ?? ''),
      skipped: typeof body?.skipped === 'string' ? body.skipped : null,
      message: String(body?.message ?? ''),
    };
  } catch (e) {
    if (e instanceof LocalError) throw e;
    if (signal?.aborted) throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）');
    throw new LocalError('engine-failed', '没有连上 Breeze TTS 2 服务，转写没有做成。', '确认 VoiceLab 已启动（设置 → 服务 → 本机服务 → Breeze TTS 2），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/**
 * What VoiceLab said in a refusal, as one line: its `detail` when it is plain words, its own JSON otherwise, and never a
 * python traceback.
 * @param {string} raw
 */
function detailOf(raw) {
  const text = typeof raw === 'string' ? raw : '';
  try {
    const said = JSON.parse(text);
    const detail = said?.detail;
    if (typeof detail === 'string') return readable(detail);
    if (Array.isArray(detail)) return readable(detail.map((one) => (typeof one?.msg === 'string' ? one.msg : '')).filter(Boolean).join('; '));
  } catch { /* not JSON */ }
  return readable(text);
}

/**
 * VoiceLab's refusal of a preset (400/415/500), as one line the person can act on: a sample too short, a format it
 * cannot read, or the service failing — never its traceback.
 * @param {number} status @param {string} raw
 */
function presetFailure(status, raw) {
  const detail = detailOf(raw);
  if (status === 415) {
    return new LocalError('sample-bad', `Breeze 读不出这段参考音频的格式${detail ? `（${detail}）` : ''}。`, '换一段 wav 或 mp3 的录音，或重新导出一份再试。', { detail });
  }
  if (status === 400) {
    if (/太短|too short/i.test(detail)) {
      return new LocalError('sample-bad', detail || '这段参考音频太短了。', '换一段 5 到 60 秒、干净的人声样本。', { detail });
    }
    return new LocalError('bad-request', detail ? `Breeze 没有接受这个音色：${detail}` : 'Breeze 没有接受这个音色。', '换一段干净的录音，或换一个名字再试。', { detail });
  }
  return new LocalError('engine-failed', 'Breeze TTS 2 在保存音色时出错了。', '看 VoiceLab 的日志（app\\logs），再试一次。', { detail });
}

/**
 * Keep a reference recording as a preset in VoiceLab's own library. Studio's voice library is what generation reads
 * (the same `reference.wav`); this only makes VoiceLab's preset list show the same voice.
 * @param {{ name: string, audioPath: string, refText?: string, waitMs?: number }} asked
 * @returns {Promise<{ id: string, duration: number | null }>}
 */
export async function breezeCreatePreset({ name, audioPath, refText = '', waitMs = 600_000 }) {
  const said = typeof name === 'string' ? name.trim() : '';
  if (!said) throw new LocalError('bad-request', '这个音色还没有名字。', '给它起一个名字，再试一次。');
  const bytes = await readFile(audioPath).catch(() => null);
  if (!bytes?.length) throw new LocalError('sample-bad', '这段参考音频读不出来。', '换一段 5 到 60 秒、干净的人声样本。');
  const { port } = await ensureBreeze({ timeoutMs: waitMs });
  const form = new FormData();
  form.set('name', said);
  form.set('ref_audio', new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }), basename(audioPath));
  if (refText) form.set('ref_text', refText);
  let res;
  try {
    res = await fetch(`${base(port)}/api/presets`, { method: 'POST', body: form, signal: AbortSignal.timeout(120_000) });
  } catch (e) {
    throw new LocalError('engine-missing', '没有连上 Breeze TTS 2 服务。', '确认 VoiceLab 已启动（设置 → 服务 → 本机服务 → Breeze TTS 2），再试一次。', { detail: e instanceof Error ? e.message : String(e) });
  }
  const raw = await res.text().catch(() => '');
  if (!res.ok) throw presetFailure(res.status, raw);
  let back = null;
  try { back = JSON.parse(raw); } catch { /* it answered something else */ }
  const id = typeof back?.id === 'string' ? back.id.trim() : '';
  if (!id) throw new LocalError('engine-failed', 'Breeze TTS 2 没有说这个预设的编号。', '看 VoiceLab 的日志（app\\logs），再试一次。');
  const duration = Number(back?.duration);
  return { id, duration: Number.isFinite(duration) && duration > 0 ? duration : null };
}

/**
 * Throw one of VoiceLab's presets away (a clone made here, when its voice goes). A preset that is already gone is not an
 * error. The service is not started for this: a sidecar that is off keeps its preset until it runs again.
 * @param {string} id
 */
export async function breezeDeletePreset(id) {
  const preset = typeof id === 'string' ? id.trim().replace(/^preset:/, '') : '';
  if (!preset) throw new LocalError('bad-request', '这个音色没有 Breeze 预设的编号。', '（不用做什么。）');
  let res;
  try {
    res = await fetch(`${base(breezePort())}/api/presets/${encodeURIComponent(preset)}`, { method: 'DELETE', signal: AbortSignal.timeout(5000) });
  } catch (e) {
    throw new LocalError('engine-missing', '没有连上 Breeze TTS 2 服务。', 'VoiceLab 没在运行；它下次启动后预设还在，可以在 VoiceLab 里删。', { detail: e instanceof Error ? e.message : String(e) });
  }
  if (res.ok) return { ok: true };
  if (res.status === 404) return { ok: true, missing: true };
  const raw = await res.text().catch(() => '');
  const detail = detailOf(raw);
  throw new LocalError(res.status >= 500 ? 'engine-failed' : 'bad-request', 'Breeze TTS 2 没有删掉这个预设。', '看 VoiceLab 的日志（app\\logs）；预设也可以在 VoiceLab 里自己删。', { detail });
}

/** The voice designs shipped with Studio, checked in shape. @returns {DesignVoice[]} */
function designs() {
  /** @type {DesignVoice[]} */
  const out = [];
  let raw = null;
  try { raw = JSON.parse(readFileSync(new URL('./breeze-voices.json', import.meta.url), 'utf8')); } catch { /* none shipped: no designs */ }
  const items = Array.isArray(raw) ? raw : Array.isArray(raw?.voices) ? raw.voices : [];
  for (const one of items) {
    if (!one || typeof one !== 'object') continue;
    if (typeof one.id !== 'string' || typeof one.name !== 'string' || typeof one.instruction !== 'string') continue;
    if (one.lang !== 'zh' && one.lang !== 'en') continue;
    out.push({ id: one.id, name: one.name, lang: one.lang, instruction: one.instruction });
  }
  return out;
}

/**
 * The voices this engine can speak with: the built-in designs, and VoiceLab's presets when it is running. Not running
 * is not an error — the designs are enough to make speech.
 * @returns {Promise<Voice[]>}
 */
export async function breezeVoices() {
  /** @type {Voice[]} */
  const out = designs().map((one) => ({ ...one, kind: /** @type {'design'} */ ('design') }));
  let presets = null;
  try { presets = await probeJson('/api/presets', breezePort(), PRESETS_TIMEOUT_MS); } catch { /* it is not running */ }
  const items = Array.isArray(presets?.items) ? presets.items : [];
  for (const one of items) {
    const id = typeof one?.id === 'string' ? one.id.trim() : '';
    if (!id) continue;
    const name = typeof one?.name === 'string' && one.name.trim() ? one.name.trim() : id;
    out.push({ id: `preset:${id}`, name, lang: 'clone', kind: 'preset' });
  }
  return out;
}

/** Failures as the API answers them: one line in Chinese and what to do, never VoiceLab's python traceback. */
const STATUS = /** @type {Record<string, number>} */ ({
  'breeze-missing': 424, 'python-missing': 424, 'port-busy': 424, 'engine-failed': 500, 'engine-missing': 424,
  'out-of-memory': 424, 'timeout': 504, 'cancelled': 408,
  'bad-request': 400, 'sample-bad': 400, 'voice-missing': 400,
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
export async function breezeRoute(req, res, parts) {
  try {
    if (parts.length === 1 && parts[0] === 'status' && req.method === 'GET') return json(res, 200, await breezeStatus());
    if (parts.length === 1 && parts[0] === 'start' && req.method === 'POST') return json(res, 200, await startBreeze());
    if (parts.length === 1 && parts[0] === 'stop' && req.method === 'POST') return json(res, 200, await stopBreeze());
    if (parts.length === 1 && parts[0] === 'folder' && req.method === 'PUT') {
      const body = await readJson(req);
      setBreezeFolder(body?.path);
      return json(res, 200, await breezeStatus());
    }
    if (parts.length === 1 && parts[0] === 'voices' && req.method === 'GET') return json(res, 200, { voices: await breezeVoices(), license: LICENSE });
    throw new HttpError(404, 'no such thing');
  } catch (e) {
    throw answer(e);
  }
}
