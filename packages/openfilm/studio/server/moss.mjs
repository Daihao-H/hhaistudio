// @ts-check
/**
 * MOSS-Image, made by the ComfyUI beside Studio. ComfyUI is a service of its own (Python, its own model loaders): Studio
 * starts it on 127.0.0.1:8188 when a picture is asked for, sends it a workflow, waits for the picture, and stops the
 * instance it started when Studio goes away. An instance the person started is reused and never stopped by Studio.
 *
 *   GET  /api/local-image/status              where ComfyUI is, whether it answers, whether the weights are all there
 *   POST /api/local-image/start               start it and wait for /system_stats (300 s at most; HHAI_COMFYUI_WAIT_MS to widen)
 *   POST /api/local-image/stop                only an instance Studio started itself
 *   POST /api/local-image/generate            one picture; its workflow is built in src/local-image-engines.mjs
 *   POST /api/local-image/generate/cancel     cancel the matching job
 *   PUT  /api/local-image/folder              the ComfyUI folder the person chose
 *   PUT  /api/local-image/weights             the folder the weights are in
 *   GET  /api/local-image/runs/<taskId>       where a picture is: queued, running, done, or why not
 *   GET  /api/local-image/runtime             the ComfyUI runtime install: its job, where it goes, what it fetches
 *   POST /api/local-image/runtime/download    fetch and unpack the portable ComfyUI into the runtime folder
 *   POST /api/local-image/runtime/cancel      stop its download (the part stays)
 *
 * Nothing is spawned while this module loads: a computer without ComfyUI starts Studio the same. Every failure is one
 * line in Chinese with what to do; Python's traceback stays in `~/.hhai-studio/logs/moss.log`.
 */
import { execFile, spawn } from 'node:child_process';
import { assignToEngineJob } from '../../src/job-guard/job-guard.mjs';
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { findLibraryRoots } from './library-wiring.mjs';
import { claimEngine, holdsLease, leaseState, releaseEngine } from './gpu-lease.mjs';
import { COMFY_CATEGORIES, expandWeightRoots } from './weights-roots.mjs';
import { isServiceInstall } from './sfx-weights.mjs';
import { auditCache, cacheBudgetBytes, cacheDir, cacheStatus, isNetworkDrive, sweepPartials, warmCache, yamlSection } from './weight-cache.mjs';
import { preferLocalRuntime } from './comfy-runtime.mjs';
import { studioHome } from './projects.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';
/* 进度：moss 的 runs 表是画布那条路的真源，同时往 task-progress 写一份，供 `local-models/runs` 与
   `transcribe-progress` 读到同一份阶段与百分比 */
import { endTask, reportTask } from '../../src/task-progress.mjs';
import { driverNoteForSaid } from './gpu-driver.mjs';
import { MOSS_LICENSE, buildWorkflow, sizeOk, weightsAt, IDEOGRAM_ID, IDEOGRAM_DIR, buildIdeogramWorkflow, ideogramSizeOk, ideogramWeightsAt } from '../../src/local-image-engines.mjs';
import { RELAY_ID, KANDINSKY_ID, KANDINSKY_NAME, UPSCALE_SCALES, upscaleWeightsAt, upscaleWantedFiles, scaleOf,
  buildRelayVsrImageWorkflow, buildRelayVsrVideoWorkflow, buildKandinskyImageWorkflow, buildKandinskyVideoWorkflow } from '../../src/local-upscale-engines.mjs';
import { VIDEO_ID, VIDEO_LICENSE, VIDEO_BASES, MAX_SIDE, baseWeightsAt, accelReadyAt, videoRecipe, buildVideoWorkflow, buildPrecisionWorkflow, recipeWeightsAt, sizeOk as videoSizeOk, weightsAt as videoWeightsAt } from '../../src/local-video-engines.mjs';
import { cancelDownload, downloadStates, downloadWeight } from '../../src/local-image-download.mjs';
import { COMFY_RUNTIME, cancelRuntime, comfyRootIn, installRuntime, runtimeSources, runtimeState } from '../../src/local-image-runtime.mjs';
import { cancelDep, depsState, installDep } from '../../src/local-python-deps.mjs';
import { vramGb } from '../../src/vram.mjs';
/* 显存档位、精度档与超分门槛只有一处定义（src/hardware-profile.mjs），这里只读 */
import { COMFY_HIGHVRAM_MIN_GB, UPSCALE_MIN_GB, hardwareProfile } from '../../src/hardware-profile.mjs';

/** 解析 nvidia-smi 的 compute_cap（例如 "7.5" → 7.5），解析不出返回 null。 */
export function parseComputeCap(/** @type {string | null | undefined} */ said) {
  const n = Number(String(said ?? '').trim().split(/\r?\n/)[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

let computeCapOnce = null;
/** 本机 NVIDIA 卡的 compute capability（只查一次并缓存；查不到返回 null，fail-open）。 */
export function gpuComputeCap() {
  computeCapOnce ??= new Promise((done) => {
    execFile('nvidia-smi', ['--query-gpu=compute_cap', '--format=csv,noheader,nounits'], { timeout: 3000, windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout) => {
      done(e ? null : parseComputeCap(stdout));
    });
  });
  return computeCapOnce;
}

/**
 * Kandinsky 超分的 kernels 选择：fast 的 KVAE 解码走 comfy_kitchen fp16_conv3d（CUTLASS half MMA），
 * 在 sm_75（如 RTX 2060，compute cap < 8.0）上实测必报 cutlass Mma not implemented 并 Fatal Python error 崩掉 ComfyUI。
 * 因此 compute cap < 8 的卡强制回退 exact；查询不到时保持用户选择（节点内部图片路径另有 Triton 兜底）。
 */
export function kernelsForCard(/** @type {string} */ kernels, /** @type {number | null} */ computeCap) {
  if (kernels === 'exact') return 'exact';
  if (computeCap !== null && Number.isFinite(computeCap) && computeCap < 8) return 'exact';
  return 'fast';
}

/**
 * 等 ComfyUI 应答的上限（毫秒）。
 *
 * **180 s 不够**，这是 2026-12-23 在一台新机器上实测到的：运行时与权重都在共享盘（`\\Andaserver1\项目资料`
 * 映射成 Z:），15:46:45 起进程，到 15:49:42 才打出 `Starting server` —— 177 秒，而那时 180 s 的等待
 * 只剩 3 秒，第一次生图就报「ComfyUI 在 180 秒内没有回应」。那台机器上单是 UniRig 一个自定义节点
 * 就 14.7 s，Python 与显卡库也全从网络盘读；机器越冷、盘越慢，这一段越长。
 *
 * 所以默认放到 420 s：2026-12-24 又实测了一次，运行时与权重都在 `Z:\MX`（SMB 共享）的这台机器上，
 * 应用启动就预热，8188 应答发生在第 280 秒（权重已改走本地缓存之后）。慢机器/更慢的共享盘可以再放宽：
 * `HHAI_COMFYUI_WAIT_MS=600000`。上限只影响**第一次冷启动**，引擎起来之后都走 live()。
 */
export const START_WAIT_MS = (() => {
  const raw = Number(process.env.HHAI_COMFYUI_WAIT_MS ?? '');
  return Number.isFinite(raw) && raw >= 30_000 ? raw : 420_000;
})();

/** Where ComfyUI is looked for when the person has not said where it is: the usual places a portable copy is unzipped to. */
export const DEFAULT_FOLDERS = [join(homedir(), 'ComfyUI_windows_portable'), join(homedir(), 'ComfyUI')];

/** Where the on-demand runtime is installed: inside Studio's own home, so no drive is assumed. */
export const runtimeRoot = () => join(studioHome(), 'runtime', 'comfyui');

/**
 * The runtime install as the page reads it: whether one is there, where it goes, what is fetched, and the job this
 * session ran (null before anything was asked for).
 */
export function mossRuntime() {
  const target = runtimeRoot();
  const installed = comfyRootIn(target);
  return {
    job: runtimeState(), target, installed: Boolean(installed), ...(installed ? { folder: installed } : {}),
    expected: { version: COMFY_RUNTIME.version, file: COMFY_RUNTIME.file, bytes: COMFY_RUNTIME.bytes, sha256: COMFY_RUNTIME.sha256 },
    /* 下载线路（国内优先），按顺序逐条试：设置页把这份清单显示给用户看 */
    sources: runtimeSources(),
  };
}

/**
 * 运行时的 Python 加速依赖（onnxruntime-gpu 等）现在怎么样：哪个解释器、装没装、能用的后端、随包 wheel 在不在。
 * 没有运行时就是「不知道装到哪」的一行人话，不抛错。
 */
export async function mossDeps() {
  return depsState(pythonOf(mossFolder()));
}
/** ComfyUI's own default port. */
const DEFAULT_PORT = 8188;
const STATUS_TIMEOUT_MS = 2000;
/** How many of ComfyUI's last lines are kept for a failure's message. */
const SAID_KEEP = 40;
/** How long a run waits for the progress WebSocket before /history polling carries it alone. */
const WS_OPEN_MS = 2500;
/** The idle delay before the models are unloaded when the person has not chosen one: 15 minutes. */
export const DEFAULT_IDLE_RELEASE_MS = 15 * 60 * 1000;
/** How many finished runs the metrics endpoint remembers. */
const RECENT_KEEP = 50;
/** 一次「跑完但没采样」快到多少毫秒就算命中了缓存（ComfyUI 命中缓存时是几十毫秒；真生成至少好几秒）。 */
const CACHE_HIT_MAX_MS = 2000;
/* The node ids buildWorkflow uses, so a stage can be named while ComfyUI works through them (src/local-image-engines.mjs). */
const SAMPLER_NODE = '7';
const NODE_SAY = /** @type {Record<string, string>} */ ({
  '1': '正在加载模型…', '2': '正在加载文本编码器…', '3': '正在加载 VAE…',
  '4': '正在编码提示词…', '5': '正在编码提示词…', '6': '正在准备画布…',
  '7': '正在采样…', '8': '正在解码画面…', '9': '正在保存…',
});
/** Stage names for the video workflow's node ids (src/local-video-engines.mjs). */
const NODE_SAY_VIDEO = /** @type {Record<string, string>} */ ({
  '1': '正在加载扩散模型…', '2': '正在加载文本编码器…', '3': '正在加载视频 VAE…',
  '4': '正在加载音频 VAE…', '5': '正在加载加速 LoRA…', '6': '正在编码提示词与 latent…',
  '7': '正在准备采样…', '8': '正在构建引导…', '9': '正在选择采样器…', '10': '正在准备噪声…',
  '11': '正在采样视频…', '12': '正在解码画面…', '13': '正在解码音频…',
  '14': '正在合成视频…', '15': '正在保存…', '16': '正在读取首帧…', '17': '正在读取尾帧…',
  '18': '正在切分长片采样窗口…',
});
const VIDEO_SAMPLER_NODE = '11';

/** @typedef {{ folder: string, configured: boolean, running: boolean, ready: boolean, loading: boolean,
 *   progress: number | null, message: string, port: number, license: string,
 *   weights: { dit: boolean, clip: boolean, vae: boolean }, weightsRoot: string, missing?: string[], error?: string,
 *   idle: { activeRuns: number, pendingRelease: boolean, keepWarm: boolean, idleReleaseMs: number },
 *   cache: { dir: string, bytes: number, files: { path: string, bytes: number }[] },
 *   cacheWarm: { state: 'off' | 'idle' | 'waiting' | 'copying' | 'done' | 'failed', dir: string, budgetBytes: number,
 *     file: string, fileBytes: number, bytesDone: number, files: number, startedAt: number | null,
 *     finishedAt: number | null, error: string,
 *     restart: '' | 'pending' | 'done' | 'failed' | 'skipped:busy' | 'skipped:not-ours',
 *     audit: { files: number, hashed: number, bad: number, verifiedAt: number } | null },
 *   vramReserve: { source: 'env' | 'pref' | 'off', gb: number | null, envRaw: string | null, pref: boolean, envValid: boolean },
 *   engineOurs: boolean,
 *   runtime: { installed: boolean, target: string, version: string, bytes: number } }} MossStatus
 */

/** The instance this Studio started, if it started one. */
const own = /** @type {{ pid: number | null, child: import('node:child_process').ChildProcess | null, error: string | null, stopping: boolean, smartMemory: boolean }} */ ({ pid: null, child: null, error: null, stopping: false, smartMemory: false });
/** Concurrent panels share one startup instead of spawning duplicate Python processes on the same port. */
/** @type {Promise<{ ok: boolean } & MossStatus> | null} */
let starting = null;
/** 每次 stop/dispose 递增：正在等待 ComfyUI 应答的 startMossOnce 发现代数变了就立刻放弃，不再空等或复活。 */
let stopEpoch = 0;
/** @type {string[]} */
let saidLines = [];
/** Where pictures are, by the taskId the asker gave. */
const runs = new Map();

/** Whether a path is a ComfyUI folder: its own Python and main.py. @param {string} folder */
export function hasComfyUI(folder) {
  const file = (/** @type {string} */ p) => { try { return statSync(p).isFile(); } catch { return false; } };
  return (file(join(folder, 'python_embeded', 'python.exe')) || file(join(folder, 'python', 'python.exe')))
    && file(join(folder, 'ComfyUI', 'main.py'));
}

/** Its Python, in either of the two layouts. @param {string} folder */
function pythonOf(folder) {
  for (const at of [join(folder, 'python_embeded', 'python.exe'), join(folder, 'python', 'python.exe')]) {
    if (existsSync(at)) return at;
  }
  return '';
}

/** 库根扫描结果缓存（扫盘要 stat 每个盘，60 秒内不重复扫）。 */
let libraryFound = { at: 0, root: '' };
/** 现在这个模型总库（MX）在哪：prefs 记的那个还在就用它，否则在挂着的盘里扫一次（有 hhai-library.json 或库内布局才算）。 */
function libraryRootNow() {
  const prefs = readPrefs();
  const had = typeof prefs.libraryRoot === 'string' ? prefs.libraryRoot : '';
  if (had) { try { if (statSync(had).isDirectory()) return had } catch {} }
  if (libraryFound.root && Date.now() - libraryFound.at < 60_000) return libraryFound.root;
  libraryFound = { at: Date.now(), root: '' };
  for (const one of findLibraryRoots()) { libraryFound = { at: Date.now(), root: one.root }; break }
  return libraryFound.root;
}

/**
 * 库根里的 ComfyUI：`<库根>\runtime\comfyui`。
 *
 * 这是「换台电脑 / 换个盘符，只要扫一次模型总目录就能用」的那一半：prefs 里记的 mossFolder 是
 * 某台机器上的一次性绝对路径，机器一换、盘符一改就整个失效（2026-12-24 实测：
 * 开发版实例还记着半年前那个 D 盘路径，预热直接被判成「本机没装 ComfyUI」）。所以配置的路径不成立时，
 * 按库根再认一次。
 * @returns {string} 找到的 ComfyUI 文件夹，没找到时 ''
 */
function comfyInLibrary() {
  const root = libraryRootNow();
  if (!root) return '';
  const at = join(root, 'runtime', 'comfyui');
  return hasComfyUI(at) ? at : '';
}

/** The folder ComfyUI is in as configured, else the first usual one found. @returns {string} */
export function mossFolder() {
  /* 库根/配置在共享盘上时：本机若已有一份副本就用副本（启动少等约 110 s），没有就在后台拷一份，这次仍用共享盘。
     每条「找到了」的分支都要过这一道：配好的盘符就是共享盘时，前面那条 return 会把本机副本一直挡住。 */
  const localized = (/** @type {string} */ at) => (at ? preferLocalRuntime(at, (line) => logLine(line)) : at);
  const prefs = readPrefs();
  const configured = typeof prefs.mossFolder === 'string' ? prefs.mossFolder : '';
  if (configured && hasComfyUI(configured)) return localized(configured);
  const env = typeof process.env.HHAI_COMFYUI_DIR === 'string' ? process.env.HHAI_COMFYUI_DIR : '';
  if (env && hasComfyUI(env)) return localized(env);
  /* 离线安装包会把 ComfyUI 放进 Studio 自己的 home：先认这里，用户打开就能用，不必再选文件夹 */
  const installed = comfyRootIn(runtimeRoot());
  if (installed) return installed;
  const usual = DEFAULT_FOLDERS.find(hasComfyUI);
  if (usual) return localized(usual);
  /* 最后一条：配置的路径已经不在（换盘符、换机器、从没配过）时，按库根再认一次 */
  return localized(comfyInLibrary());
}

/** Whether ComfyUI is on this computer (its Python and main.py). */
export function mossFound() {
  return hasComfyUI(mossFolder());
}

/** Whether it could make a picture right now, without starting anything: found, and all three weights in place. */
export function mossReadyNow() {
  return mossFound() && weightsNow().missing.length === 0;
}

/** The port ComfyUI answers on: the person's, else the env's, else 8188. */
export function mossPort() {
  const prefs = Number(readPrefs().mossPort);
  if (Number.isInteger(prefs) && prefs > 0 && prefs < 65536) return prefs;
  const env = Number(process.env.HHAI_COMFYUI_PORT);
  return Number.isInteger(env) && env > 0 && env < 65536 ? env : DEFAULT_PORT;
}

/** The last lines ComfyUI wrote, as one line, for a failure's message. */
const tail = () => saidLines.slice(-3).join(' | ').slice(0, 400);

/** ComfyUI's words in Studio's own log (`~/.hhai-studio/logs/moss.log`), never in a reply. @param {string} line */
function logLine(line) {
  try {
    const at = join(studioHome(), 'logs', 'moss.log');
    mkdirSync(dirname(at), { recursive: true });
    appendFileSync(at, `${new Date().toISOString()} ${line}\n`);
  } catch { /* a log is not worth failing over */ }
}

/**
 * ComfyUI 自己说「权重搬进显存了」的那几行 —— 判据来自 ComfyUI 0.46 的源码与本机实测日志（2026-12-02 实测）：
 *   comfy/model_patcher.py:1119 `loaded completely; 9691.96 MB usable, 8784.35 MB loaded, full load: True`
 *   comfy/model_patcher.py:1116 `loaded partially; … MB offloaded, …`（同一条路径的另一个分支）
 *   动态路径（图片的 DynamicVRAM）`Model MOSSImage prepared for dynamic VRAM loading. 5783MB Staged. …`
 * 热跑时这几行不出现（权重已经在显存里），所以「见到这一行」＝「这一次真的搬了权重」。
 * `Unloaded partially: …`（卸载）不算：它写的是冒号，不是分号。
 */
const MODEL_LOAD_MARK = /loaded completely;|loaded partially;|prepared for dynamic VRAM loading/;
/** 最近几次「搬权重」的时刻：Studio 收到那一行的时间，和 timings 用同一个钟。 */
/** @type {{ at: number, line: string }[]} */
const modelLoads = [];

/**
 * ComfyUI 说了一行：记进日志，也看看是不是「权重搬进显存了」那一刻。
 * @param {string} line
 */
export function mossComfySaid(line) {
  const said = String(line ?? '').trim();
  if (!said) return;
  saidLines = [...saidLines, said].slice(-SAID_KEEP);
  logLine(said);
  /* 搬权重的那一刻：记下来，这次运行才知道自己是不是真的要搬、搬了多久 */
  if (MODEL_LOAD_MARK.test(said)) {
    modelLoads.push({ at: Date.now(), line: said.replace(/\u001b\[[0-9;]*m/g, '').trim().slice(0, 200) });
    if (modelLoads.length > 50) modelLoads.shift();
  }
}

/** Keep the last lines of what ComfyUI said; the whole of it goes to the log. @param {string} text */
function keepSaid(text) {
  for (const line of String(text).split(/\r?\n/)) mossComfySaid(line);
}

/** @param {number} port */
const base = (port) => `http://127.0.0.1:${port}`;
/** @param {number} ms */
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** One JSON answer from ComfyUI, or a throw. @param {string} path @param {number} port @param {number} [timeoutMs] */
async function probeJson(path, port, timeoutMs = STATUS_TIMEOUT_MS) {
  const res = await fetch(`${base(port)}${path}`, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

import { portOpen } from './local-service-port.mjs';

/** Whether ComfyUI answers on its port. @param {number} port */
async function live(port) {
  try {
    const said = await probeJson('/system_stats', port);
    return said && typeof said === 'object';
  } catch { return false; }
}

/**
 * The weight folders, in the order they are tried: the person's, the env's, the usual ones.
 *
 * 每个点名目录都会先被摊平（weights-roots.mjs）：人可以把总仓（本机 `F:\HAIM`）整一个加进来，
 * 里面 `HHMX\image`、`video\minimax-h3`、`超分模型` 这些摆着类别目录的子目录才是真正的根。
 * 换机器时「只加 HAIM 一个文件夹」就靠这一层。
 */
function weightRoots() {
  const prefs = readPrefs();
  /** @type {string[]} */
  const list = [];
  const push = (/** @type {unknown} */ one) => { if (typeof one === 'string' && one.trim()) list.push(one.trim()); };
  const held = prefs.imageWeightRoots;
  if (Array.isArray(held)) list.push(...held.filter((one) => typeof one === 'string' && one));
  else if (typeof held === 'string' && held) list.push(held);
  if (typeof process.env.HHAI_IMAGE_WEIGHTS === 'string' && process.env.HHAI_IMAGE_WEIGHTS) list.push(process.env.HHAI_IMAGE_WEIGHTS);
  /* 图片权重根（imageWeightRoots）与模型总库根（modelRoot / libraryRoot）必须一起看：总库里不只有 image，
     还有 video\<家族>（H3 视频）、超分模型、Ideogram-4.6、3D。以前只把 image 子目录写进 imageWeightRoots 时
     named>0 就不再摊平总库根，videoWeightsNow() 便再也找不到 video\minimax-h3 下的视频权重。 */
  for (const one of prefs.modelFolders ?? []) push(one);
  push(prefs.modelRoot);
  push(libraryRootNow());
  /* the models folder of the ComfyUI that was found: its loaders look there, and a download goes there too */
  const comfy = mossFolder();
  if (comfy) list.push(join(comfy, 'ComfyUI', 'models'));
  /** @type {string[]} */
  const out = [];
  for (const one of list) for (const root of expandWeightRoots(one)) out.push(resolve(root));
  return [...new Set(out)];
}

/**
 * 这一轮用哪块盘放热权重缓存，并**把它固定下来**：算出来的位置与 prefs 里记的不一样（原来的指到了权重同一块
 * 共享盘、或者那块盘已经不在）时写回 prefs。不固定的话，空闲空间一变，缓存就被指到另一块空盘上，
 * ComfyUI 的 extra_model_paths 也跟着指到空目录 —— 每次出图退回共享盘读 12.7 GB（实测一张图 109 秒）。
 * @param {import('./prefs.mjs').Prefs} prefs
 * @returns {string}
 */
function cacheDirNow(prefs) {
  const dir = cacheDir(prefs);
  const named = typeof prefs.weightCacheDir === 'string' ? prefs.weightCacheDir : '';
  /* 只在「人自己点过目录、而它现在不合适」时改写；出厂没配（null）就每次现算——
     启动预热也往 prefs 里写，会让设置页的出厂值一夜之间变成某个绝对路径，谁也没点过。 */
  if (named && dir && dir !== named) {
    try { writePrefs({ weightCacheDir: dir }); logLine(`cache dir fixed: ${named} -> ${dir}`) } catch { /* 写不进就这一轮先用着 */ }
  }
  return dir;
}

/** MOSS-Image 的 edit LoRA：装了它，多图参考才能忠实还原参考图（见 local-image-engines 的 buildEditWorkflow） */
const EDIT_LORA_FILE = 'moss_image_edit_lora_rank_64_bf16.safetensors';

/** 这套权重旁边装了 edit LoRA 就返回它的文件名（ComfyUI 的 loras 目录视角），没装给空串。 */
function editLoraName() {
  for (const root of weightRoots()) {
    if (existsSync(join(root, 'loras', EDIT_LORA_FILE))) return EDIT_LORA_FILE;
  }
  return '';
}

/** The files as they are on disk, or as if they were. */
const inspect = (/** @type {string} */ at) => {
  try { const seen = statSync(at); return seen.isFile() ? { size: seen.size } : null; } catch { return null; }
};

/** The first root that has all three weights; else the one with the most. */
function weightsNow() {
  const roots = weightRoots();
  let best = weightsAt(roots[0] ?? '', inspect);
  for (const root of roots) {
    const seen = weightsAt(root, inspect);
    if (seen.missing.length === 0) return seen;
    if (seen.missing.length < best.missing.length) best = seen;
  }
  return best;
}

/** The video weights under the same roots; `video` uses its own five-file set. */
function videoWeightsNow() {
  const roots = weightRoots();
  let best = videoWeightsAt(roots[0] ?? '', inspect);
  for (const root of roots) {
    const seen = videoWeightsAt(root, inspect);
    if (seen.missing.length === 0) return seen;
    if (seen.missing.length < best.missing.length) best = seen;
  }
  return best;
}

/**
 * Ideogram 4.6 的权重根：`imageWeightRoots` 里直接给的、`modelRoot` / `modelFolders` 下面的 `Ideogram-4.6`，
 * 最后才是 ComfyUI 自己的 models 目录。它比 MOSS 多一层文件夹，因为四个文件按 ComfyUI 目录规范摆在一起。
 * @returns {string[]}
 */
function ideogramRoots() {
  const prefs = readPrefs();
  /** @type {string[]} */
  const list = [];
  const held = prefs.imageWeightRoots;
  if (Array.isArray(held)) {
    for (const one of held) {
      if (typeof one !== 'string' || !one) continue;
      list.push(join(one, IDEOGRAM_DIR), one);
    }
  }
  if (typeof process.env.HHAI_IDEOGRAM_WEIGHTS === 'string' && process.env.HHAI_IDEOGRAM_WEIGHTS) list.push(process.env.HHAI_IDEOGRAM_WEIGHTS);
  const folders = /** @type {string[]} */ ([prefs.modelRoot, ...(prefs.modelFolders ?? [])].filter((one) => typeof one === 'string' && one));
  for (const one of folders) list.push(join(one, IDEOGRAM_DIR));
  const comfy = mossFolder();
  if (comfy) list.push(join(comfy, 'ComfyUI', 'models'));
  return [...new Set(list.map((one) => resolve(one)))];
}

/** The first Ideogram root with all three required files; else the one missing the fewest. */
function ideogramWeightsNow() {
  const roots = ideogramRoots();
  let best = ideogramWeightsAt(roots[0] ?? '', inspect);
  for (const root of roots) {
    const seen = ideogramWeightsAt(root, inspect);
    if (seen.missing.length === 0) return seen;
    if (seen.missing.length < best.missing.length) best = seen;
  }
  return best;
}

/** Ideogram 4.6 的三个必需文件都在盘上，模型下拉里才出现它。 */
export function ideogramReadyNow() {
  return ideogramWeightsNow().missing.length === 0;
}

/**
 * ComfyUI 认的模型类别目录（`models` 下面那一层）。生成 extra-model-paths 时按这些名字找。
 */
const MODEL_CATEGORIES = COMFY_CATEGORIES;

/**
 * 必须真的出现在 `ComfyUI/models/<名字>` 的那几套权重：3D 的两个自定义节点（UniRig 绑骨、MIA 姿态）按固定布局读
 * 这两个文件夹，而它们不是 ComfyUI 的类别名，extra_model_paths 挂不上。清单一项是权重仓里的相对路径，一项是
 * ComfyUI 那边的文件夹名。
 * @type {[string, string][]}
 */
const MODEL_LINKS = [['3D/unirig', 'unirig'], ['3D/mia', 'mia']];

/**
 * 该挂给 ComfyUI 的权重目录：这次要用的 root，加上偏好里的每一个 modelFolder（含它下面一两层里自己带
 * `diffusion_models` / `vae` 的模型包，比如 `F:\HAIM\Ideogram-4.6`）。一份文件里每个目录一段，ComfyUI 全挂上，
 * 于是超分、Ideogram、视频、3D 的权重在同一个进程里都找得到——不用为了换一种生成重启 ComfyUI。
 * @param {string} root
 * @returns {Array<{ at: string, cats: string[] }>}
 */
/** @type {Map<string, { at: number, list: Array<{ at: string, cats: string[], preferred?: boolean }> }>} */
const modelSectionsCache = new Map();
const MODEL_SECTIONS_TTL_MS = 15000;

/** @param {string} root */
function modelSections(root) {
  const prefs = readPrefs();
  const stamp = JSON.stringify([root, prefs.modelRoot, prefs.libraryRoot, prefs.modelFolders, prefs.imageWeightRoots, prefs.weightCacheGB]);
  const key = root + '|' + stamp;
  const hit = modelSectionsCache.get(key);
  if (hit && Date.now() - hit.at < MODEL_SECTIONS_TTL_MS) return hit.list;
  const list = computeModelSections(root, prefs);
  if (modelSectionsCache.size > 16) modelSectionsCache.clear();
  modelSectionsCache.set(key, { at: Date.now(), list });
  return list;
}

/**
 * @param {string} root @param {ReturnType<typeof readPrefs>} prefs
 * @returns {Array<{ at: string, cats: string[], preferred?: boolean }>}
 */
function computeModelSections(root, prefs) {
  const isSvc = (/** @type {string} */ p) => { try { return isServiceInstall(p); } catch { return false; } };
  /** @type {string[]} */
  const roots = [];
  for (const one of [root, prefs.modelRoot, prefs.libraryRoot, ...(prefs.modelFolders ?? []), ...(prefs.imageWeightRoots ?? []), ...weightRoots()]) {
    if (typeof one !== 'string' || !one || !existsSync(one) || isSvc(one)) continue;
    roots.push(one);
  }
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {Array<{ at: string, cats: string[], preferred?: boolean }>} */
  const list = [];
  const add = (/** @type {string} */ dir, /** @type {boolean} */ preferred = false) => {
    let at = '';
    try { at = resolve(dir); } catch { return; }
    const key = at.toLowerCase();
    if (seen.has(key) || !existsSync(at)) return;
    seen.add(key);
    const cats = MODEL_CATEGORIES.filter((cat) => existsSync(join(at, cat)));
    if (cats.length) list.push({ at, cats, ...(preferred ? { preferred: true } : {}) });
  };
  const DIR_SKIP = new Set(['node_modules', '__pycache__', '.git', 'python_embeded', 'src', 'src2', 'bin', 'lib', 'include']);
  /** @param {string} dir */
  const dirs = (dir) => {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((one) => (one.isDirectory() || one.isSymbolicLink()) && !one.name.startsWith('.') && !DIR_SKIP.has(one.name.toLowerCase()))
        .map((one) => join(dir, one.name))
        .filter((p) => { try { return statSync(p).isDirectory() && !isSvc(p); } catch { return false; } });
    } catch { return []; }
  };
  /* 热权重缓存挂最前，且写成 is_default：ComfyUI 自带的 extra_model_paths.yaml 先被读、总仓已经登记在里面，
     只有 is_default 的段才会被 folder_paths 插到列表最前（见 weight-cache.mjs 的 yamlSection） */
  const cacheRoot = prefs.weightCacheGB > 0 && cacheWorthIt() ? cacheDirNow(prefs) : '';
  if (cacheRoot) add(cacheRoot, true);
  for (const one of roots) {
    add(one);
    for (const sub of dirs(one)) {
      add(sub);
      for (const inner of dirs(sub)) add(inner);
    }
  }
  return list;
}

/**
 * 这一轮要不要挂热权重缓存 —— **2026-12-24 改：库在本机盘上就不挂**。
 *
 * 缓存层（weight-cache.mjs）是给共享盘库搭的：网络盘上读 12.7 GB 读不起（实测一张图 217 s），
 * 先搬到本机 NVMe 再算才降到 20 s 级。库整体搬回本机盘以后，这份预热只是把同一批文件在本机盘之间
 * 再抄一遍：机械盘抄机械盘零收益、白占 12.7 GB（本机 D 盘就撞上过，还只剩 14 GB 空）；
 * 只有抄到系统 SSD 才有意义，而那要吃掉 C 盘十几 GB —— 不该由程序替人决定。
 *
 * 所以：权重根里**没有一个网络卷**就不预热也不挂 extra_model_paths，首次出图直接从库里读，
 * 之后靠 ComfyUI 常驻显存复用。想用 SSD 缓存层的人显式开 `HHAI_WEIGHT_CACHE=1`，`=0` 强制关。
 * @returns {boolean}
 */
function cacheWorthIt() {
  return weightCacheWorthIt(process.env.HHAI_WEIGHT_CACHE, weightRoots().some((one) => isNetworkDrive(one)));
}

/** 纯判定：`HHAI_WEIGHT_CACHE=0/1` 强制开关优先；未指定时只有权重根含网络卷才值得预热缓存层。 */
/** @param {string | undefined} envValue @param {boolean} hasNetworkRoot */
export function weightCacheWorthIt(envValue, hasNetworkRoot) {
  if (envValue === '0') return false;
  if (envValue === '1') return true;
  return Boolean(hasNetworkRoot);
}

/** A file ComfyUI reads its models through, pointing at the weights where they are (they are never copied): passed as
 * `--extra-model-paths-config`. @param {string} root
 */
export function extraModelPaths(root) {
  const at = join(studioHome(), 'moss-extra-model-paths.yaml');
  mkdirSync(dirname(at), { recursive: true });
  const lines = ['# HHAIStudio 生成：ComfyUI 的权重都挂在这几个目录（删掉无妨：下次生成会重建）'];
  modelSections(root).forEach((section, i) => { lines.push(...yamlSection(i, section)); });
  writeFileSync(at, lines.join('\n'), 'utf8');
  return at;
}

/**
 * 把 ComfyUI 目录里自带的 `extra_model_paths.yaml` **底稿**按当前库根重写一遍（2026-12-27）。
 *
 * 为什么要有：这份底稿是「有人直接起 ComfyUI」或自定义节点读的那一份，以前写死过 `F:/HMXK/...`；
 * 库搬盘、换到新电脑以后它就指向不存在的目录，模型看起来全"消失"。Studio 自己的生成走 studioHome 下那份
 * （{@link extraModelPaths}，以 `--extra-model-paths-config` 传入），不依赖这个文件，所以这里只是顺手把
 * 底稿对齐当前库根：库内那份 + 本机运行时副本那份（如果 ComfyUI 是从副本起的）。写不进去
 * （只读共享、文件被占用）就跳过，不影响生成。
 * @param {string} root 扫描出来的库根
 * @returns {string[]} 实际重写了内容的文件（已经一致的不算）
 */
export function refreshComfyDraft(root) {
  const at = String(root ?? '').trim();
  if (!at) return [];
  const lines = [
    '# HHAIStudio 生成：库内 ComfyUI 的权重外挂路径底稿（每次「扫描模型总目录」按当前库根重写）',
    '# 应用生成时用 %USERPROFILE%\\.hhai-studio\\moss-extra-model-paths.yaml（--extra-model-paths-config 传入），',
    '# 这个文件是给「直接起 ComfyUI」或自定义节点用的底稿。',
  ];
  modelSections(at).forEach((section, i) => { lines.push(...yamlSection(i, section)); });
  const text = lines.join('\n');
  /** @type {string[]} */
  const targets = [join(at, 'runtime', 'comfyui', 'ComfyUI', 'extra_model_paths.yaml')];
  /* 本机运行时副本（`%LOCALAPPDATA%` 下的那套，见 runtimeRoot）也是同一份底稿，一起对齐。
     刻意不用 mossFolder()：它最后会兜底到库根，那就成了同一个文件写两遍。 */
  try {
    const copy = comfyRootIn(runtimeRoot());
    if (copy) {
      const local = join(copy, 'extra_model_paths.yaml');
      if (!targets.some((one) => resolve(one).toLowerCase() === resolve(local).toLowerCase())) targets.push(local);
    }
  } catch { /* 只是「本机副本在哪」的猜测，问不到就只管库内那份 */ }
  /** @type {string[]} */
  const done = [];
  for (const target of targets) {
    try {
      if (!existsSync(dirname(target))) continue;
      const before = existsSync(target) ? readFileSync(target, 'utf8') : '';
      if (before === text) continue;
      writeFileSync(target, text, 'utf8');
      done.push(target);
    } catch { /* 只读盘、文件被占用：底稿不改也不影响生成 */ }
  }
  return done;
}

/** What ComfyUI's own error means for the person, in one line: never its traceback. @param {unknown} raw */
export function humanError(raw) {
  const said = typeof raw === 'string' ? raw : '';
  if (!said) return null;
  if (/out of memory|OutOfMemory|显存|内存/i.test(said)) return '显存或内存不够；关掉占显存的程序，或把分辨率降到 768×768 再试。';
  if (/must match the size of tensor|window_attention/i.test(said)) {
    return '这台显卡跑不了 RelayVSR 的 Flash 解码器：它要 Triton 融合核（30 系以上），退回的纯 torch 实现在窗口注意力上会报尺寸不匹配；超分模型换成 Kandinsky SR 2.0 就能跑。';
  }
  if (/cuda/i.test(said)) return '显卡（CUDA）不可用，MOSS-Image 没能加载模型；更新显卡驱动，或把 ComfyUI 切到 CPU（会很慢）。';
  if (/address already in use|EADDRINUSE|端口|port/i.test(said)) return `端口 ${mossPort()} 已被其它程序占用；关掉占用它的程序，或在设置里换一个端口。`;
  return 'MOSS-Image 报告了一个错误；看日志中的 moss.log，重启后再试。';
}

/**
 * The state of the service, as the page shows it.
 * @returns {Promise<MossStatus>}
 */
export async function mossStatus() {
  const folder = mossFolder();
  const configured = hasComfyUI(folder);
  const port = mossPort();
  const weights = weightsNow();
  const found = { dit: Boolean(weights.found.dit), clip: Boolean(weights.found.clip), vae: Boolean(weights.found.vae) };
  const missing = weights.missing.map((one) => one.file);
  const running = await live(port);
  const ready = running && missing.length === 0;
  const loading = running && !ready;
  const error = humanError(own.error);
  const message = error
    ?? (!configured ? '没有找到 ComfyUI 运行时；在 设置 → 服务 → 本机服务 里指定 ComfyUI 文件夹（要有 python_embeded 与 ComfyUI 两个子目录）。'
      : missing.length ? `还缺 ${missing.length} 个权重文件：${missing.join('、')}；在 设置 → 服务 → 本机服务 里指定权重文件夹。`
        : loading ? 'ComfyUI 已启动，正在加载模型…'
          : ready ? 'MOSS-Image 已就绪。'
            : 'ComfyUI 没有运行；生成时会自动启动（首次加载约 1–3 分钟）。');
  return { folder, configured, running, ready, loading, progress: null, message, port, license: MOSS_LICENSE,
    engineOurs: Boolean(own.child && own.pid),
    weights: found, weightsRoot: weights.root, idle: mossIdleState(), cache: await cacheStatus(cacheDir(readPrefs())),
    cacheWarm: weightWarmState(), vramReserve: vramReserve(),
    ...(missing.length ? { missing } : {}), ...(error ? { error } : {}),
    runtime: { installed: Boolean(comfyRootIn(runtimeRoot())), target: runtimeRoot(), version: COMFY_RUNTIME.version, bytes: COMFY_RUNTIME.bytes } };
}

/**
 * 权重仓里那几套「ComfyUI 自定义节点按固定名字取、extra_model_paths 覆盖不到」的权重（3D 的 UniRig 与 MIA）：
 * 节点代码直接读 `ComfyUI/models/<名字>`，所以从权重仓做目录联接（junction：不复制、不占空间、进程重启也还在）。
 * 换机器时只要权重仓在，这一步自动补上，不需要手工建链接。任何失败只写日志——真缺文件时 ComfyUI 会自己报。
 * @param {string} [folder] @returns {string[]} 这次补上的链接
 */
export function ensureModelLinks(folder = mossFolder()) {
  /** @type {string[]} */
  const done = [];
  const models = folder ? join(folder, 'ComfyUI', 'models') : '';
  const root = String(readPrefs().modelRoot || readPrefs().libraryRoot || '');
  if (!models || !root || !existsSync(models)) return done;
  for (const [rel, name] of MODEL_LINKS) {
    const from = join(root, ...rel.split('/'));
    const at = join(models, name);
    if (!existsSync(from)) continue;
    try {
      /* 换盘符拷库时，旧的 junction 可能还指着 F:\...（已失效或指错根）：
         联接本体要用 lstat 判断（existsSync 对断链 junction 返回 false 却会占着名字让 symlinkSync 报 EEXIST）。
         真实目录不动；是 junction/软链且指向不对时才删掉联接本身重建。 */
      const stat = lstatSync(at, { throwIfNoEntry: false });
      if (stat) {
        if (!stat.isSymbolicLink()) continue;
        let target = '';
        try { target = realpathSync(at); } catch { /* broken junction */ }
        let wanted = '';
        try { wanted = realpathSync(from); } catch { wanted = resolve(from); }
        if (target && resolve(target).toLowerCase() === resolve(wanted).toLowerCase()) continue;
        rmSync(at, { force: true });
      }
      symlinkSync(from, at, 'junction');
      done.push(`${name} -> ${from}`);
      logLine(`model link: ${name} -> ${from}`);
    } catch (e) {
      logLine(`model link failed: ${name} -> ${from}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return done;
}

/** 正在跑的那一次缓存搬运（同一时刻只搬一份，重复调用拿同一个 Promise）。 @type {Promise<any> | null} */
let warming = null;

/** 缓存搬运的当前状态，只给状态接口与日志看（不参与生成判定）。 @type {{ state: 'off' | 'idle' | 'waiting' | 'copying' | 'done' | 'failed', dir: string, budgetBytes: number, file: string, fileBytes: number, bytesDone: number, files: number, startedAt: number | null, finishedAt: number | null, error: string, restart: '' | 'pending' | 'done' | 'failed' | 'skipped:busy' | 'skipped:not-ours', audit: { files: number, hashed: number, bad: number, verifiedAt: number } | null }} */
const warmState = { state: /** @type {'idle' | 'off' | 'waiting' | 'copying' | 'done' | 'failed'} */ ('idle'), dir: '', budgetBytes: 0, file: '', fileBytes: 0, bytesDone: 0, files: 0,
  startedAt: null, finishedAt: null, error: '', restart: /** @type {'' | 'pending' | 'done' | 'failed' | 'skipped:busy' | 'skipped:not-ours'} */ (''),
  audit: /** @type {{ files: number, hashed: number, bad: number, verifiedAt: number } | null} */ (null) };

/** A copy is worth waiting for only when nobody is generating: both read the same disks. */
const WARM_IDLE_GAP_MS = 12_000;

/**
 * 等到引擎真的闲下来（连续 `gap` 毫秒没有任务在跑）再搬下一个文件。搬运读的是权重总仓、写的是缓存盘，
 * 和出图读权重抢同一块盘：出图在跑时搬，那一张图的加载时间会被拉长一倍，宁可晚点建缓存。
 * @param {number} [gap] @param {number} [capMs] 等太久就不搬了（返回 false），下次启动再来
 */
async function waitEngineIdle(gap = WARM_IDLE_GAP_MS, capMs = 30 * 60 * 1000) {
  const until = Date.now() + capMs;
  while (Date.now() < until) {
    if (activeRuns > 0) { await sleep(2000); continue; }
    await sleep(gap);
    if (activeRuns === 0) return true;
  }
  return false;
}

/** 状态接口里的那一块（拷贝一份，别把内部对象交出去）。 @returns {typeof warmState} */
export function weightWarmState() { return { ...warmState }; }

/** 缓存搬完后先让引擎安静这么久再重启：刚落图的那几秒用户可能在连点，重启要挑没人用的时候。 */
const CACHE_RESTART_IDLE_MS = 30_000;

/**
 * 缓存搬完，重启一次 ComfyUI 让它真的读到新 YAML（`extra_model_paths` 只在启动时读一次）。
 *
 * 只在**自己起的引擎、连续 30 s 没有任务**时做；有任何任务在跑就放弃（下次启动自然生效）。
 * 重启代价：引擎 ~20–60 s 不可用、下一张图重新加载权重（命中缓存时 5–8 s），所以绝不打断正在跑的任务。
 * @returns {Promise<'done' | 'skipped:busy' | 'skipped:not-ours' | 'failed'>}
 */
async function restartForCache() {
  if (!own.child || !own.pid) return 'skipped:not-ours';
  await sleep(CACHE_RESTART_IDLE_MS);
  if (activeRuns > 0 || !holdsLease('comfy')) return 'skipped:busy';
  if (!own.child || !own.pid) return 'skipped:not-ours';
  const port = mossPort();
  logLine('cache: weights are in place — restarting ComfyUI so the next picture reads them');
  try {
    await stopMoss();
    for (let i = 0; i < 40 && await live(port); i++) await sleep(500);
    await startMoss({ waitMs: START_WAIT_MS });
    logLine('cache: ComfyUI restarted with the cache in front of the store');
    return 'done';
  } catch (e) {
    logLine(`cache: restart failed: ${e instanceof Error ? e.message : String(e)} — the cache applies on the next start`);
    return 'failed';
  }
}

/**
 * 把出图用的几个热文件搬进系统盘缓存（weight-cache.mjs）。第一次要读 12.7 GB 的机械盘、写 NVMe，约两分钟；
 * 之后每次启动只是扫一遍目录，什么都不做。
 *
 * 两个约束（2026-12-21 B-2 实测后加的）：
 *   1. **不能和引擎启动同时搬**：Python/显卡库的冷启动与 12.7 GB 复制抢同一块盘时，`startMoss` 的冷启动等待窗
 *      等待窗会被拖爆（旧行为 `void warmHotWeights()` 与 spawn 并行，两次实测首图直接失败）。
 *      所以调用点从 spawn 之前挪到了 ready 之后。
 *   2. **不能和出图同时搬**：每搬一个文件之前先 `waitEngineIdle()`。
 * 刻意仍**不 await**：第一张图慢一点，但从第二张开始就是从 NVMe 读了（每次生成完都会卸载模型，收益每张都吃得到）。
 * @returns {Promise<{ copied: string[], kept: string[], skipped: { file: string, why: string }[] } | null>}
 */
export function warmHotWeights() {
  if (warming) return warming;
  const prefs = readPrefs();
  const budget = cacheBudgetBytes(prefs);
  if (!budget) { warmState.state = 'off'; return Promise.resolve(null); }
  /* 库在本机盘上时不预热（同 cacheWorthIt 的注释）：否则每次启动都会把 12.7 GB 再抄一遍 */
  if (!cacheWorthIt()) { warmState.state = 'off'; return Promise.resolve(null); }
  const dir = cacheDirNow(prefs);
  Object.assign(warmState, { state: 'waiting', dir, budgetBytes: budget, file: '', fileBytes: 0, bytesDone: 0,
    files: 0, startedAt: Date.now(), finishedAt: null, error: '' });
  /* 进度按缓存目录的实际字节数算（5 个文件，扫一遍目录很便宜）：复制中途也有进展可看 */
  const tick = setInterval(() => {
    if (warmState.state !== 'waiting' && warmState.state !== 'copying') return;
    void cacheStatus(dir).then((seen) => { warmState.bytesDone = seen.bytes; warmState.files = seen.files.length; }).catch(() => {});
  }, 3000);
  tick.unref?.();
  warming = (async () => {
    await sweepPartials(dir);
    const got = await warmCache({ sources: weightRoots(), dir, budgetBytes: budget, log: logLine,
      beforeCopy: async (one) => {
        warmState.state = 'waiting';
        if (!(await waitEngineIdle())) throw new Error('引擎一直在出图，这次不搬了');
        warmState.state = 'copying';
        warmState.file = one.file;
        warmState.fileBytes = one.bytes;
      },
      onProgress: (one) => { if (one.phase === 'done') { warmState.file = ''; warmState.fileBytes = 0; } },
    });
    logLine(`cache: ${got.copied.length} copied, ${got.kept.length} kept, ${got.skipped.length} skipped (budget ${(budget / 1024 ** 3).toFixed(0)} GB, ${dir})`);
    for (const one of got.skipped) logLine(`cache: skip ${one.file}: ${one.why}`);
    return got;
  })().then(async (got) => {
    /* 收尾时再扫一次：3 s 一次的采样可能停在最后一个文件改名之前，状态里的字节数必须是真数 */
    try {
      const seen = await cacheStatus(dir);
      warmState.bytesDone = seen.bytes;
      warmState.files = seen.files.length;
    } catch { /* 目录读不到就保留最后一次采样 */ }
    warmState.state = 'done';
    warmState.finishedAt = Date.now();
    warmState.file = '';
    warmState.fileBytes = 0;
    /* 内容级底账（B-4）：补齐/核对每个缓存文件的 SHA-256，清单落在缓存根的 manifest.json。
       24 小时内且尺寸没变的条目不重算，所以正常启动只是读一份小 JSON。 */
    void auditCache(dir, { sources: weightRoots(), log: logLine })
      .then((got) => { warmState.audit = { files: got.files, hashed: got.hashed, bad: got.bad.length, verifiedAt: got.verifiedAt }; })
      .catch((e) => logLine(`cache: audit failed: ${e instanceof Error ? e.message : String(e)}`));
    /* 新搬进来的文件这次引擎还看不到（ComfyUI 只在启动时读 extra_model_paths）：挑空闲时重启一次，
       否则用户得等到下次开应用才吃到收益。没有新文件就什么都不做。 */
    if (got.copied.length) {
      warmState.restart = 'pending';
      void restartForCache().then((how) => { warmState.restart = how; });
    }
    return got;
  }).catch((e) => {
    warmState.state = 'failed';
    warmState.error = e instanceof Error ? e.message : String(e);
    warmState.finishedAt = Date.now();
    logLine(`cache: warm failed: ${warmState.error}`);
    return null;
  }).finally(() => { clearInterval(tick); warming = null; });
  return warming;
}

/**
 * Start ComfyUI if it is not answering, and wait until it does (its weights load with the first workflow, so ready
 * means "answers", not "model loaded").
 *
 * `needImageWeights: false` is for the video path: it shares this ComfyUI but needs the five H3 weights instead of
 * MOSS's three, so a folder set up only for video must still be able to start the engine.
 * @param {{ waitMs?: number, needImageWeights?: boolean, weightsRoot?: string }} [options]
 */
export async function startMoss(options = {}) {
  if (starting) return starting;
  starting = startMossOnce(options);
  try { return await starting; } finally { starting = null; }
}

/**
 * Start ComfyUI if it is not answering, and wait until it does (its weights load with the first workflow, so ready
 * means "answers", not "model loaded").
 * @param {{ waitMs?: number, needImageWeights?: boolean, weightsRoot?: string }} [options]
 */
async function startMossOnce({ waitMs = START_WAIT_MS, needImageWeights = true, weightsRoot = '' } = {}) {
  const folder = mossFolder();
  const python = pythonOf(folder);
  const weights = weightsNow();
  if (!python) {
    throw new LocalError('engine-missing', '没有找到 ComfyUI 运行时。', '在 设置 → 服务 → 本机服务 里指定 ComfyUI 文件夹（里面有 python_embeded\\python.exe 与 ComfyUI\\main.py）。');
  }
  if (needImageWeights && weights.missing.length) {
    throw new LocalError('weights-missing', `MOSS-Image 还缺 ${weights.missing.length} 个权重文件。`, `把 ${weights.missing.map((one) => one.file).join('、')} 放到权重文件夹（默认在 ComfyUI 的 models 文件夹），或指定已有权重的文件夹。`);
  }
  /* 3D 那两个节点只认 ComfyUI/models 下的固定名字：启动前从权重仓补齐目录联接（幂等，失败只记日志） */
  ensureModelLinks(folder);
  /* 缓存搬运**不在这里**：它和 Python 冷启动抢同一块盘，会让下面的 180 s 等待超时（见 warmHotWeights 注释）。 */
  const port = mossPort();
  const root = weightsRoot || weights.root;
  /* 图片也走 smart memory：权重留在内存里（DynamicVRAM 按需流式进出显存），下一张只需要从内存重新装，
     不再把 12.7 GB 权重从机械盘读一遍。只有真遇到显存不足，才把 evictImageSmart 置起来、退回逐次卸载的
     老行为；GGUF 编码器的 fp32 反量化尖峰不在这里：图片固定用原生 w4a8 编码器。 */
  const smartMemory = needImageWeights
    ? imageSmartMemory()
    : videoWeightsAt(root, inspect).loaders?.clip === 'native';
  /* 图片与视频共用这一个 ComfyUI 进程，而显存策略是启动参数：切换类型后策略不同就重启一次，别让 GGUF 视频
     继承图片的常驻模式（12 GB 卡会 OOM），也别让图片继续背着逐次卸载的老参数。 */
  if ((await live(port)) && own.child && own.smartMemory !== smartMemory) {
    logLine(`engine memory mode ${own.smartMemory ? 'smart' : 'evict'} -> ${smartMemory ? 'smart' : 'evict'}: restarting ComfyUI`);
    await stopMoss();
    for (let i = 0; i < 20 && await live(port); i++) await sleep(500);
  }
  if (!(await live(port))) {
    /* “端口被占”只能是别人的进程。我们自己起的引擎在刚 ready 的那几百毫秒里，/system_stats 可能两秒不回
       （Windows 上首轮静态资源与系统信息一起挤），这时若按端口占用报错，用户看到的就是一句完全错误的
       “端口已被其它程序占用”，而引擎其实好端端在跑。有自己 child 的时候只等，不再 spawn、也不判占用。 */
    const ours = Boolean(own.child && own.pid);
    if (!ours && (await portOpen(port))) throw new LocalError('port-busy', `端口 ${port} 已被其它程序占用，ComfyUI 没法启动。`, '关掉占用该端口的程序，或在设置里换一个端口。');
    /* 这张卡多大：≥16 GB 默认让 ComfyUI 把模型留在显存（--highvram），12 GB 与问不到显存维持 auto */
    if (!ours) spawnSidecar(folder, python, port, root, smartMemory, await vramGb());
  }
  const epoch = stopEpoch;
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (own.stopping || stopEpoch !== epoch) {
      throw new LocalError('engine-stopped', 'ComfyUI 的启动已取消。', '应用正在关闭或引擎刚被手动停止；需要使用时再点启动。');
    }
    if (await live(port)) {
      if (own.stopping || stopEpoch !== epoch) {
        throw new LocalError('engine-stopped', 'ComfyUI 的启动已取消。', '应用正在关闭或引擎刚被手动停止；需要使用时再点启动。');
      }
      own.error = null;
      /* 引擎已经能应答、盘空出来了，这时候才搬缓存：先起后搬，启动窗里没有第二个读盘的进程 */
      if (needImageWeights) void warmHotWeights();
      return { ok: true, ...(await mossStatus()) };
    }
    if (own.error && !(await live(port))) {
      throw new LocalError('engine-failed', own.error, '检查 ComfyUI 的目录、显卡驱动与内存；日志在 ~/.hhai-studio/logs/moss.log。');
    }
    await sleep(800);
  }
  throw new LocalError('timeout', `ComfyUI 在 ${Math.round(waitMs / 1000)} 秒内没有回应。`, '第一次启动要加载 Python 与显卡库，再等一会儿；反复失败看 moss.log。');
}

/**
 * ComfyUI decides how much of each model belongs on the GPU. In particular, do not force `--lowvram`: on the
 * pinned runtime that flag runs the text encoder on the CPU whenever DynamicVRAM is unavailable, even on a 12 GB
 * card. `auto` and `normal` therefore add no VRAM-capacity flag; the others are explicit escape hatches.
 *
 * `--disable-smart-memory` makes ComfyUI drop every model as soon as a workflow ends. Pictures and native-encoder
 * video keep their weights in memory between runs and skip the cold load; a GGUF text encoder still evicts, else a
 * 12 GB card OOMs. The native
 * int8_convrot encoder has no such spike — it loads through ComfyUI's mixed-precision int8 kernels, staged by
 * DynamicVRAM in ~35 s — so pictures and video never pay a cold load for a second run.
 *
 * `HHAI_COMFYUI_SMART_MEMORY=1` forces residency, `=0` forces eviction; both override the per-path choice.
 * @param {string} folder @param {number} port @param {string} modelPaths @param {string} [mode]
 * @param {{ smartMemory?: boolean, reserveVram?: boolean, vramGb?: number | null }} [options]
 */
export function comfyArguments(folder, port, modelPaths, mode = undefined, options = {}) {
  const flags = { auto: [], normal: [], low: ['--lowvram'], high: ['--highvram'], cpu: ['--cpu'] };
  const asked = typeof mode === 'string' ? mode : comfyVramMode(options.vramGb);
  const selected = Object.hasOwn(flags, asked) ? asked : 'auto';
  const envSmart = process.env.HHAI_COMFYUI_SMART_MEMORY;
  const smart = envSmart === '1' ? true : envSmart === '0' ? false : options.smartMemory === true;
  const memory = smart ? [] : ['--disable-smart-memory'];
  // Optional GB limits for shared cards. An unset value keeps ComfyUI's hardware-specific default.
  if (selected !== 'cpu') {
    /* 预留显存的来源按优先级只取一个：有效的外部环境变量 > 设置页开关 > 不写。
       开关打开写的就是这一档 2.5 GB（`--reserve-vram 2.5`），关掉时参数与出厂一致；
       间距用 HHAI_COMFYUI_HEADROOM_GB 是另一个参数，这里不动它。 */
    const plan = vramReserve(options.reserveVram);
    if (plan.gb !== null) memory.push('--reserve-vram', String(plan.gb));
    for (const [key, flag] of [['HHAI_COMFYUI_HEADROOM_GB', '--vram-headroom']]) {
      const value = Number(process.env[key]);
      if (Number.isFinite(value) && value > 0 && value <= 4) memory.push(flag, String(value));
    }
  }
  return [join(folder, 'ComfyUI', 'main.py'), '--listen', '127.0.0.1', '--port', String(port),
    ...flags[/** @type {keyof typeof flags} */ (selected)], ...memory, '--disable-auto-launch', '--extra-model-paths-config', modelPaths];
}

/**
 * comfy_kitchen 的 CUDA 后端在 PyTorch cu128 下被 ComfyUI 0.46 `quant_ops.py` 按版本号硬禁用（<13 一律 disable），
 * MOSS int8_convrot 因此退回反量化后 fp32 manual cast 采样。2060 实测开启后 20 步采样 ~125s → ~43s、热态出图 133s → 56s。
 * 默认开启；`HHAI_MOSS_CK_CUDA=0` 或偏好 `mossCkCuda:false` 可退回原生。comfy_kitchen 自带逐算子 compute_capability 检查，不支持的算子仍回退 eager。
 * @param {string | undefined} [envVal] @param {boolean | undefined} [prefVal]
 */
export function mossCkCudaEnabled(envVal = process.env.HHAI_MOSS_CK_CUDA, prefVal = undefined) {
  if (envVal === '0') return false;
  if (envVal === '1') return true;
  const pref = typeof prefVal === 'boolean' ? prefVal : readPrefs().mossCkCuda !== false;
  return pref;
}

export function comfyCkLauncherPath() {
  return join(studioHome(), 'runtime', 'moss-ck-launcher.py');
}

/**
 * 包装脚本必须顶层零 comfy/torch import（否则在 main.py 设 PYTORCH_CUDA_ALLOC_CONF 前初始化 CUDA 触发 allocator 断言）。
 * 后台线程等 HTTP /system_stats 就绪后再 enable：不能在 sys.modules 刚出现 comfy.quant_ops 时就动手——
 * Python 先入 sys.modules 再执行模块体，那时 quant_ops 第 26 行的 disable 还没跑完，抢先 enable 会被随后覆盖或提前 return。
 */
export const MOSS_CK_LAUNCHER_SOURCE = [
  '# Generated by HHAIStudio moss.mjs — do not edit by hand.',
  'import os, sys, runpy, threading, time, urllib.request',
  '',
  'def _port(argv):',
  '    for i, a in enumerate(argv):',
  '        if a == "--port" and i + 1 < len(argv):',
  '            return argv[i + 1]',
  '        if a.startswith("--port="):',
  '            return a.split("=", 1)[1]',
  '    return "8188"',
  '',
  'def _arm(url):',
  '    deadline = time.time() + 900',
  '    while time.time() < deadline:',
  '        try:',
  '            with urllib.request.urlopen(url, timeout=2) as resp:',
  '                if resp.status == 200:',
  '                    import comfy_kitchen as ck',
  '                    ck.enable_backend("cuda")',
  '                    print("[HHAI] comfy_kitchen CUDA backend enabled = %s" % ck.registry.is_available("cuda"), flush=True)',
  '                    return',
  '        except Exception:',
  '            pass',
  '        time.sleep(1)',
  '',
  '_rest = sys.argv[1:]',
  'if os.environ.get("HHAI_MOSS_CK_CUDA") == "1":',
  '    threading.Thread(target=_arm, args=("http://127.0.0.1:%s/system_stats" % _port(_rest),), daemon=True).start()',
  '',
  '_main = os.path.abspath(_rest[0])',
  '_dir = os.path.dirname(_main)',
  'sys.path.insert(0, _dir)',
  'os.chdir(_dir)',
  'sys.argv = [_main] + _rest[1:]',
  'runpy.run_path(_main, run_name="__main__")',
  '',
].join('\n');

export function writeMossCkLauncher() {
  const path = comfyCkLauncherPath();
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path) || readFileSync(path, 'utf8') !== MOSS_CK_LAUNCHER_SOURCE) writeFileSync(path, MOSS_CK_LAUNCHER_SOURCE, 'utf8');
  return path;
}

/**
 * 多大的卡才默认让 ComfyUI 把模型留在显存里：16 GB 起（perf-profile 的 xxl / max 档）。12 GB 与问不到显存都维持
 * `auto`，本机实测的那一套一字不动。
 *
 * 数字只有一处定义（`src/hardware-profile.mjs` 的 `COMFY_HIGHVRAM_MIN_GB`）：48 GB、96 GB、128 GB 都是同一档，
 * 更大的卡不需要第二档——它们要的是“权重别卸回主机内存”，这件事 `--highvram` 一件就够。
 */
export const HIGHVRAM_MIN_GB = COMFY_HIGHVRAM_MIN_GB;

/**
 * 这台卡该用 ComfyUI 的哪一档显存策略。优先级：
 * 显式 `HHAI_COMFYUI_VRAM_MODE`（auto / normal / low / high / cpu 原样，无效值由 comfyArguments 落回 auto）
 * > `HHAI_COMFYUI_AUTO_HIGHVRAM=0` 关掉自动常驻 > 显存 ≥16 GB 走 `high` > 其余 `auto`。
 *
 * 为什么大卡要 `--highvram`：ComfyUI 默认开 DynamicVRAM（`cli_args.py:339`），模型用完卸回主机内存、下次再装；
 * 而 `--highvram` 让它用完留在显存（`:171`）。48 GB 的卡上权重（MOSS 12.7 GB / H3 20 GB+）本来装得下，留在显存
 * 换来的是第二次生成不再冷加载。
 * @param {number | null} [vram] 这张卡的总显存 GiB（`vramGb()`）；null＝问不到
 * @param {string} [env] 显式策略（默认读环境变量）
 */
export function comfyVramMode(vram = null, env = process.env.HHAI_COMFYUI_VRAM_MODE) {
  const asked = typeof env === 'string' ? env.trim().toLowerCase() : '';
  if (asked) return asked;
  if (process.env.HHAI_COMFYUI_AUTO_HIGHVRAM === '0') return 'auto';
  const gb = typeof vram === 'number' && Number.isFinite(vram) ? vram : null;
  return gb !== null && gb >= HIGHVRAM_MIN_GB ? 'high' : 'auto';
}

/**
 * @param {string} folder @param {number} port @param {string} modelPaths
 * @param {{ smartMemory?: boolean, reserveVram?: boolean, ckCudaEnv?: string, ckCudaPref?: boolean, vramGb?: number | null }} [options]
 */
export function comfySpawnPlan(folder, port, modelPaths, options = {}) {
  const args = comfyArguments(folder, port, modelPaths, undefined, options);
  if (!mossCkCudaEnabled(options.ckCudaEnv, options.ckCudaPref)) return { args, envPatch: {} };
  return { args: [comfyCkLauncherPath(), ...args], envPatch: { HHAI_MOSS_CK_CUDA: '1' } };
}

/** 设置页那个开关只提供这一档（G8-C 实测：0.6/1.5 GB 与不预留测不出差别，2.5 GB 峰值降 831 MiB、速度不变）。 */
const RESERVE_VRAM_GB = 2.5;

/**
 * 「为其他程序预留显存」此刻生效的是什么：外部环境变量（有效值 0<x≤4）、设置页开关、还是都没开。
 * 无效的环境变量等同没设——与既有校验一致（只认 0–4 的数字），界面据此提示而不是悄悄改行为。
 * @param {boolean} [pref] 设置页保存的值；不给就现读一次偏好
 * @returns {{ source: 'env' | 'pref' | 'off', gb: number | null, envRaw: string | null, pref: boolean, envValid: boolean }}
 */
export function vramReserve(pref = undefined) {
  const envRaw = process.env.HHAI_COMFYUI_RESERVE_GB ?? null;
  const value = Number(envRaw);
  const envValid = envRaw !== null && envRaw.trim() !== '' && Number.isFinite(value) && value > 0 && value <= 4;
  const on = typeof pref === 'boolean' ? pref : readPrefs().reserveVram === true;
  if (envValid) return { source: 'env', gb: value, envRaw, pref: on, envValid };
  if (on) return { source: 'pref', gb: RESERVE_VRAM_GB, envRaw, pref: on, envValid };
  return { source: 'off', gb: null, envRaw, pref: on, envValid };
}

/**
 * Spawn ComfyUI in a process of its own; its words go to Studio's log, its last lines are kept for a failure.
 * @param {string} folder @param {string} python @param {number} port @param {string} weightsRoot
 * @param {boolean} [smartMemory]
 * @param {number | null} [vram] 这张卡的总显存 GiB（`vramGb()`），决定 ComfyUI 用哪一档显存策略（comfyVramMode）
 */
function spawnSidecar(folder, python, port, weightsRoot, smartMemory = false, vram = null) {
  own.stopping = false;
  own.error = null;
  own.smartMemory = smartMemory;
  saidLines = [];
  let child;
  try {
    const plan = comfySpawnPlan(folder, port, extraModelPaths(weightsRoot), { smartMemory, reserveVram: readPrefs().reserveVram === true, vramGb: vram });
    if (plan.envPatch.HHAI_MOSS_CK_CUDA === '1') writeMossCkLauncher();
    child = spawn(python, plan.args, {
      cwd: join(folder, 'ComfyUI'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...plan.envPatch, PYTHONUNBUFFERED: '1', HF_HUB_OFFLINE: '1' },
    });
  } catch (e) {
    own.error = `ComfyUI 没有启动（${e instanceof Error ? e.message : String(e)}）${tail() ? `：${tail()}` : ''}`;
    logLine(`spawn failed: ${own.error}`);
    /* 只在排查时打堆栈：一屏栈信息对人没用，对「Maximum call stack size exceeded」这种错是唯一的线索 */
    if (process.env.HHAI_DEBUG_SPAWN === '1' && e instanceof Error) logLine((e.stack ?? '').split('\n').slice(0, 16).join('\n'));
    return;
  }
  own.pid = child.pid ?? null;
  own.child = child;
  void assignToEngineJob(child);
  logLine(`started ${python} --port ${port} (pid ${child.pid ?? '?'}) smartMemory=${smartMemory} vramMode=${comfyVramMode(vram)} (card ${vram ?? '?'} GB)`);
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding('utf8');
    stream?.on('data', (chunk) => keepSaid(String(chunk)));
  }
  child.once('error', (e) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    own.error = `ComfyUI 没有启动（${e.message}）${tail() ? `：${tail()}` : ''}`;
    logLine(`spawn failed: ${e.message}`);
  });
  child.once('exit', (code) => {
    if (own.child !== child) return;
    own.pid = null;
    own.child = null;
    logLine(`exited with ${code ?? 'unknown'}`);
    if (!own.stopping && code !== 0) {
      const said = tail();
      own.error = `ComfyUI 启动后立刻退出了（退出码 ${code ?? '未知'}）${said ? `：${said}` : ''}。完整原因见设置 → 服务里的日志（app\\logs）；端口 ${port} 被其它程序占用时也会这样。${driverNoteForSaid(said)}`;
    }
  });
  child.unref();
}

/** Stop the instance Studio started itself, when Studio goes away. */
export function dispose() {
  cancelIdleRelease();
  stopEpoch += 1;
  const child = own.child;
  const pid = own.pid;
  own.stopping = true;
  own.child = null;
  own.pid = null;
  if (!child || !pid) return;
  logLine(`stopping pid ${pid} with Studio`);
  if (process.platform === 'win32') {
    void new Promise((done) => execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => done(undefined)));
  } else {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
}

/** Stop the instance Studio started itself; an instance the person started is left alone. */
export async function stopMoss() {
  cancelIdleRelease();
  stopEpoch += 1;
  const port = mossPort();
  const child = own.child;
  const pid = own.pid;
  if (!child || !pid) return { ok: true, stopped: false, external: await live(port), status: await mossStatus() };
  own.stopping = true;
  try { await fetch(`${base(port)}/interrupt`, { method: 'POST', signal: AbortSignal.timeout(3000) }); }
  catch { /* it may already be gone */ }
  if (process.platform === 'win32') {
    await new Promise((done) => execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => done(undefined)));
  } else {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  own.pid = null;
  own.child = null;
  return { ok: true, stopped: true, status: await mossStatus() };
}

/** The folder the person chose for ComfyUI: absolute, with its Python and main.py. @param {unknown} raw */
export function setMossFolder(raw) {
  const at = typeof raw === 'string' ? raw.trim() : '';
  if (!at || !isAbsolute(at)) throw new LocalError('bad-request', '这个文件夹路径无效。', '选 ComfyUI 便携包的根目录（里面有 python_embeded 与 ComfyUI 两个文件夹）。');
  const folder = resolve(at);
  if (!hasComfyUI(folder)) throw new LocalError('bad-request', '这个文件夹不是 ComfyUI 便携包：里面要有 python_embeded\\python.exe 与 ComfyUI\\main.py。', '选 ComfyUI_windows_portable 这一层文件夹。');
  writePrefs({ mossFolder: folder });
  return folder;
}

/** The folder the person chose for the weights. @param {unknown} raw */
export function setWeightsFolder(raw) {
  const at = typeof raw === 'string' ? raw.trim() : '';
  if (!at || !isAbsolute(at)) throw new LocalError('bad-request', '这个文件夹路径无效。', '选放着 diffusion_models、text_encoders、vae 三个文件夹的那一层，或者它们的总仓。');
  const folder = resolve(at);
  /* 允许直接点名总仓（`F:\HAIM`）：先摊平成真正的权重根，取缺得最少的那个来判断齐不齐；
     一个都不齐时把「选中的那一层」记下来，让状态页照旧说清缺哪几个文件。 */
  let best = /** @type {{ root: string, missing: any[] } | null} */ (null);
  for (const root of expandWeightRoots(folder)) {
    const seen = weightsAt(root, inspect);
    if (!best || seen.missing.length < best.missing.length) best = { root, missing: seen.missing };
  }
  const found = best && best.missing.length === 0 ? best.root : folder;
  writePrefs({ imageWeightRoots: [found, ...weightRoots().filter((one) => one !== found)] });
  if (best && best.missing.length) {
    throw new LocalError('weights-missing', `这个文件夹里还缺 ${best.missing.length} 个权重文件。`, `需要 ${best.missing.map((one) => `${one.folder}\\${one.file}`).join('、')}（找的是 ${best.root}）。`);
  }
  return found;
}

/**
 * 换 ComfyUI 监听的端口：写进偏好。自己起的 ComfyUI 会停下，下次出图自动用新端口；
 * 用户自己开的进程不动（stopMoss 只停 Studio 自己起的那个）。
 * @param {unknown} raw
 */
export async function setMossPort(raw) {
  const port = Math.trunc(Number(raw));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new LocalError('bad-request', '端口要在 1024–65535 之间。', '换一个不常用的端口，例如 8188、8288。');
  }
  writePrefs({ mossPort: port });
  const stopped = await stopMoss();
  return { port, restarted: stopped.stopped, status: stopped.status };
}

/** @param {unknown} taskId @param {Record<string, any>} state @param {symbol} [token] */
function putRun(taskId, state, token) {
  if (typeof taskId !== 'string' || !taskId) return;
  const held = runs.get(taskId);
  /* a late message from an older run of the same taskId must not write over the newer one; a placeholder written
     before the run had a token (the queued line) is not an older run, it is this one: always replaceable */
  if (token !== undefined && held && held.token !== undefined && held.token !== token) return;
  runs.set(taskId, { ...state, ...(token !== undefined ? { token } : {}), at: Date.now() });
  const timer = setTimeout(() => runs.delete(taskId), 300_000);
  timer.unref?.();
  /* 同一个进度也写一份到全局进度表：面板走 `/api/local-models/runs/<taskId>`、画布走 `/api/local-image/runs/<taskId>`，
     两条路读到的阶段与百分比因此是同一份真数据，不用各自再猜 */
  const pct = typeof state.percent === 'number' && Number.isFinite(state.percent) ? state.percent : 0;
  const note = typeof state.message === 'string' ? state.message : '';
  if (state.state === 'running' || state.state === 'queued') reportTask(taskId, 'run', pct, note || undefined);
  if (state.state === 'done') reportTask(taskId, 'write', 100, note || '正在写入文件');
  if (state.state === 'done' || state.state === 'failed') endTask(taskId);
}

/** 连续几次探不到 /history、连 /system_stats 也不通：引擎已经不在了，别把队列堵到 900 秒超时 */
let missingStreak = 0;
/** @param {number} port @param {string} id @returns {Promise<any>} */
async function probeHistory(port, id) {
  const said = await probeJson(`/history/${encodeURIComponent(id)}`, port, 5000).catch(() => null);
  if (said) { missingStreak = 0; return said; }
  missingStreak += 1;
  if (missingStreak < 3) return null;
  const alive = await probeJson('/system_stats', port, 3000).then(() => true).catch(() => false);
  if (alive) return null;
  missingStreak = 0;
  throw new LocalError('engine-unreachable', 'ComfyUI 已经不在了（连不上）。', '重启本地服务后再试；这一单可能还在它的队列里，按任务号查一次。');
}
/** Where a picture is. @param {string} taskId */
export const mossRun = (taskId) => runs.get(taskId) ?? null;

/**
 * 供非 ComfyUI 子进程（例如 Tela 视频）向 `/api/local-image/runs/<taskId>` 汇报实时阶段与百分比，
 * 画布节点 startRun 轮询该端点更新 Run.stage / Run.percent，避免十几分钟只有计时转圈。
 * @param {string} taskId @param {{ state?: string, pct?: number | null, percent?: number | null, stage?: string, message?: string }} s
 */
export function putTaskRunProgress(taskId, s) {
  if (!taskId) return;
  const pct = s.pct ?? s.percent ?? null;
  putRun(taskId, { state: s.state ?? 'sampling', pct, percent: pct, stage: s.stage ?? 'sampling', message: s.message ?? '', timings: { startedAt: Date.now() } });
}

/**
 * 还在跑的生图/生视频任务：预览据此让出像素。
 * 已经落定（done/failed/cancelled…）的任务虽然还留在 `runs` 里给界面收尾，但不算忙。
 * @returns {{ taskId: string, phase: 'analyse', pct: number }[]}
 */
export function mossActive() {
  const settled = new Set(['done', 'failed', 'cancelled', 'canceled', 'error', 'timeout', 'stale', 'idle']);
  const out = [];
  for (const [taskId, run] of runs) {
    const state = typeof run?.state === 'string' ? run.state : '';
    if (state && !settled.has(state)) {
      out.push({ taskId, phase: /** @type {'analyse'} */ ('analyse'), pct: Math.round(Number(run.pct ?? run.percent ?? 0) || 0) });
    }
  }
  return out;
}

/* ---------------------------------------------------------------------------------------------------------------
 * Keeping the model warm, and letting the video memory go when nothing is being made.
 * ------------------------------------------------------------------------------------------------------------- */

/** Runs still being worked on: an idle release never unloads a model under one. */
let activeRuns = 0;

/** 图片生成遇到显存不足后置为 true：之后启动的 ComfyUI 退回「每轮跑完把模型全部卸载」的老行为。 */
let evictImageSmart = false;

/** 图片生成是否保留内存缓存（显存仍由 ComfyUI 在每轮结束时释放）。真 OOM 一次后回退为逐次卸载。 */
export const imageSmartMemory = () => !evictImageSmart;

/**
 * 图片生成一次只跑一个。两个请求同时进来时，ComfyUI 会在 12 GB 卡上反复把对方要的模型换进来又换出去，
 * 两边都被拖成几十秒一步（2026-12-01 实测 42–105 s/it，正常 2.3 s/it），最后双双超时。
 * 排队等前一个结束，比让它们互相拆台快得多。
 */
/** @param {AbortSignal | undefined} signal */
function checkCancelled(signal) {
  if (signal?.aborted) throw new LocalError('cancelled','任务已取消。','');
}

// One FIFO for all workflows sharing the same ComfyUI process. Removing a
// waiter never releases the running job or sends a global /interrupt.
export function createComfyQueue() {
  let occupied=false;
  /** @type {Set<()=>void>} */
  const waiting=new Set();
  /**
   * @param {AbortSignal | undefined} signal
   * @param {(ahead: number) => void} [onWait] told once, when this asker has to wait, how many are ahead of it
   * @returns {Promise<()=>void>}
   */
  return function enter(signal, onWait) {
    return new Promise((resolve,reject)=>{
      checkCancelled(signal);
      function cancel() {
        waiting.delete(grant);
        reject(new LocalError('cancelled','排队任务已取消。',''));
      }
      function grant() {
        waiting.delete(grant);
        signal?.removeEventListener('abort',cancel);
        occupied=true;
        let released=false;
        resolve(()=>{
          if (released) return;
          released=true;
          occupied=false;
          waiting.values().next().value?.();
        });
      }
      if (!occupied) grant();
      else {
        waiting.add(grant);
        /* 排队原因要落到任务状态里，否则界面只有一个“0 s”，用户不知道在等什么 */
        try { onWait?.(waiting.size); } catch { /* 说不了就不说，不影响排队 */ }
        signal?.addEventListener('abort',cancel,{once:true});
      }
    });
  };
}
const enterComfy=createComfyQueue();

// The bundled ComfyUI cancels one running or pending job atomically. Older
// servers may not implement this API. Never interrupt another client's job.
export function comfyJob(/** @type {number} */ port) {
  /** the job ComfyUI acknowledged */
  let current='';
  /** the prompt_id we sent: known even when the acknowledgement never came back */
  let asked='';
  let cancelled=false;
  let sent='';
  /** @type {Promise<'none'|'cancelled'|'unconfirmed'>} */
  let confirm=Promise.resolve('none');
  /** whatever we can address: acknowledged first, otherwise the id we sent */
  const address=()=>current||asked;
  /** @param {string} id */
  function send(id) {
    if (!id || sent===id) return;
    sent=id;
    confirm=fetch(`${base(port)}/api/jobs/${encodeURIComponent(id)}/cancel`, {
      method:'POST',signal:AbortSignal.timeout(3000)
    }).then(async response=>{
      if (!response.ok) { await response.body?.cancel(); logLine('ComfyUI cannot cancel individual job '+id+' (HTTP '+response.status+')'); return /** @type {'unconfirmed'} */ ('unconfirmed'); }
      /* a 200 with cancelled:false means the job is still there: never report that as stopped */
      const said=await response.json().catch(()=>null);
      if (said && said.cancelled===false) { logLine('ComfyUI did not cancel job '+id); return /** @type {'unconfirmed'} */ ('unconfirmed'); }
      return /** @type {'cancelled'} */ ('cancelled');
    }).catch(()=>{ logLine('ComfyUI cancellation unconfirmed '+id); return /** @type {'unconfirmed'} */ ('unconfirmed'); });
  }
  /* 有回执才按它撤：回执没到的竞争由 submit 自己补一次，别对着还没被接受的号乱发取消 */
  function cancel() {
    cancelled=true;
    send(current);
  }
  return {
    cancel,
    /** How the last cancel attempt ended; 'none' when nothing was ever cancelled. @returns {Promise<'none'|'cancelled'|'unconfirmed'>} */
    confirmed:()=>confirm,
    /** @param {unknown} prompt @param {string} client_id @param {AbortSignal} signal */
    async submit(prompt, client_id, signal) {
      signal.throwIfAborted();
      current='';
      /* the id is ours, picked before the POST: a提交超时 also leaves us something to address and to query */
      const id=crypto.randomUUID();
      asked=id;
      let response;
      try {
        response=await fetch(`${base(port)}/prompt`,{method:'POST',signal:AbortSignal.timeout(30000),
          headers:{'content-type':'application/json'},body:JSON.stringify({prompt,client_id,prompt_id:id})});
      } catch (e) {
        /* 30 s 没回执：ComfyUI 可能已经收下了这一单。留号、试着撤掉，并把“状态未知”说清楚，绝不静默重发 */
        const why=String(/** @type {any} */ (e)?.name ?? '')+String(/** @type {any} */ (e)?.message ?? '');
        if (/timeout|abort/i.test(why)) {
          cancelled=true;
          /* 回执没到，但这一单可能已经被收下：按我们发出去的号撤一次，并把号交回去供查询 */
          send(asked);
          throw new LocalError('submit-unknown','ComfyUI 没有在 30 秒内回执这次提交。','可能已经在它的队列里：先按任务号查一次，再决定要不要重来。',{ detail:id });
        }
        throw e;
      }
      if (response.ok) current=String((await response.clone().json()).prompt_id ?? '') || id;
      if (cancelled || signal.aborted) {
        cancel();
        signal.throwIfAborted();
      }
      return response;
    }
  };
}
/** @type {ReturnType<typeof setTimeout> | null} */
let idleTimer = null;
/** The last runs that ended, for the metrics page and for cold/hot comparisons.
 * @type {Array<{ taskId: string, promptId: string, size: { width: number, height: number }, steps: number,
 *   kind: 'image' | 'video' | 'upscale' | 'upscale-video', tier: string, seed: number | null, prompt: string,
 *   cold: boolean, processCold: boolean, modelCold: boolean, cacheHit: boolean, state: string,
 *   timings: Record<string, number>, endedAt: number, modelLoadLine: string,
 *   durations: { startupMs: number | null, waitMs: number | null, modelLoadMs: number | null, samplingMs: number | null, decodeMs: number | null, totalMs: number | null } }>} */
const recentRuns = [];

/** The least and most the idle delay may be (0 means never). */
const idleMsOf = (/** @type {unknown} */ raw) => {
  const ms = Number(raw);
  if (ms === 0) return 0;
  if (!Number.isFinite(ms) || ms < 0) return DEFAULT_IDLE_RELEASE_MS;
  return Math.min(24 * 60 * 60 * 1000, Math.max(60_000, Math.round(ms)));
};

/** Whether a model is kept between runs, how long it idles, and whether a release is already waiting. */
export function mossIdleState() {
  const prefs = readPrefs();
  return {
    activeRuns,
    pendingRelease: idleTimer !== null,
    /* 'idle' 或 'never' 才算留着模型；'always'每轮跑完就卸（gpu-lease.mjs / prefs.releaseAfterJob） */
    keepWarm: prefs.releaseAfterJob !== 'always' && prefs.mossKeepWarm !== false,
    idleReleaseMs: idleMsOf(prefs.mossIdleReleaseMs ?? DEFAULT_IDLE_RELEASE_MS),
    releaseAfterJob: prefs.releaseAfterJob,
    lease: leaseState(),
  };
}

function cancelIdleRelease() {
  if (!idleTimer) return;
  clearTimeout(idleTimer);
  idleTimer = null;
  logLine('idle release cancelled: a run arrived');
}

/**
 * Unload the models ComfyUI holds on the GPU (`/free`) and keep the process: the next picture reloads them, but the
 * 40-second Python/DiT start is not paid again. Only a ComfyUI Studio started is ever stopped; `/free` touches no
 * process at all, so an instance the person started is left running exactly as it was.
 */
export async function releaseIdleVram() {
  if (activeRuns > 0) return { ok: true, released: false, reason: 'busy' };
  const port = mossPort();
  if (!(await live(port))) return { ok: true, released: false, reason: 'not-running' };
  try {
    const res = await fetch(`${base(port)}/free`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(10_000),
    });
    logLine(res.ok ? 'idle: models unloaded, VRAM released' : `idle: /free answered HTTP ${res.status}`);
    return { ok: res.ok, released: res.ok };
  } catch (e) {
    logLine(`idle: release failed: ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false, released: false, reason: 'request-failed' };
  }
}

/**
 * After a run: free at once when the person asked for it, else after the idle delay.
 * prefs.releaseAfterJob decides (T2): 'always' unloads as soon as the run is over (so ACE can take the
 * card without ComfyUI's weights sitting in the way); 'idle' waits out mossIdleReleaseMs; 'never' keeps them.
 * mossKeepWarm === false, from before that preference existed, still means 'always'.
 */
function scheduleIdleRelease() {
  cancelIdleRelease();
  if (activeRuns > 0) return;
  const prefs = readPrefs();
  if (prefs.releaseAfterJob === 'never' || !holdsLease('comfy')) return;
  if (prefs.releaseAfterJob === 'always' || prefs.mossKeepWarm === false) { void releaseEngine('comfy'); return; }
  const ms = idleMsOf(prefs.mossIdleReleaseMs ?? DEFAULT_IDLE_RELEASE_MS);
  if (ms === 0) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeRuns > 0 || !holdsLease('comfy')) return;
    /* 空闲到点后默认连进程一起停；「保持常驻」（mossStayLaunched，独立于启动预热的 mossWarmOnLaunch）
       打开时只 /free 卸模型、留着 ComfyUI 进程。 */
    if (readPrefs().mossStayLaunched === true) { void releaseEngine('comfy'); return; }
    void stopMoss().then(() => releaseEngine('comfy')).catch(() => { void releaseEngine('comfy'); });
  }, ms);
  idleTimer.unref?.();
}

/* 上一次跑的是哪一类模型（'image' / 'video'）。图片与视频共用这一个 ComfyUI，但两套权重加起来远超 12 GB：
   图片 MOSSImage + 7 GB 编码器与视频 DiT + 27 GB 编码器同时驻留时，ComfyUI 只能一边保留一边加载，显存不够就
   把权重换到共享内存，采样节点的 `Model Initializing` 会卡到十分钟以上（2026-12-01 实测 8 分 32 秒仍未完成）。
   切换类型前先 `/free`，让新模型独占显存；同类型连续生成不动它，保留常驻带来的加速。 */
let lastEngineKind = '';

/**
 * 模型类型切换前把上一类模型从显存卸掉。只在新旧类型不同时动作，所以图片→视频→视频不会卸第二次。
 * `/free` 只清显存、不杀进程，ComfyUI 本身和 Python 解释器都还在，下一次加载不必再付启动代价。
 * @param {number} port @param {'image' | 'video'} kind
 */
async function releaseForKindSwitch(port, kind) {
  const from = lastEngineKind;
  if (!from || from === kind) { lastEngineKind = kind; return false; }
  lastEngineKind = kind;
  logLine(`engine switch ${from} -> ${kind}: unloading the ${from} models first`);
  try {
    const res = await fetch(`${base(port)}/free`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(10_000),
    });
    logLine(res.ok ? `engine switch: ${from} models unloaded` : `engine switch: /free answered HTTP ${res.status}`);
    return res.ok;
  } catch (e) {
    logLine(`engine switch: /free failed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

/**
 * 图片生成遇到显存不足：把之后的启动切回「跑完就卸载」的老模式，并停掉当前进程让新参数生效。
 * 第一次真正 OOM 时返回 true（已经切换）；此后再 OOM 返回 false，交给普通错误提示。
 */
async function fallBackToEvictImages() {
  if (evictImageSmart) return false;
  evictImageSmart = true;
  logLine('image run ran out of VRAM: image runs go back to evicting models after each run');
  await stopMoss();
  return true;
}

/**
 * 这次运行有没有把权重搬进显存、搬了多久：从提交（queuedAt）到采样开始之间，
 * ComfyUI 说过「搬好了」就是搬了。量不到（ComfyUI 是用户自己起的，我们看不到它的日志）就是 null。
 * @param {Record<string, number>} timings
 * @returns {{ modelCold: boolean, modelLoadMs: number | null, modelLoadLine: string }}
 */
function modelLoadOf(timings) {
  const queuedAt = typeof timings.queuedAt === 'number' ? timings.queuedAt : null;
  if (queuedAt === null) return { modelCold: false, modelLoadMs: null, modelLoadLine: '' };
  /* 只算采样开始之前的那一段：采样之后才加载的 VAE 之类不算「搬权重」 */
  const end = typeof timings.samplingAt === 'number' ? timings.samplingAt
    : typeof timings.doneAt === 'number' ? timings.doneAt : Date.now();
  const inRun = modelLoads.filter((one) => one.at >= queuedAt && one.at <= end);
  if (!inRun.length) return { modelCold: false, modelLoadMs: null, modelLoadLine: '' };
  const last = inRun[inRun.length - 1];
  return { modelCold: true, modelLoadMs: last.at - queuedAt, modelLoadLine: last.line };
}

/**
 * 命中缓存的判据（可靠度从高到低）：
 *  1) ComfyUI 自己说这次没重算：/history 的 status.messages 里有 execution_cached，
 *     它的 nodes 里含采样节点（图 '7' / 视频 '11'）。ComfyUI 就是这么记的
 *     （execution.py:807 发这条消息，nodes 是节点号数组；它自己的测试
 *     tests/execution/test_force_output_rerun.py 也是从 status.messages 里读它的）。
 *  2) 兜底：整次跑完不到 2 秒、且没有采样时间（samplingMs 为 null）—— 那不是一次真生成。
 * @param {any} history ComfyUI 的 /history 里这一条
 * @param {string} samplerNode 采样节点的号
 */
function cachedSampler(history, samplerNode) {
  const messages = Array.isArray(history?.status?.messages) ? history.status.messages : [];
  for (const message of messages) {
    if (!Array.isArray(message) || message[0] !== 'execution_cached') continue;
    const nodes = Array.isArray(message[1]?.nodes) ? message[1].nodes.map(String) : [];
    if (nodes.includes(samplerNode)) return true;
  }
  return false;
}

/** ComfyUI 说这些节点是从缓存里拿的（execution_cached 的 nodes 数组）。 @param {any} data */
const cachedNodesOf = (data) => (Array.isArray(data?.nodes) ? data.nodes.map(String) : []);

/**
 * 一次运行算出来的那条记录：字段对齐（kind / tier / seed / prompt）、冷的两分（进程冷 / 权重冷）、
 * 搬权重那一段、命中缓存。真实运行与核对都用这一条路。
 * @param {{ taskId: string, promptId: string, size: { width: number, height: number }, steps: number,
 *   kind: 'image' | 'video' | 'upscale' | 'upscale-video', tier: string, seed: number | null, prompt: string, processCold: boolean,
 *   cacheHit?: boolean, history?: any, samplerNode?: string, state: string, timings: Record<string, number> }} run
 */
export function mossRunRecord(run) {
  const t = run.timings;
  /** @param {string} from @param {string} to */
  const span = (from, to) => (typeof t[from] === 'number' && typeof t[to] === 'number' ? t[to] - t[from] : null);
  const load = modelLoadOf(t);
  const durations = {
    /* 进程启动/排队 → 进入采样 → 采样 → 解码与取图：冷启动慢在哪一段，这里直接看得出来 */
    startupMs: span('startedAt', 'queuedAt'),
    waitMs: span('queuedAt', 'samplingAt'),
    /* 搬权重那一段（从提交到「权重已在显存」）：它是 waitMs 里的一段，不是另一段。量不到就是 null */
    modelLoadMs: load.modelLoadMs,
    samplingMs: span('samplingAt', 'samplingEndAt'),
    decodeMs: span('samplingEndAt', 'doneAt'),
    totalMs: typeof t.startedAt === 'number' ? Date.now() - t.startedAt : null,
  };
  /* 命中缓存：ComfyUI 说了没重算（websocket 或 /history），或者跑得太快、根本没采样（兜底）。
     没跑成的（failed / timeout / cancelled）不算命中。 */
  const saidCached = run.cacheHit === true
    || (run.history && run.samplerNode ? cachedSampler(run.history, run.samplerNode) : false);
  const cacheHit = run.state === 'done' && (saidCached
    || (durations.samplingMs === null && durations.totalMs !== null && durations.totalMs < CACHE_HIT_MAX_MS));
  /* 对外只有这些字段：ComfyUI 的原始 history 与采样节点号是内部细节，不进记录（前端按固定形状读） */
  return {
    taskId: run.taskId,
    promptId: run.promptId,
    size: run.size,
    steps: run.steps,
    state: run.state,
    timings: run.timings,
    /* 旧字段 cold 留着（它是「进程冷」），新的一分为二：进程冷 / 权重冷 */
    cold: run.processCold,
    processCold: run.processCold,
    modelCold: load.modelCold,
    modelLoadLine: load.modelLoadLine,
    cacheHit,
    kind: run.kind,
    tier: run.tier ?? '',
    seed: run.seed ?? null,
    prompt: run.prompt ?? '',
    durations,
    endedAt: Date.now(),
  };
}

/** @param {{ taskId: string, promptId: string, size: { width: number, height: number }, steps: number,
 *   kind: 'image' | 'video' | 'upscale' | 'upscale-video', tier: string, seed: number | null, prompt: string, processCold: boolean,
 *   cacheHit?: boolean, history?: any, samplerNode?: string, state: string, timings: Record<string, number> }} run */
function recordRun(run) {
  if (!run.taskId) return;
  recentRuns.unshift(mossRunRecord(run));
  if (recentRuns.length > RECENT_KEEP) recentRuns.length = RECENT_KEEP;
}

/** The last runs, with their stage timings: what cold and warm generation actually cost on this computer. */
export function mossMetrics() {
  return {
    runs: recentRuns.map((one) => ({ ...one })),
    idle: mossIdleState(),
    /* 「冷」＝这一次真的把权重搬进了显存（modelCold）；进程冷不冷在每条 run 的 processCold 上。
       命中缓存的那次不是一次生成（契约 §3.3）：两个快捷键都不该指向它 —— 尤其 warm 不能把「30 ms 没重画」当热跑。 */
    cold: recentRuns.find((one) => one.modelCold && one.state === 'done' && !one.cacheHit) ?? null,
    warm: recentRuns.find((one) => !one.modelCold && one.state === 'done' && !one.cacheHit) ?? null,
  };
}

/**
 * Listen to ComfyUI's own progress for one prompt (`/ws?clientId=`). Never throws and never makes a run fail: without
 * a WebSocket (an old machine, a blocked port) the /history polling beside it carries the run on its own.
 * @param {{ port: number, clientId: string, promptId: string, onEvent: (type: string, data: any) => void }} watch
 * @returns {() => void} stop listening; safe to call more than once
 */
function watchProgress({ port, clientId, promptId, onEvent }) {
  const Ctor = /** @type {any} */ (globalThis).WebSocket;
  if (typeof Ctor !== 'function') return () => {};
  /** @type {any} */
  let socket = null;
  let closed = false;
  let opened = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    try { socket?.close(); } catch { /* already gone */ }
    socket = null;
  };
  try {
    socket = new Ctor(`ws://127.0.0.1:${port}/ws?clientId=${encodeURIComponent(clientId)}`);
  } catch (e) {
    logLine(`progress ws unavailable: ${e instanceof Error ? e.message : String(e)}`);
    return stop;
  }
  try { socket.binaryType = 'arraybuffer'; } catch { /* preview frames are ignored anyway */ }
  /* a socket that never opens must not keep the run waiting: /history polling is already going */
  const openTimer = setTimeout(() => { if (!opened) stop(); }, WS_OPEN_MS);
  openTimer.unref?.();
  socket.addEventListener('open', () => { opened = true; clearTimeout(openTimer); });
  socket.addEventListener('message', (/** @type {{ data: unknown }} */ event) => {
    if (closed) return;
    /* binary frames are ComfyUI's preview images, not progress */
    if (typeof event.data !== 'string') return;
    /** @type {any} */
    let said;
    try { said = JSON.parse(event.data); } catch { return; }
    const type = typeof said?.type === 'string' ? said.type : '';
    const data = said?.data && typeof said.data === 'object' ? said.data : said;
    /* a late message about an older prompt must not be taken for this one */
    if (data?.prompt_id && promptId && data.prompt_id !== promptId) return;
    if (type) onEvent(type, data);
  });
  socket.addEventListener('error', () => { clearTimeout(openTimer); stop(); });
  socket.addEventListener('close', () => { clearTimeout(openTimer); closed = true; socket = null; });
  return stop;
}

/**
 * 把参考图复制进 ComfyUI 的 input 目录，返回它的文件名。
 * LoadImage 只读这个目录；文件名带任务号避免撞名，跑完在 finally 里删掉。
 */
function stageReference(/** @type {string} */ file, /** @type {string} */ tag) {
  const from = resolve(file);
  if (!existsSync(from)) throw new LocalError('bad-request', '参考图找不到了。', '重新选一张图片再试。');
  const ext = (from.match(/\.(png|jpe?g|webp)$/i)?.[0] ?? '').toLowerCase();
  if (!ext) throw new LocalError('bad-request', '参考图只支持 PNG / JPG / WebP。', '换一张图片，或先另存为 PNG。');
  const dir = join(mossFolder(), 'ComfyUI', 'input');
  mkdirSync(dir, { recursive: true });
  const name = `hhai-ref-${String(tag).replace(/[^a-z0-9-]/gi, '') || Date.now()}${ext}`;
  copyFileSync(from, join(dir, name));
  return name;
}

/**
 * One picture: the workflow is queued, then its history is watched until ComfyUI has written it, then it is fetched.
 * `signal` cancels only this job. Returns the PNG's bytes and what it was made with.
 * @param {{ prompt: string, width?: number, height?: number, steps?: number, cfg?: number, seed?: number, ref?: string,
 *   refs?: string[], mask?: string, strength?: number, refStrength?: number, tier?: string, model?: string, magic?: boolean,
 *   snapback?: boolean, expand?: { left?: number, top?: number, right?: number, bottom?: number }, signal?: AbortSignal, taskId?: string,
 *   timeoutMs?: number }} asked
 *   `ref` is one reference picture (img2img); `refs` is several (多图参考) and wins over `ref`.
 *   `mask` is an absolute path: the PNG whose transparent part is redrawn, only used with a single reference.
 *   `refStrength` is how strongly the references are followed when the edit LoRA is installed (1 = as trained).
 *   `tier` is the画质档位 this run used ('low' … 'max', from providers/local.mjs): it goes into the metrics record so a
 *   run can be read back as「哪一档、多慢」, the same way a video run carries 'quality' / 'speed'.
 */
export async function generateImage({ prompt, width = 1024, height = 1024, steps = 50, cfg = 3, seed = -1, ref = '', refs = undefined, mask = '', strength = 0.6, refStrength = 1, tier = '', model = '', magic = false, snapback = false, expand = undefined, signal, taskId = '', timeoutMs = 900_000 }) {
  const text = String(prompt ?? '').trim();
  if (!text) throw new LocalError('bad-request', '先写一句要生成什么。', '例如「雨后的旧巷子，清晨，胶片质感」。');
  const w = Math.round(Number(width) || 1024);
  const h = Math.round(Number(height) || 1024);
  /* 扩图：只有「一张参考图 + 往某边扩」才成立。Ideogram 4.6 没有扩图通路，MOSS 走 ImagePadForOutpaint。 */
  const pads = expand && typeof expand === 'object' ? {
    left: Math.max(0, Math.round(Number((/** @type {any} */ (expand)).left) || 0)),
    top: Math.max(0, Math.round(Number((/** @type {any} */ (expand)).top) || 0)),
    right: Math.max(0, Math.round(Number((/** @type {any} */ (expand)).right) || 0)),
    bottom: Math.max(0, Math.round(Number((/** @type {any} */ (expand)).bottom) || 0)),
  } : null;
  const expanding = Boolean(pads && (pads.left + pads.top + pads.right + pads.bottom) > 0);
  if (expanding && !ref) {
    throw new LocalError('bad-request', '扩图要先接一张图。', '把要扩的那张图连到节点上，再选往哪边扩。');
  }
  if (expanding && model === IDEOGRAM_ID) {
    throw new LocalError('bad-request', 'Ideogram 4.6 不支持扩图。', '扩图走 MOSS-Image；把模型换成 MOSS-Image 再试。');
  }
  /* 两台引擎的尺寸上限不一样：Ideogram 的 4.6 通路能吃 1MP 出头，MOSS 是 1024×1024 封顶 */
  const ideogram = model === IDEOGRAM_ID;
  if (ideogram ? !ideogramSizeOk(w, h) : !sizeOk(w, h)) {
    throw new LocalError('bad-request', ideogram
      ? '这个尺寸太大了（Ideogram 4.6 最长边 1344，总像素不超过约 1.05 MP）。'
      : '这个尺寸太大了（首版最长边 1024，总像素不超过 1024×1024）。',
    ideogram ? '把分辨率降到 1344 以内、总像素 1 MP 左右再试。' : '把分辨率降到 1024×1024 以内再试。');
  }

  /* 闸门放在参数校验之后：尺寸不合法的请求不该占住队列。等前一张图做完再往下走。
     排队中的任务也要有一条状态：界面问 /runs/<taskId> 时能说出“前面还有几个”，而不是空白。 */
  if (taskId) putRun(taskId, { state: 'queued', pct: null, percent: null, stage: 'queued', message: '排队中…' });
  let openGate;
  try {
    openGate = await enterComfy(signal, (ahead) => {
      if (taskId) putRun(taskId, { state: 'queued', pct: null, percent: null, stage: 'queued', message: `排队中：前面还有 ${ahead} 个任务` });
    });
  } catch (e) {
    /* 在闸门外被取消：这一单连引擎都没碰过，状态要当场改口，别把“排队中”留成假象 */
    if (taskId) putRun(taskId, { state: 'cancelled', pct: null, percent: null, stage: 'cancelled', message: '已取消排队（引擎未启动）' });
    throw e;
  }

  const port = mossPort();
  /* A run arriving while an idle release waits keeps the model: cancel the release before anything else, so the
     unload request and this run's load request can never be in flight together. */
  cancelIdleRelease();
  const wasLive = await live(port);
  activeRuns += 1;
  const token = Symbol('moss-run');
  const startedAt = Date.now();
  /** @type {Record<string, number>} */
  const timings = { startedAt };
  /** @type {AbortController | null} */
  let ctrl = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let promptId = '';
  let outcome = 'failed';
  /** 这次实际用的种子（-1 表示随机，工作流里已经定下来了）：记下来才复现得了 */
  let usedSeed = /** @type {number | null} */ (null);
  /** 这次是不是命中了缓存（ComfyUI 说了没重算，才算数） */
  let cacheHit = false;
  /** ComfyUI 交给我们的这一条历史（判缓存命中要用，跑完了也要留着） @type {any} */
  let history = null;
  /** 放进 ComfyUI input 目录的参考图文件名，跑完就删 */
  let stagedRef = '';
  /** 多图参考时每张的文件名（同一套 staging 与清理） @type {string[]} */
  const stagedRefs = [];
  /** 局部重绘的 mask 文件名，同样先进 input 目录、跑完就删 */
  let stagedMask = '';
  /** @type {() => void} */
  let closeProgress = () => {};
  const step = (/** @type {string} */ state, /** @type {number | null} */ pct, /** @type {string} */ stage, /** @type {string} */ message) =>
    putRun(taskId, { state, pct, percent: pct, stage, message, timings, cold: !wasLive }, token);
  /** 采样 / 解码 / 保存的节点号随引擎走：try 外面收尾时也要记进 metrics，所以在这里先声明 */
  let samplerNode = SAMPLER_NODE;
  let decodeNode = '8';
  let saveNode = '9';
  const job=comfyJob(port);
  const onAbort = () => stop('request-aborted');
  const stop = (/** @type {string} */ why = 'run') => {
    logLine(`local run stopped (${why})`);
    ctrl?.abort();
    job.cancel();
  };

  try {
    step('queued', null, 'queued', '正在启动 ComfyUI…');
    /* 卡先要到手：ACE 那边如果常驻着权重，先让它卸掉再加载这一套（gpu-lease.mjs） */
    checkCancelled(signal);
    await claimEngine('comfy');
    checkCancelled(signal);
    await startMoss({ waitMs: START_WAIT_MS });
    checkCancelled(signal);
    await releaseForKindSwitch(port, 'image');
    checkCancelled(signal);
    /* 图生图：LoadImage 只读 ComfyUI 自己的 input 目录，先把参考图放进去（一张或多张同一个去处） */
    const refList = (Array.isArray(refs) ? refs : []).filter(Boolean);
    if (refList.length) refList.forEach((file, i) => stagedRefs.push(stageReference(file, `${taskId || startedAt}-ref${i}`)));
    else if (ref) stagedRef = stageReference(ref, taskId || String(startedAt));
    /* 局部重绘的 mask 一样要先进 input 目录；只在单张参考图时成立，否则工作流里也会忽略 */
    if (mask && (stagedRef || stagedRefs.length === 1)) stagedMask = stageReference(mask, `${taskId || startedAt}-mask`);
    const workflow = ideogram
      ? buildIdeogramWorkflow({ prompt: text, width: w, height: h, steps, seed, ref: stagedRef,
        refs: stagedRefs.length ? stagedRefs : undefined,
        /* Magic Prompt 要 LoRA 在盘上；Snapback 只在「一张参考图 + 改图」时才有意义 */
        magic: Boolean(magic) && Boolean(ideogramWeightsNow().magic), snapback: Boolean(snapback) && Boolean(stagedRef) })
      : buildWorkflow({ prompt: text, width: w, height: h, steps, cfg, seed,
        ref: stagedRef, refs: stagedRefs.length ? stagedRefs : undefined, mask: stagedMask, strength,
        refStrength, editLora: refList.length > 1 ? editLoraName() : '',
        /* 扩图：四边要补多少像素（stagedRef 就是那张原图，补齐与 mask 都在 ComfyUI 里做） */
        expand: expanding ? /** @type {any} */ (pads) : undefined });
    /* 采样 / 解码 / 保存的节点号随引擎走（Ideogram 是 BasicGuider + SamplerCustomAdvanced，id 固定 10/11/12） */
    samplerNode = ideogram ? /** @type {any} */ (workflow).samplerNode : SAMPLER_NODE;
    decodeNode = ideogram ? /** @type {any} */ (workflow).decodeNode : '8';
    saveNode = ideogram ? /** @type {any} */ (workflow).saveNode : '9';
    usedSeed = workflow.seed;
    const clientId = `hhai-${taskId || startedAt}-${Math.random().toString(36).slice(2, 8)}`;

    ctrl = new AbortController();
    checkCancelled(signal);
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => stop('timeout'), timeoutMs);
    timer.unref?.();
    step('queued', null, 'queued', '排队中…');

    const res = await job.submit(workflow.prompt, clientId, ctrl.signal);
    if (!res.ok) {
      const said = await res.text().catch(() => '');
      if (/out of memory|OutOfMemory|显存/i.test(said) && await fallBackToEvictImages()) {
        throw new LocalError('engine-failed', '显存不够：已把这台机器的图片生成切回逐次卸载模式。', '再点一次生成；还不行就把分辨率降到 768×768。');
      }
      const detail = /Traceback|File "/.test(said) ? '' : said.trim().replace(/\s+/g, ' ').slice(0, 240);
      throw new LocalError(res.status >= 500 ? 'engine-failed' : 'bad-request', 'ComfyUI 没有接受这次生成。', `检查权重是否在 ComfyUI 的模型目录里（看 moss.log）；${detail}`.trim(), { detail });
    }
    const queued = await res.json();
    const id = String(queued?.prompt_id ?? '');
    if (!id) throw new LocalError('engine-failed', 'ComfyUI 没有给出任务号。', '看 moss.log，重启 ComfyUI 后再试。');
    promptId = id;
    timings.queuedAt = Date.now();

    /* ComfyUI's own progress, for the stages /history cannot tell apart; the polling below stays the fallback. */
    let lastPct = -1;
    closeProgress = watchProgress({ port, clientId, promptId: id, onEvent: (type, data) => {
      if (type === 'execution_start') { step('loading', null, 'loading', '正在加载模型、编码提示词…'); return; }
      if (type === 'execution_cached') {
        /* ComfyUI 说这些节点是从缓存里拿的：采样节点在里面＝这次没有重新生成 */
        if (cachedNodesOf(data).includes(samplerNode)) cacheHit = true;
        step('loading', null, 'loading', '正在读取已缓存的提示词…');
        return;
      }
      if (type === 'executing') {
        const node = String(data?.node ?? '');
        if (!node) { step('saving', null, 'saving', '正在收尾…'); return; }
        if (node === samplerNode) {
          timings.samplingAt ??= Date.now();
          step('sampling', Math.max(lastPct, 0), 'sampling', '正在采样…');
          return;
        }
        if (node === decodeNode) { timings.samplingEndAt ??= Date.now(); step('decoding', null, 'decoding', '正在解码画面…'); return; }
        if (node === saveNode) { step('saving', null, 'saving', '正在保存…'); return; }
        step('loading', null, 'loading', NODE_SAY[node] ?? '正在准备…');
        return;
      }
      if (type === 'progress') {
        const value = Number(data?.value);
        const max = Number(data?.max);
        const node = String(data?.node ?? samplerNode);
        /* only the sampler is a real percentage: loading and decoding stay indeterminate */
        if (node !== samplerNode || !(max > 0) || !Number.isFinite(value)) return;
        timings.samplingAt ??= Date.now();
        const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)));
        if (pct < lastPct) return;
        lastPct = pct;
        step('sampling', pct, 'sampling', `正在采样 ${Math.min(Math.round(max), Math.round(value))}/${Math.round(max)}…`);
        return;
      }
      if (type === 'execution_interrupted') { step('cancelled', null, 'cancelled', '这次生成被停掉了。'); return; }
      if (type === 'execution_error') {
        step('failed', null, 'failed', humanError(String(data?.exception_message ?? '')) ?? 'ComfyUI 在生成时出错了。');
      }
    } });

    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (ctrl.signal.aborted) break;
      const said = await probeHistory(port, id);
      if (said && said[id]) {
        history = said[id];
        /* ComfyUI 自己记着哪些节点没重算：采样节点在里面＝这次命中缓存，没有真生成 */
        if (cachedSampler(history, samplerNode)) cacheHit = true;
        if (history?.status?.status_str === 'error') {
          /* ComfyUI 把真正的异常放在 status.messages 里：只有在这里才认得出是显存不足还是别的 */
          const said = JSON.stringify(history?.status?.messages ?? '');
          if (/out of memory|OutOfMemory|显存/i.test(said) && await fallBackToEvictImages()) {
            throw new LocalError('engine-failed', '显存不够：已把这台机器的图片生成切回逐次卸载模式。', '再点一次生成；还不行就把分辨率降到 768×768。');
          }
          throw new LocalError('engine-failed', 'ComfyUI 在生成时出错了。', '把分辨率或步数降低再试；显存不足时关掉占显存的程序。日志：moss.log。');
        }
        if (history?.outputs && Object.keys(history.outputs).length) { timings.historyAt = Date.now(); break; }
      }
      await sleep(1000);
    }
    if (!history?.outputs) {
      if (signal?.aborted) throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；可以再来一次。）');
      throw new LocalError('timeout', 'ComfyUI 这次生成超时了。', '把步数调低，或换一台显卡更好的电脑再试。');
    }
    const image = Object.values(history.outputs)
      .flatMap((/** @type {any} */ out) => Array.isArray(out?.images) ? out.images : [])
      .find((/** @type {any} */ one) => one && typeof one.filename === 'string');
    if (!image) throw new LocalError('engine-failed', 'ComfyUI 没有返回图片。', '看 moss.log，重启后再试。');
    const view = new URL(`${base(port)}/view`);
    view.searchParams.set('filename', image.filename);
    if (image.subfolder) view.searchParams.set('subfolder', image.subfolder);
    view.searchParams.set('type', image.type ?? 'output');
    const picture = await fetch(view, { signal: ctrl.signal });
    if (!picture.ok) throw new LocalError('engine-failed', '取不回这张图片。', '看 moss.log，重启后再试。');
    const bytes = Buffer.from(await picture.arrayBuffer());
    if (!bytes.length) throw new LocalError('engine-failed', 'ComfyUI 返回了一张空图片。', '看 moss.log，再试一次。');
    timings.doneAt = Date.now();
    step('done', 100, 'done', '这张图好了。');
    outcome = 'done';
    return { bytes, seed: workflow.seed, size: workflow.size, promptId: id, model: ideogram ? IDEOGRAM_ID : 'moss_image_int8' };
  } catch (e) {
    if (e instanceof LocalError) {
      if (e.code === 'submit-unknown') {
        /* 提交没回执：这一单可能还在 ComfyUI 里排队，说清楚状态与任务号，绝不当成“没发生” */
        outcome = 'unknown';
        step('unknown', null, 'unknown', `${e.message}任务号 ${e.detail || '未知'}`);
        throw e;
      }
      outcome = e.code === 'cancelled' ? 'cancelled' : e.code === 'timeout' ? 'timeout' : 'failed';
      step(outcome, null, outcome, e.message);
      throw e;
    }
    if (signal?.aborted) {
      outcome = 'cancelled';
      step('cancelled', null, 'cancelled', '这次生成被停掉了。');
      throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；可以再来一次。）');
    }
    if (ctrl?.signal.aborted) {
      outcome = 'timeout';
      step('timeout', null, 'timeout', 'ComfyUI 这次生成超时了。');
      throw new LocalError('timeout', 'ComfyUI 这次生成超时了。', '把步数调低，再试一次。');
    }
    outcome = 'failed';
    const why = e instanceof Error ? e.message : String(e);
    step('failed', null, 'failed', `生成失败：${why}`);
    throw new LocalError('engine-failed', `生成失败：${why}`, '看这条原始报错定位：显存不足就把尺寸/帧数调小，连不上才去检查设置 → 服务 → 本机服务。', { detail: why });
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    /* the socket, the timer and the run's counter all go, whatever way it ended */
    closeProgress();
    for (const staged of [stagedRef, stagedMask, ...stagedRefs]) {
      if (!staged) continue;
      try { unlinkSync(join(mossFolder(), 'ComfyUI', 'input', staged)); } catch { /* 已经不在了 */ }
    }
    openGate();
    activeRuns = Math.max(0, activeRuns - 1);
    recordRun({
      taskId, promptId, size: { width: w, height: h }, steps: Math.max(1, Math.min(50, Math.round(Number(steps) || 50))),
      kind: 'image', tier: tier ?? '', seed: usedSeed, prompt: text,
      processCold: !wasLive, cacheHit, history, samplerNode, state: outcome, timings,
    });
    /* 取消没被 ComfyUI 证实（非 2xx、cancelled:false、或根本连不上）：卡上可能还有这一单，先不卸模型 */
    if (await job.confirmed() === 'unconfirmed') logLine('cancel unconfirmed: keeping the weights until ComfyUI says it stopped');
    else scheduleIdleRelease();
  }
}

/**
 * ───────── 超分（RelayVSR / Kandinsky SR 2.0） ─────────
 * 一条通路两件事：把源文件放进 ComfyUI 的 input 目录 → 发工作流 → 等历史 → 取回结果。
 * 权重在 `F:\超分模型`（modelRoot / modelFolders 里的那一套 ComfyUI 目录）下，缺文件就在发工作流之前说清楚。
 */

/** RelayVSR 的 Flash 解码器跑在 comfy_kitchen 的融合核上：30 系以下没有 Triton，退回的纯 torch 实现会在
 *  窗口注意力上撞尺寸不匹配（实测 "The size of tensor a (2048) must match ..."）。认出来，换成能懂的话。 */
const relayKernelTrap = (/** @type {string} */ why) => /must match the size of tensor|window_attention/i.test(why);
/** 放超分权重的那几个根：先 modelRoot、modelFolders，最后才是 ComfyUI 自己的 models。
 *  modelRoot / modelFolders 同样先摊平：总仓（`F:\HAIM`）下面 `超分模型` 那种摆着类别目录的一层才是根。 */
function upscaleRoots() {
  const prefs = readPrefs();
  /** @type {string[]} */
  const list = [];
  for (const one of [prefs.modelRoot, ...(prefs.modelFolders ?? [])]) {
    if (typeof one === 'string' && one && existsSync(one)) list.push(one);
  }
  const comfy = mossFolder();
  if (comfy) {
    const own = join(comfy, 'ComfyUI', 'models');
    if (existsSync(own)) list.push(own);
  }
  /** @type {string[]} */
  const out = [];
  for (const one of list) for (const root of expandWeightRoots(one)) out.push(root);
  return [...new Set(out)];
}

/**
 * 这次要用的超分权重在不在。`engine` 是 'relay' 或 'kandinsky'，`scale` 是 2 或 4。
 * 先找完全齐的那个根；都不齐时把第一个根的缺件报出来。
 * @param {'relay' | 'kandinsky'} engine @param {number} scale
 */
export function upscaleWeightsNow(engine = /** @type {'relay'} */ ('relay'), scale = 2) {
  const want = upscaleWantedFiles(engine, scale);
  /** @type {{ root: string, found: Record<string, string>, missing: any[], ready: boolean } | null} */
  let first = null;
  for (const root of upscaleRoots()) {
    const seen = upscaleWeightsAt(root, inspect, want);
    const one = { ...seen, ready: seen.missing.length === 0 };
    if (one.ready) return one;
    first ??= one;
  }
  return first ?? { root: '', found: {}, missing: want.map((key) => ({ key, file: key })), ready: false };
}

/** 有没有哪一条通路是齐的（下拉 / 状态用） */
export function upscaleReadyNow() {
  return upscaleRoots().some((root) => {
    const relay = upscaleWeightsAt(root, inspect, upscaleWantedFiles('relay', 2));
    const kandinsky = upscaleWeightsAt(root, inspect, upscaleWantedFiles('kandinsky', 2));
    return relay.missing.length === 0 || kandinsky.missing.length === 0;
  });
}

/** 图片 / 视频都放得进 ComfyUI 的 input 目录（LoadImage 与 LoadVideo 只读那儿） */
function stageMedia(/** @type {string} */ file, /** @type {string} */ tag, /** @type {'image' | 'video'} */ kind) {
  const from = resolve(file);
  if (!existsSync(from)) {
    throw new LocalError('bad-request', kind === 'image' ? '要放大的图片找不到了。' : '要放大的视频找不到了。',
      '重新选一个文件再试。');
  }
  const ext = (from.match(kind === 'image' ? /\.(png|jpe?g|webp)$/i : /\.(mp4|webm|mov|mkv|m4v)$/i)?.[0] ?? '').toLowerCase();
  if (!ext) {
    throw new LocalError('bad-request', kind === 'image' ? '超分只收 PNG / JPG / WebP 图片。' : '视频超分只收 MP4 / WebM / MOV / MKV。',
      kind === 'image' ? '先另存为 PNG 再试。' : '先转成 MP4 再试。');
  }
  const dir = join(mossFolder(), 'ComfyUI', 'input');
  mkdirSync(dir, { recursive: true });
  const name = `hhai-src-${String(tag).replace(/[^a-z0-9-]/gi, '') || Date.now()}${ext}`;
  copyFileSync(from, join(dir, name));
  return name;
}

/**
 * 发一条工作流，等它跑完，把 `/history` 里那份 outputs 交回来。进度按节点号报。
 * @param {{ workflow: Record<string, any>, port: number, clientId: string, taskId: string, timeoutMs: number,
 *   signal?: AbortSignal, samplerNode: string, decodeNode: string, saveNode: string, kind: 'image' | 'video',
 *   step: (state: string, pct: number | null, stage: string, message: string) => void }} run
 */
async function runComfyWorkflow({ workflow, port, clientId, taskId, timeoutMs, signal, samplerNode, decodeNode, saveNode, kind, step }) {
  /** @type {AbortController | null} */
  let ctrl = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** @type {() => void} */
  let closeProgress = () => {};
  const job=comfyJob(port);
  const onAbort = () => stop('request-aborted');
  const stop = (/** @type {string} */ why = 'run') => {
    logLine(`upscale run stopped (${why})`);
    ctrl?.abort();
    job.cancel();
  };
  try {
    ctrl = new AbortController();
    checkCancelled(signal);
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => stop('timeout'), timeoutMs);
    timer.unref?.();
    step('queued', null, 'queued', '排队中…');
    const res = await job.submit(workflow, clientId, ctrl.signal);
    if (!res.ok) {
      const said = await res.text().catch(() => '');
      const detail = /Traceback|File "/.test(said) ? '' : said.trim().replace(/\s+/g, ' ').slice(0, 240);
      throw new LocalError(res.status >= 500 ? 'engine-failed' : 'bad-request', 'ComfyUI 没有接下这次超分。',
        `检查超分权重是否齐（F:\\超分模型）、自定义节点是否装上（看 moss.log）；${detail}`.trim(), { detail });
    }
    const queuedJson = await res.json();
    const id = String(queuedJson?.prompt_id ?? '');
    if (!id) throw new LocalError('engine-failed', 'ComfyUI 没有给出任务号。', '看 moss.log，重启 ComfyUI 后再试。');

    let lastPct = -1;
    closeProgress = watchProgress({ port, clientId, promptId: id, onEvent: (type, data) => {
      if (type === 'execution_start') { step('loading', null, 'loading', '正在加载超分模型…'); return; }
      if (type === 'executing') {
        const node = String(data?.node ?? '');
        if (!node) { step('saving', null, 'saving', '正在收尾…'); return; }
        if (node === samplerNode) { step('sampling', Math.max(lastPct, 0), 'sampling', kind === 'image' ? '正在放大…' : '正在放大这一段…'); return; }
        if (node === decodeNode) { step('decoding', null, 'decoding', '正在解码…'); return; }
        if (node === saveNode) { step('saving', null, 'saving', '正在保存…'); return; }
        step('loading', null, 'loading', '正在准备…');
        return;
      }
      if (type === 'progress') {
        const value = Number(data?.value);
        const max = Number(data?.max);
        const node = String(data?.node ?? samplerNode);
        if (node !== samplerNode || !(max > 0) || !Number.isFinite(value)) return;
        const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)));
        if (pct < lastPct) return;
        lastPct = pct;
        step('sampling', pct, 'sampling', `正在放大 ${Math.min(Math.round(max), Math.round(value))}/${Math.round(max)}…`);
      }
      if (type === 'execution_error') {
        step('failed', null, 'failed', humanError(String(data?.exception_message ?? '')) ?? 'ComfyUI 在超分时出错了。');
      }
    } });

    const until = Date.now() + timeoutMs;
    /** @type {any} */
    let history = null;
    while (Date.now() < until) {
      if (ctrl.signal.aborted) break;
      const said = await probeHistory(port, id);
      if (said && said[id]) {
        history = said[id];
        if (history?.status?.status_str === 'error') {
          const detail = JSON.stringify(history?.status?.messages ?? '').slice(0, 900);
          throw new LocalError('engine-failed', 'ComfyUI 在超分时出错了。',
            '显存不够就把源文件缩小一点再试；自定义节点报错看 moss.log。', { detail });
        }
        if (history?.outputs && Object.keys(history.outputs).length) break;
      }
      await sleep(1000);
    }
    if (!history?.outputs) {
      if (signal?.aborted) throw new LocalError('cancelled', '这次超分被停掉了。', '（不用做什么；可以再来一次。）');
      throw new LocalError('timeout', '这次超分超时了。', '把源文件缩小、或把放大倍数降到 2× 再试。');
    }
    return history.outputs;
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    closeProgress();
  }
}

/** 从 outputs 里取回文件字节（图片走 `/view`，视频也一样） */
export async function fetchOutput(/** @type {Record<string, any>} */ outputs, /** @type {number} */ port, /** @type {'image' | 'video'} */ kind, /** @type {AbortSignal | undefined} */ signal,
  /** @type {{ saveNode?: string, avoid?: string }} */ opts = {}) {
  /* 只认保存节点自己交出来的文件：LoadVideo/LoadImage 也会在 outputs 里留一份自己读进去的那个文件，
   * 以前按顺序取第一个，视频就会把源片原样交回去（字节数一模一样，看不出「没放大」）。 */
  const own = opts.saveNode && outputs?.[opts.saveNode] ? { [opts.saveNode]: outputs[opts.saveNode] } : outputs;
  const okay = (/** @type {any} */ one) => Boolean(one) && typeof one?.filename === 'string'
    && (!opts.avoid || one.filename !== opts.avoid)
    && (one.type === undefined || one.type === 'output' || one.type === 'temp');
  const wanted = kind === 'image'
    ? Object.values(own).flatMap((/** @type {any} */ out) => Array.isArray(out?.images) ? out.images : [])
      .filter(okay)
      .find((/** @type {any} */ one) => one && typeof one.filename === 'string')
    : (() => {
      const clip = findVideoClip(own);
      return clip && okay(clip) ? clip : Object.values(own)
        .flatMap((/** @type {any} */ out) => [...(Array.isArray(out?.images) ? out.images : []),
          ...(Array.isArray(out?.videos) ? out.videos : []), ...(Array.isArray(out?.gifs) ? out.gifs : [])])
        .filter(okay).find((/** @type {any} */ one) => /\.(mp4|webm|mov|m4v)$/i.test(String(one?.filename ?? ''))) ?? null;
    })();
  if (!wanted) throw new LocalError('engine-failed', 'ComfyUI 没有返回文件。', '看 moss.log，重启后再试。');
  const view = new URL(`${base(port)}/view`);
  view.searchParams.set('filename', wanted.filename);
  if (wanted.subfolder) view.searchParams.set('subfolder', wanted.subfolder);
  view.searchParams.set('type', wanted.type ?? 'output');
  const got = await fetch(view, { signal });
  if (!got.ok) throw new LocalError('engine-failed', '取不回这次的结果。', '看 moss.log，再试一次。');
  const bytes = Buffer.from(await got.arrayBuffer());
  if (!bytes.length) throw new LocalError('engine-failed', 'ComfyUI 返回了一个空文件。', '再试一次。');
  return { bytes, filename: String(wanted.filename) };
}

/**
 * 一张图放大：RelayVSR（一步采样 + VSR 解码）或 Kandinsky ImageSR 2.0（分块一步放大）。
 * @param {{ src: string, model?: string, scale?: number, detail?: number, kernels?: string, creativity?: number,
 *   seed?: number, signal?: AbortSignal, taskId?: string, timeoutMs?: number }} asked
 */
export async function upscaleImage({ src, model = '', scale = 2, detail = 1, kernels = '', creativity = 4, seed = -1,
  signal, taskId = '', timeoutMs = 1_800_000 }) {
  const wanted = model === KANDINSKY_ID ? 'kandinsky' : 'relay';
  const x = scaleOf(scale);
  /* 先按人选的那台；RelayVSR 在 20 系（没有 Triton 融合核）上会在 Flash 解码器的窗口注意力处报尺寸不匹配
     —— 2026-12-23 在 RTX 2060 上实测到的就是这条 —— 那就自动换成 Kandinsky SR 2.0 再跑一次：
     用户看到的是一张放大好的图加一句「换了引擎」，不是一句「超分失败」。 */
  const order = /** @type {('relay' | 'kandinsky')[]} */ (wanted === 'relay' ? ['relay', 'kandinsky'] : ['kandinsky']);
  /* 一条通路一次只跑一个：和出图共用同一道闸门，两张卡不会抢显存 */
  const openGate = await enterComfy(signal);

  const port = mossPort();
  cancelIdleRelease();
  const wasLive = await live(port);
  activeRuns += 1;
  const token = Symbol('upscale-run');
  const startedAt = Date.now();
  const step = (/** @type {string} */ state, /** @type {number | null} */ pct, /** @type {string} */ stage, /** @type {string} */ message) =>
    putRun(taskId, { state, pct, percent: pct, stage, message, timings: { startedAt }, cold: !wasLive }, token);
  let staged = '';
  let outcome = 'failed';
  let via = wanted;
  try {
    step('queued', null, 'queued', '正在启动 ComfyUI…');
    checkCancelled(signal);
    await claimEngine('comfy');
    checkCancelled(signal);
    await startMoss({ waitMs: START_WAIT_MS });
    checkCancelled(signal);
    await releaseForKindSwitch(port, 'image');
    checkCancelled(signal);
    for (const [index, engine] of order.entries()) {
      via = engine;
      const last = index === order.length - 1;
      const weights = upscaleWeightsNow(engine, x);
      /* RelayVSR 的权重没齐而 Kandinsky 齐：直接换过去，不必先失败一次 */
      if (!weights.ready && !last) {
        logLine(`upscale: ${engine} weights incomplete (${weights.missing.map((one) => one.file ?? one.key).join('、')}), trying ${order[index + 1]}`);
        continue;
      }
      if (!weights.ready) {
        throw new LocalError('engine-failed', `超分权重不全（${engine === 'relay' ? 'RelayVSR' : 'Kandinsky SR 2.0'} ${x}×）。`,
          `缺：${weights.missing.map((one) => one.file ?? one.key).join('、')}；放到 F:\\超分模型 下对应的 ComfyUI 目录。`);
      }
      if (!staged) staged = stageMedia(src, taskId || String(startedAt), 'image');
      const safeKernels = kernelsForCard(kernels, await gpuComputeCap());
      const built = engine === 'kandinsky'
        ? buildKandinskyImageWorkflow({ image: staged, scale: x, creativity, kernels: safeKernels })
        : buildRelayVsrImageWorkflow({ image: staged, scale: x, detail, seed });
      try {
        const clientId = `hhai-vsr-${taskId || startedAt}-${Math.random().toString(36).slice(2, 8)}`;
        const outputs = await runComfyWorkflow({ workflow: built.prompt, port, clientId, taskId, timeoutMs, signal,
          samplerNode: built.samplerNode, decodeNode: built.decodeNode, saveNode: built.saveNode, kind: 'image', step });
        const got = await fetchOutput(outputs, port, 'image', signal, { saveNode: built.saveNode, avoid: staged });
        step('done', 100, 'done', engine === wanted ? '这张图放大了。' : `这张图放大了（这台显卡跑不了 RelayVSR，自动换成了 ${KANDINSKY_NAME}）。`);
        outcome = 'done';
        return { ...got, model: engine === 'kandinsky' ? KANDINSKY_ID : RELAY_ID, scale: x, via };
      } catch (e) {
        const why = e instanceof LocalError ? `${e.message} ${e.detail ?? ''}` : e instanceof Error ? e.message : String(e);
        if (e instanceof LocalError && e.code === 'cancelled') throw e;
        const trapped = engine === 'relay' && relayKernelTrap(why);
        if (trapped && !last) {
          logLine(`upscale: relay kernel trap on this card, falling back to Kandinsky (${why.slice(0, 200)})`);
          continue;
        }
        step('failed', null, 'failed', `超分失败：${why}`);
        if (trapped) {
          throw new LocalError('engine-failed', '这台显卡跑不了 RelayVSR 的 Flash 解码器：它要 Triton 融合核（30 系以上），退回的纯 torch 实现在窗口注意力上会报尺寸不匹配。',
            '把模型换成 Kandinsky SR 2.0：同一条超分通路，20 系显卡也能跑。', { detail: why });
        }
        if (e instanceof LocalError) throw e;
        throw new LocalError('engine-failed', `超分失败：${why}`, '看这条原始报错：显存不足就把源图缩小、倍数降到 2×。', { detail: why });
      }
    }
    throw new LocalError('engine-failed', '超分没有可用的引擎。', '在 设置 → 服务 → 本机服务 里重新扫描模型，确认 超分模型 里的权重齐了。');
  } catch (e) {
    outcome = e instanceof LocalError && e.code === 'cancelled' ? 'cancelled' : 'failed';
    if (e instanceof LocalError) { step(outcome, null, outcome, e.message); throw e; }
    throw e;
  } finally {
    if (staged) { try { unlinkSync(join(mossFolder(), 'ComfyUI', 'input', staged)); } catch { /* 已经不在了 */ } }
    openGate();
    activeRuns = Math.max(0, activeRuns - 1);
    recordRun({ taskId, promptId: '', size: { width: 0, height: 0 }, steps: 1, kind: 'upscale', tier: `x${x}`,
      seed: null, prompt: '', processCold: !wasLive, cacheHit: false, history: null, samplerNode: '', state: outcome,
      timings: { startedAt, doneAt: Date.now() } });
    scheduleIdleRelease();
  }
}

/**
 * 一段视频放大：RelayVSR（内核节点）或 Kandinsky VSR 2.0（自定义节点，分块 + 汉宁窗混合，保留音轨）。
 * @param {{ src: string, model?: string, scale?: number, detail?: number, kernels?: string, stitch?: string,
 *   seed?: number, fps?: number, signal?: AbortSignal, taskId?: string, timeoutMs?: number }} asked
 */
export async function upscaleVideo({ src, model = '', scale = 2, detail = 1, kernels = '', stitch = 'pixels', seed = -1,
  fps = 0, signal, taskId = '', timeoutMs = 7_200_000 }) {
  const engine = model === KANDINSKY_ID ? 'kandinsky' : 'relay';
  const x = scaleOf(scale);
  const want = engine === 'kandinsky'
    ? (x === 2 ? ['vsr', 'kvae', 'upX2'] : ['vsr', 'kvae', 'upX4'])
    : upscaleWantedFiles('relay', x);
  /** @type {any} */
  let weights = null;
  for (const root of upscaleRoots()) {
    const seen = upscaleWeightsAt(root, inspect, want);
    if (!seen.missing.length) { weights = { ...seen, ready: true }; break; }
    weights ??= { ...seen, ready: false };
  }
  if (!weights?.ready) {
    throw new LocalError('engine-failed', `视频超分权重不全（${engine === 'kandinsky' ? 'Kandinsky VSR 2.0' : 'RelayVSR'} ${x}×）。`,
      `缺：${(weights?.missing ?? []).map((/** @type {any} */ one) => one.file ?? one.key).join('、')}；放到 F:\\超分模型 下。`);
  }
  /* 视频超分要同时把 KVAE 6.6 GB、DiT 1.5 GB、latent 上采样 2.9 GB 放进显存（2026-12-23 在这台 12 GB 卡上
     实测：2 秒的 320×180 都撑到 Fatal abort，进程直接崩）。先在门口说清，别让用户等二十分钟再看到「连不上」。 */
  const total = await vramGb();
  /* 门槛 16 GB 来自 hardware-profile 的 UPSCALE_MIN_GB，这里留 15 是因为“至少 16”按 ≥15 拦更保守（问不到显存放行，
     由运行本身说话）。48 GB、96 GB、128 GB 都在这条线以上，视频超分不需要为大卡再改参数。 */
  if (total !== null && total < UPSCALE_MIN_GB - 1) {
    /* 2026-12-28 在 12 GB RTX 2060 上复核：即便 kernels=exact + window_frames=17，第 2 个窗口也会把 ComfyUI 进程
       压到无栈退出，因此 15 GB 门槛必须硬拦截；报错 message 会被任务 error 直接展示，必须把「图片超分可用」写全。 */
    throw new LocalError('engine-failed',
      `视频超分需要至少 ${UPSCALE_MIN_GB} GB 显存，这台显卡总显存是 ${total} GB（模型权重约 11 GB，低显存卡放大时会把引擎压崩）。图片超分不受影响，可正常使用。`,
      `图片超分照常可用；视频超分请在显存 ${UPSCALE_MIN_GB} GB 及以上的电脑上做。`);
  }
  const openGate = await enterComfy(signal);

  const port = mossPort();
  cancelIdleRelease();
  const wasLive = await live(port);
  activeRuns += 1;
  const token = Symbol('upscale-video-run');
  const startedAt = Date.now();
  const step = (/** @type {string} */ state, /** @type {number | null} */ pct, /** @type {string} */ stage, /** @type {string} */ message) =>
    putRun(taskId, { state, pct, percent: pct, stage, message, timings: { startedAt }, cold: !wasLive }, token);
  let staged = '';
  let outcome = 'failed';
  try {
    step('queued', null, 'queued', '正在启动 ComfyUI…');
    checkCancelled(signal);
    await claimEngine('comfy');
    checkCancelled(signal);
    await startMoss({ waitMs: START_WAIT_MS });
    checkCancelled(signal);
    await releaseForKindSwitch(port, 'video');
    checkCancelled(signal);
    staged = stageMedia(src, taskId || String(startedAt), 'video');
    const safeKernels = kernelsForCard(kernels, await gpuComputeCap());
    const built = engine === 'kandinsky'
      ? buildKandinskyVideoWorkflow({ video: staged, scale: x, seed, kernels: safeKernels, stitch: /** @type {any} */ (stitch), fps: Number(fps) || 24 })
      : buildRelayVsrVideoWorkflow({ video: staged, scale: x, detail, seed, fps: Number(fps) || 24 });
    const clientId = `hhai-vsr-${taskId || startedAt}-${Math.random().toString(36).slice(2, 8)}`;
    const outputs = await runComfyWorkflow({ workflow: built.prompt, port, clientId, taskId, timeoutMs, signal,
      samplerNode: built.samplerNode, decodeNode: built.decodeNode, saveNode: built.saveNode, kind: 'video', step });
    const got = await fetchOutput(outputs, port, 'video', signal, { saveNode: built.saveNode, avoid: staged });
    step('done', 100, 'done', '这段视频放大了。');
    outcome = 'done';
    return { ...got, model: engine === 'kandinsky' ? KANDINSKY_ID : RELAY_ID, scale: x };
  } catch (e) {
    outcome = e instanceof LocalError && e.code === 'cancelled' ? 'cancelled' : 'failed';
    const why = e instanceof LocalError ? `${e.message} ${e.detail ?? ''}` : e instanceof Error ? e.message : String(e);
    /* 视频这条通路不自动换引擎（一段片子要跑很久，换引擎意味着从头再来），但要把 20 系的内核陷阱说清楚 */
    if (engine === 'relay' && relayKernelTrap(why)) {
      step('failed', null, 'failed', '这段视频没放大：这台显卡跑不了 RelayVSR 的 Flash 解码器。');
      throw new LocalError('engine-failed', '这台显卡跑不了 RelayVSR 的 Flash 解码器：它要 Triton 融合核（30 系以上），退回的纯 torch 实现在窗口注意力上会报尺寸不匹配。',
        '把模型换成 Kandinsky VSR 2.0（这条要 16 GB 以上显存）：它同样分段放大。', { detail: why.slice(0, 900) });
    }
    /* 引擎被这一单撑崩了（12 GB 卡上 KVAE 解码要 6.6 GB 常驻；2026-12-23 在 2060 上实测 Fatal abort）：
       说清是显存的事，别让界面只回一句「连不上」。下一次生成会自动把引擎重新拉起来。 */
    if (e instanceof LocalError && e.code === 'engine-unreachable') {
      step('failed', null, 'failed', '视频超分把引擎撑崩了：显存不够。');
      throw new LocalError('engine-failed', '这段视频太大，引擎在放大时把显存用爆了，进程崩掉了。',
        '把片子切到 2 秒以内、分辨率降到 480p 以下再试；长期做视频超分请换 16 GB 以上显存的机器。图片超分不受影响。',
        { detail: e.message });
    }
    if (e instanceof LocalError) { step(outcome, null, outcome, e.message); throw e; }
    step('failed', null, 'failed', `视频超分失败：${why}`);
    throw new LocalError('engine-failed', `视频超分失败：${why}`, '看这条原始报错：先拿 5 秒、480p 的短片试。', { detail: why });
  } finally {
    if (staged) { try { unlinkSync(join(mossFolder(), 'ComfyUI', 'input', staged)); } catch { /* 已经不在了 */ } }
    openGate();
    activeRuns = Math.max(0, activeRuns - 1);
    recordRun({ taskId, promptId: '', size: { width: 0, height: 0 }, steps: 1, kind: 'upscale-video', tier: `x${x}`,
      seed: null, prompt: '', processCold: !wasLive, cacheHit: false, history: null, samplerNode: '', state: outcome,
      timings: { startedAt, doneAt: Date.now() } });
    scheduleIdleRelease();
  }
}

/**
 * Pull the saved clip out of ComfyUI's `/history` outputs. The field name changed across core versions: older
 * SaveVideo emitted `gifs` / `videos`; ComfyUI 0.46's `io.NodeOutput(ui=PreviewVideo(...))` serialises as `images`
 * with `animated: (True,)` (comfy_api/latest/_ui.py). Accept all three and prefer a real video container extension
 * so a stray still image can never be handed back as the generated clip.
 * @param {Record<string, any>} outputs
 */
export function findVideoClip(outputs) {
  const VIDEO_EXT = /\.(mp4|webm|mov|m4v|gif)$/i;
  const candidates = Object.values(outputs ?? {})
    .flatMap((/** @type {any} */ out) => [
      ...(Array.isArray(out?.gifs) ? out.gifs : []),
      ...(Array.isArray(out?.videos) ? out.videos : []),
      ...(Array.isArray(out?.images) ? out.images : []),
    ])
    .filter((/** @type {any} */ one) => one && typeof one.filename === 'string');
  return candidates.find((/** @type {any} */ one) => VIDEO_EXT.test(one.filename)) ?? candidates[0] ?? null;
}

/**
 * One video: Sulphur-3 / MiniMax-H3 on the SAME ComfyUI as MOSS (no second process, no competing VRAM). The workflow
 * is built in src/local-video-engines.mjs; this reuses moss's lifecycle, progress socket and idle release. Returns the
 * MP4 bytes and what it was made with. Long-running: 12 GB cards take minutes even at 320×256; `timeoutMs` is generous.
 * @param {{ prompt: string, width?: number, height?: number, frames?: number, steps?: number, seed?: number,
 *   turbo?: boolean, firstFrame?: string, lastFrame?: string, tier?: string, base?: string, accel?: string,
 *   loraStrength?: number, scheme?: string, maxSide?: number, contextWindow?: number, contextOverlap?: number,
 *   signal?: AbortSignal, taskId?: string, timeoutMs?: number }} asked
 *   `base` 是基座（src/local-video-engines.mjs 的 VIDEO_BASES：'fl2va-int8' / 'fl2va-gguf' / 'sulphur-gguf'），
 *   `accel` 是加速器（VIDEO_ACCELS：'pika-flex' / 'none'）。两者是独立的旋钮，组合由后端按兼容矩阵校验，
 *   不兼容的组合会被 videoRecipe 退回该基座的第一档——画布因此造不出跑不了的工作流。
 *   老的 `scheme`（'pika-flex' / 'pika-flex-gguf' / 'turbo-8'）仍然照收，按同一张映射表解释。
 */
export async function generateVideo({ prompt, width = 832, height = 480, frames = 49, steps = 8, seed = -1, turbo = false,
  firstFrame = '', lastFrame = '', tier = '', base: baseName = '', accel = '', loraStrength = 1, scheme = '', maxSide = 0,
  contextWindow = 0, contextOverlap = 22,
  signal = undefined, taskId = '', timeoutMs = 1_800_000 }) {
  const text = String(prompt ?? '').trim();
  if (!text) throw new LocalError('bad-request', '先写一句要生成什么。', '例如「一只猫在雨中走过，电影质感」。');
  const w = Math.round(Number(width) || 832);
  const h = Math.round(Number(height) || 480);
  /* 长边上限随所选分辨率走：480p 仍是 12 GB 卡的 832，720p/1080p 是给大显存机器的档 */
  const sideCap = Number(maxSide) > 0 ? Math.round(Number(maxSide)) : MAX_SIDE;
  if (!videoSizeOk(w, h, sideCap)) throw new LocalError('bad-request', `视频尺寸要是 32 的倍数，且最长边不超过 ${sideCap}。`, '换一个小一点的尺寸，或把分辨率选低一档再试。');
  /* 基座 × 加速器 决定权重与采样：缺哪个就当场说清楚，不要等 ComfyUI 加载到一半才报找不到文件。 */
  const legacy = /** @type {Record<string, [string, string]>} */ ({
    'pika-flex': ['fl2va-int8', 'pika-flex'], 'pika-flex-gguf': ['fl2va-gguf', 'pika-flex'], 'turbo-8': ['sulphur-gguf', 'none'],
  })[String(scheme ?? '')];
  const picked = videoRecipe(baseName || legacy?.[0], accel || (baseName ? undefined : legacy?.[1]));

  const weights = videoWeightsNow();
  if (weights.missing.length) {
    throw new LocalError('weights-missing', `Sulphur-3 H3 还缺 ${weights.missing.length} 个权重文件。`,
      `把 ${weights.missing.map((one) => `${one.folder}\\${one.file}`).join('、')} 放到权重文件夹。`);
  }
  /* 这一套（基座 + 该加速器的 LoRA）在不在，单独按精确字节数核对一遍。 */
  const schemeFiles = recipeWeightsAt(weights.root, picked.base, picked.accel, inspect);
  if (schemeFiles.missing.length) {
    throw new LocalError('weights-missing', `「${picked.label}」还缺 ${schemeFiles.missing.length} 个权重文件。`,
      `把 ${schemeFiles.missing.map((one) => `${one.folder}\\${one.file}`).join('、')} 放到 ${weights.root}。`);
  }
  const openGate = await enterComfy(signal);
  const port = mossPort();
  cancelIdleRelease();
  const wasLive = await live(port);
  activeRuns += 1;
  const token = Symbol('video-run');
  const startedAt = Date.now();
  /** @type {Record<string, number>} */
  const timings = { startedAt };
  /** @type {AbortController | null} */
  let ctrl = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let promptId = '';
  let outcome = 'failed';
  /** 这次实际用的种子（-1 表示随机，工作流里已经定下来了）：记下来才复现得了 */
  let usedSeed = /** @type {number | null} */ (null);
  /** 这次是不是命中了缓存（ComfyUI 说了没重算，才算数） */
  let cacheHit = false;
  /** ComfyUI 交给我们的这一条历史（判缓存命中要用，跑完了也要留着） @type {any} */
  let history = null;
  /** 放进 ComfyUI input 目录的首/尾帧文件名，跑完就删 */
  let stagedFirst = '';
  let stagedLast = '';
  /** @type {() => void} */
  let closeProgress = () => {};
  const step = (/** @type {string} */ state, /** @type {number | null} */ pct, /** @type {string} */ stage, /** @type {string} */ message) =>
    putRun(taskId, { state, pct, percent: pct, stage, message, timings, cold: !wasLive }, token);
  /** 采样 / 解码 / 保存的节点号随引擎走：try 外面收尾时也要记进 metrics，所以在这里先声明 */
  let samplerNode = SAMPLER_NODE;
  let decodeNode = '8';
  let saveNode = '9';
  const job=comfyJob(port);
  const onAbort = () => stop('request-aborted');
  const stop = (/** @type {string} */ why = 'run') => {
    logLine(`local run stopped (${why})`);
    ctrl?.abort();
    job.cancel();
  };

  try {
    step('queued', null, 'queued', '正在启动 ComfyUI…');
    checkCancelled(signal);
    await claimEngine('comfy');
    checkCancelled(signal);
    await startMoss({ waitMs: START_WAIT_MS, needImageWeights: false, weightsRoot: weights.root });
    checkCancelled(signal);
    await releaseForKindSwitch(port, 'video');
    checkCancelled(signal);
    /* 首/尾帧走 LoadImage：MiniMaxH3ImageToVideo 要 IMAGE 张量，LoadImage 又只读 ComfyUI 的 input 目录，
       所以先把文件复制进去，再把文件名交给工作流 */
    if (firstFrame) stagedFirst = stageReference(firstFrame, `${taskId || startedAt}-first`);
    if (lastFrame) stagedLast = stageReference(lastFrame, `${taskId || startedAt}-last`);
    ctrl = new AbortController();
    checkCancelled(signal);
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => stop('timeout'), timeoutMs);
    timer.unref?.();
    const clientIdBase = `hhai-v-${taskId || startedAt}`;

    /* Pin the GGUF dequantization precision to fp16 BEFORE any text encoding. ComfyUI-GGUF keeps dequant_dtype as a
       global on ops.Linear (shared by DiT and CLIP); on a fresh process the main workflow's text encoder can run
       first and dequantize the 32B Q3_K weights to fp32 -> `Allocation on device` OOM. A tiny loader-only job,
       awaited first, removes that race. Verified 2026-11-30.
       SKIP this when neither the DiT nor the text encoder goes through GGUF: the INT8 ConvRot safetensors base
       loads with native int8 kernels and has no dequant step at all, and leaving a GGUF DiT resident from the warm-up
       would only steal VRAM from the int8 encoder's own offload budget. */
    const ditIsGguf = /\.gguf$/i.test(String(picked.dit.file));
    if (ditIsGguf && weights.loaders?.clip !== 'native') {
      step('loading', null, 'loading', '正在准备模型精度…');
      const warm = buildPrecisionWorkflow({ dit: picked.dit.file });
      const warmRes = await job.submit(warm, `${clientIdBase}-warm`, ctrl.signal);
      if (!warmRes.ok) {
        const said = await warmRes.text().catch(() => '');
        throw new LocalError('engine-failed', 'ComfyUI 没能准备好视频模型精度。', `看 moss.log；${said.trim().replace(/\s+/g, ' ').slice(0, 200)}`);
      }
      const warmId = String((await warmRes.json()).prompt_id ?? '');
      if (warmId) {
        const warmUntil = Date.now() + 240_000;
        while (Date.now() < warmUntil && !ctrl.signal.aborted) {
          const h = await probeJson(`/history/${encodeURIComponent(warmId)}`, port, 5000).catch(() => null);
          if (h && h[warmId]) break; // finished (success or failure); the loader ran and set the global either way
          await sleep(1500);
        }
      }
    }

    /* Pass the actually-picked filenames: weightsAt() may have chosen a better text encoder (int8_convrot native,
       or Q2 GGUF) over the stock Q3_K_M. The loaders take a basename, and clipLoader says which node to use.
       基座与 LoRA 由 基座×加速器 决定（picked.dit / picked.lora），文本编码器与 VAE 仍是 weightsAt 挑出来的那一份。 */
    const workflow = buildVideoWorkflow({ prompt: text, width: w, height: h, frames, steps, seed, turbo,
      firstFrame: stagedFirst, lastFrame: stagedLast },
    { ...(weights.names ?? {}), dit: picked.dit.file, lora: picked.lora?.file ?? '', clipLoader: weights.loaders?.clip },
    { base: picked.base, accel: picked.accel, loraStrength: Number(loraStrength) || 1,
      /* 长片上下文窗口：>0 且小于总帧数时，workflow 插 MiniMaxH3ContextWindows，每步只采一个窗口 */
      contextWindow: Number(contextWindow) || 0, contextOverlap: Number(contextOverlap) || 22,
      /* 大显存机器的档位：先确定这一档允许多大的长边，workflow 里按它夹，而不是按 12 GB 的 832 */
      maxSide: Math.max(Math.round(Number(maxSide) || 0), w, h) || undefined });
    usedSeed = workflow.seed;
    const clientId = `${clientIdBase}-${Math.random().toString(36).slice(2, 8)}`;
    step('queued', null, 'queued', '排队中…');

    const res = await job.submit(workflow.prompt, clientId, ctrl.signal);
    if (!res.ok) {
      const said = await res.text().catch(() => '');
      const detail = /Traceback|File "/.test(said) ? '' : said.trim().replace(/\s+/g, ' ').slice(0, 240);
      throw new LocalError(res.status >= 500 ? 'engine-failed' : 'bad-request', 'ComfyUI 没有接受这次视频生成。',
        `检查权重与 GGUF 节点（看 moss.log）；${detail}`.trim(), { detail });
    }
    const queued = await res.json();
    const id = String(queued?.prompt_id ?? '');
    if (!id) throw new LocalError('engine-failed', 'ComfyUI 没有给出任务号。', '看 moss.log，重启 ComfyUI 后再试。');
    promptId = id;
    timings.queuedAt = Date.now();

    let lastPct = -1;
    closeProgress = watchProgress({ port, clientId, promptId: id, onEvent: (type, data) => {
      if (type === 'execution_start') { step('loading', null, 'loading', '正在加载模型…'); return; }
      if (type === 'execution_cached') {
        /* ComfyUI 说这些节点是从缓存里拿的：采样节点在里面＝这次没有重新生成 */
        if (cachedNodesOf(data).includes(VIDEO_SAMPLER_NODE)) cacheHit = true;
        step('loading', null, 'loading', '正在读取已缓存的模型…');
        return;
      }
      if (type === 'executing') {
        const node = String(data?.node ?? '');
        if (!node) { step('saving', null, 'saving', '正在收尾…'); return; }
        if (node === VIDEO_SAMPLER_NODE) {
          timings.samplingAt ??= Date.now();
          /* 进到采样节点不等于开始算：12 GB 卡上 ComfyUI 还要先把 DiT 搬进显存，日志里这段时间是
             `Model Initializing`，实测可超过 8 分钟。还没收到任何 progress 时如实说在初始化，别显示成"采样"。 */
          step('sampling', Math.max(lastPct, 0), 'sampling', lastPct < 0 ? '正在把模型搬进显存…' : '正在采样视频…');
          return;
        }
        if (node === '12' || node === '13') { timings.samplingEndAt ??= Date.now(); step('decoding', null, 'decoding', '正在解码音视频…'); return; }
        if (node === '15') { step('saving', null, 'saving', '正在保存…'); return; }
        step('loading', null, 'loading', NODE_SAY_VIDEO[node] ?? '正在准备…');
        return;
      }
      if (type === 'progress') {
        const value = Number(data?.value);
        const max = Number(data?.max);
        const node = String(data?.node ?? VIDEO_SAMPLER_NODE);
        if (node !== VIDEO_SAMPLER_NODE || !(max > 0) || !Number.isFinite(value)) return;
        timings.samplingAt ??= Date.now();
        const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)));
        if (pct < lastPct) return;
        lastPct = pct;
        step('sampling', pct, 'sampling', `正在采样 ${Math.min(Math.round(max), Math.round(value))}/${Math.round(max)}…`);
        return;
      }
      if (type === 'execution_interrupted') { step('cancelled', null, 'cancelled', '这次生成被停掉了。'); return; }
      if (type === 'execution_error') {
        step('failed', null, 'failed', humanError(String(data?.exception_message ?? '')) ?? 'ComfyUI 在生成视频时出错了。');
      }
    } });

    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (ctrl.signal.aborted) break;
      const said = await probeHistory(port, id);
      if (said && said[id]) {
        history = said[id];
        /* ComfyUI 自己记着哪些节点没重算：采样节点在里面＝这次命中缓存，没有真生成 */
        if (cachedSampler(history, VIDEO_SAMPLER_NODE)) cacheHit = true;
        if (history?.status?.status_str === 'error') {
          throw new LocalError('engine-failed', 'ComfyUI 生成视频时出错了。', '把分辨率或帧数降低再试；显存不足时关掉占显存的程序。日志：moss.log。');
        }
        if (history?.outputs && Object.keys(history.outputs).length) { timings.historyAt = Date.now(); break; }
      }
      await sleep(1500);
    }
    if (!history?.outputs) {
      if (signal?.aborted) throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；可以再来一次。）');
      throw new LocalError('timeout', 'ComfyUI 这次视频生成超时了。', '把帧数、分辨率或步数调低，再试一次。');
    }
    const clip = findVideoClip(history.outputs);
    if (!clip) throw new LocalError('engine-failed', 'ComfyUI 没有返回视频。', '看 moss.log，重启后再试。');
    const view = new URL(`${base(port)}/view`);
    view.searchParams.set('filename', clip.filename);
    if (clip.subfolder) view.searchParams.set('subfolder', clip.subfolder);
    view.searchParams.set('type', clip.type ?? 'output');
    const movie = await fetch(view, { signal: ctrl.signal });
    if (!movie.ok) throw new LocalError('engine-failed', '取不回这段视频。', '看 moss.log，重启后再试。');
    const bytes = Buffer.from(await movie.arrayBuffer());
    if (!bytes.length) throw new LocalError('engine-failed', 'ComfyUI 返回了一段空视频。', '看 moss.log，再试一次。');
    timings.doneAt = Date.now();
    step('done', 100, 'done', '这段视频好了。');
    outcome = 'done';
    return { bytes, seed: workflow.seed, size: workflow.size, length: workflow.length, promptId: id, model: VIDEO_ID, filename: clip.filename };
  } catch (e) {
    if (e instanceof LocalError) {
      outcome = e.code === 'cancelled' ? 'cancelled' : e.code === 'timeout' ? 'timeout' : 'failed';
      step(outcome, null, outcome, e.message);
      throw e;
    }
    if (signal?.aborted || ctrl?.signal.aborted) {
      outcome = 'cancelled';
      step('cancelled', null, 'cancelled', '这次生成被停掉了。');
      throw new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；可以再来一次。）');
    }
    outcome = 'failed';
    const why = e instanceof Error ? e.message : String(e);
    step('failed', null, 'failed', `生成失败：${why}`);
    throw new LocalError('engine-failed', `生成失败：${why}`, '看这条原始报错定位：显存不足就把尺寸/帧数调小，连不上才去检查设置 → 服务 → 本机服务。', { detail: why });
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    openGate();
    closeProgress();
    activeRuns = Math.max(0, activeRuns - 1);
    for (const staged of [stagedFirst, stagedLast]) {
      if (!staged) continue;
      try { unlinkSync(join(mossFolder(), 'ComfyUI', 'input', staged)); } catch { /* 已经不在了 */ }
    }
    recordRun({ taskId, promptId, size: { width: w, height: h }, steps: Math.max(1, Math.min(20, Math.round(Number(steps) || 8))),
      kind: 'video', tier: tier ?? '', seed: usedSeed, prompt: text,
      processCold: !wasLive, cacheHit, history, samplerNode: VIDEO_SAMPLER_NODE, state: outcome, timings });
    scheduleIdleRelease();
  }
}

/** Whether the H3 video weights are all in place (ComfyUI shared with MOSS; no extra process needed). */
export function videoReadyNow() {
  return mossFound() && videoWeightsNow().missing.length === 0;
}

/**
 * 某一条基座（'fl2va-int8' / 'fl2va-gguf' / 'sulphur-gguf'）的 DiT 在不在：画布的模型下拉据此决定列哪几条，
 * 没装的基座不出现，免得选了才报缺文件。加速器的 LoRA 单独判断（videoAccelReady），因为它是可切的选择。
 * @param {unknown} base
 */
export function videoBaseReady(base) {
  if (!mossFound()) return false;
  const weights = videoWeightsNow();
  return baseWeightsAt(weights.root, String(base ?? ''), inspect).missing.length === 0;
}

/** 某个加速器的 LoRA 在不在（'none' 恒为 true）：画布只用它决定这一档要不要出现在加速器列表里。 @param {unknown} accel */
export function videoAccelReady(accel) {
  if (!mossFound()) return false;
  const weights = videoWeightsNow();
  return accelReadyAt(weights.root, String(accel ?? ''), inspect);
}

/** 这套基座 + 加速器 全部就绪（基座在、LoRA 在）。 @param {unknown} base @param {unknown} accel */
export function videoRecipeReady(base, accel) {
  return videoBaseReady(base) && videoAccelReady(accel);
}

/** Video status for the settings panel: same ComfyUI, but the five H3 weights instead of MOSS's three. */
export async function videoStatus() {
  const port = mossPort();
  const weights = videoWeightsNow();
  const running = await live(port);
  return {
    folder: mossFolder(), port, license: VIDEO_LICENSE,
    running, ready: running && weights.missing.length === 0,
    weights: { dit: Boolean(weights.found.dit), clip: Boolean(weights.found.clip), videoVae: Boolean(weights.found.video_vae), audioVae: Boolean(weights.found.audio_vae), lora: Boolean(weights.found.lora) },
    weightsRoot: weights.root, ...(weights.missing.length ? { missing: weights.missing.map((one) => one.file) } : {}),
  };
}

/** The files in a folder of a project, as the result says. */
export const pictureSize = async (/** @type {string} */ at) => (await stat(at)).size;

const STATUS = /** @type {Record<string, number>} */ ({
  'engine-missing': 424, 'weights-missing': 424, 'runtime-missing': 424, 'port-busy': 409, 'busy': 409,
  'out-of-memory': 424, 'timeout': 504, 'submit-unknown': 504, 'cancelled': 408, 'bad-request': 400,
  'disk-full': 507, 'extract-failed': 500,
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
export async function mossRoute(req, res, parts) {
  try {
    if (parts.length === 1 && parts[0] === 'status' && req.method === 'GET') return json(res, 200, await mossStatus());
    if (parts.length === 1 && parts[0] === 'start' && req.method === 'POST') return json(res, 200, await startMoss(await readJson(req).catch(() => ({}))));
    if (parts.length === 1 && parts[0] === 'stop' && req.method === 'POST') return json(res, 200, await stopMoss());
    if (parts.length === 1 && parts[0] === 'folder' && req.method === 'PUT') {
      const body = await readJson(req);
      setMossFolder(body?.path);
      return json(res, 200, await mossStatus());
    }
    if (parts.length === 1 && parts[0] === 'weights' && req.method === 'PUT') {
      const body = await readJson(req);
      setWeightsFolder(body?.path);
      return json(res, 200, await mossStatus());
    }
    /* 端口：设置 → 服务 → 本机服务 里的“更换端口”，写进偏好并重启自己起的 ComfyUI */
    if (parts.length === 1 && parts[0] === 'port' && req.method === 'PUT') {
      const body = await readJson(req);
      return json(res, 200, await setMossPort(body?.port));
    }
    if (parts.length === 2 && parts[0] === 'runs' && req.method === 'GET') {
      const held = mossRun(parts[1]);
      if (!held) throw new HttpError(404, '没有这个任务。', { code: 'bad-request' });
      return json(res, 200, held);
    }
    /* 冷/热分阶段耗时，以及热加载与空闲释放的当前状态（1.1/1.4 的验收数据从这里取） */
    if (parts.length === 1 && parts[0] === 'metrics' && req.method === 'GET') return json(res, 200, mossMetrics());
    /* 立刻卸载模型、把显存还回去（设置里的“立即释放”，或空闲策略手动触发） */
    if (parts.length === 1 && parts[0] === 'release' && req.method === 'POST') {
      const released = await releaseIdleVram();
      return json(res, 200, { ...released, status: await mossStatus() });
    }
    /* the ComfyUI runtime itself, on demand into Studio's home (src/local-image-runtime.mjs) */
    if (parts.length === 1 && parts[0] === 'runtime' && req.method === 'GET') return json(res, 200, mossRuntime());
    if (parts.length === 2 && parts[0] === 'runtime' && parts[1] === 'download' && req.method === 'POST') {
      if (mossRuntime().installed) return json(res, 200, mossRuntime());
      void installRuntime({ root: runtimeRoot() })
        .then((folder) => writePrefs({ mossFolder: folder }))
        .catch(() => { /* the job's phase and message say why */ });
      return json(res, 202, mossRuntime());
    }
    if (parts.length === 2 && parts[0] === 'runtime' && parts[1] === 'cancel' && req.method === 'POST') {
      cancelRuntime();
      return json(res, 200, mossRuntime());
    }
    /* 运行时的 Python 加速依赖：缺 onnxruntime-gpu 时点一下装；国内镜像优先，随包 wheel 兜底
       （src/local-python-deps.mjs）。装的过程记在 job 里，页面轮询这一条 */
    if (parts.length === 1 && parts[0] === 'deps' && req.method === 'GET') return json(res, 200, await mossDeps());
    if (parts.length === 2 && parts[0] === 'deps' && parts[1] === 'install' && req.method === 'POST') {
      const body = await readJson(req);
      const id = typeof body?.id === 'string' && body.id ? body.id : 'onnxruntime-gpu';
      void installDep({ python: pythonOf(mossFolder()), id }).catch(() => { /* job 的 state 与 message 说为什么 */ });
      return json(res, 202, await mossDeps());
    }
    if (parts.length === 2 && parts[0] === 'deps' && parts[1] === 'cancel' && req.method === 'POST') {
      cancelDep();
      return json(res, 200, await mossDeps());
    }
    /* the three weights, on demand, into the first weight folder (src/local-image-download.mjs) */
    if (parts.length === 1 && parts[0] === 'downloads' && req.method === 'GET') return json(res, 200, { jobs: downloadStates() });
    if (parts.length === 1 && parts[0] === 'download' && req.method === 'POST') {
      const body = await readJson(req);
      const key = typeof body?.key === 'string' ? body.key : '';
      const root = weightRoots()[0];
      if (!root) throw new LocalError('bad-request', '还不知道把权重放到哪个文件夹。', '先在 设置 → 服务 → 本机服务 里指定权重文件夹。');
      void downloadWeight(key, root).catch(() => { /* the job's state says why */ });
      return json(res, 202, { jobs: downloadStates() });
    }
    if (parts.length === 2 && parts[0] === 'download' && parts[1] === 'cancel' && req.method === 'POST') {
      cancelDownload();
      return json(res, 200, { jobs: downloadStates() });
    }
    throw new HttpError(404, 'no such thing');
  } catch (e) {
    throw answer(e);
  }
}

/**
 * Video API, on the same ComfyUI as MOSS. Kept in its own route so the UI can show a separate panel while the engine
 * and ports are shared.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function videoRoute(req, res, parts) {
  try {
    if (parts.length === 1 && parts[0] === 'status' && req.method === 'GET') return json(res, 200, await videoStatus());
    if (parts.length === 2 && parts[0] === 'runs' && req.method === 'GET') {
      const held = mossRun(parts[1]);
      if (!held) throw new HttpError(404, '没有这个任务。', { code: 'bad-request' });
      return json(res, 200, held);
    }
    if (parts.length === 1 && parts[0] === 'generate' && req.method === 'POST') {
      const body = await readJson(req);
      const made = await generateVideo({
        prompt: body?.prompt, width: body?.width, height: body?.height, frames: body?.frames,
        steps: body?.steps, seed: body?.seed, turbo: body?.turbo === true, tier: body?.tier,
        base: typeof body?.base === 'string' ? body.base : '',
        accel: typeof body?.accel === 'string' ? body.accel : '',
        loraStrength: Number.isFinite(Number(body?.loraStrength)) ? Number(body.loraStrength) : 1,
        scheme: typeof body?.scheme === 'string' ? body.scheme : '',
        firstFrame: body?.firstFrame, lastFrame: body?.lastFrame,
        taskId: typeof body?.taskId === 'string' ? body.taskId : '',
      });
      return json(res, 200, { ok: true, ...made });
    }
    throw new HttpError(404, 'no such thing');
  } catch (e) {
    throw answer(e);
  }
}
