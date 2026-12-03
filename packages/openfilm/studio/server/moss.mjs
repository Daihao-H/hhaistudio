// @ts-check
/**
 * MOSS-Image, made by the ComfyUI beside Studio. ComfyUI is a service of its own (Python, its own model loaders): Studio
 * starts it on 127.0.0.1:8188 when a picture is asked for, sends it a workflow, waits for the picture, and stops the
 * instance it started when Studio goes away. An instance the person started is reused and never stopped by Studio.
 *
 *   GET  /api/local-image/status              where ComfyUI is, whether it answers, whether the weights are all there
 *   POST /api/local-image/start               start it and wait for /system_stats (180 s at most)
 *   POST /api/local-image/stop                only an instance Studio started itself
 *   POST /api/local-image/generate            one picture; its workflow is built in src/local-image-engines.mjs
 *   POST /api/local-image/generate/cancel     /interrupt, then the wait ends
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
import { appendFileSync, copyFileSync, existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { studioHome } from './projects.mjs';
import { LocalError, explain } from '../../src/local-errors.mjs';
import { MOSS_LICENSE, buildWorkflow, sizeOk, weightsAt } from '../../src/local-image-engines.mjs';
import { VIDEO_ID, VIDEO_LICENSE, VIDEO_BASES, MAX_SIDE, baseWeightsAt, accelReadyAt, videoRecipe, buildVideoWorkflow, buildPrecisionWorkflow, recipeWeightsAt, sizeOk as videoSizeOk, weightsAt as videoWeightsAt } from '../../src/local-video-engines.mjs';
import { cancelDownload, downloadStates, downloadWeight } from '../../src/local-image-download.mjs';
import { COMFY_RUNTIME, cancelRuntime, comfyRootIn, installRuntime, runtimeState } from '../../src/local-image-runtime.mjs';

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
  };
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
 *   runtime: { installed: boolean, target: string, version: string, bytes: number } }} MossStatus
 */

/** The instance this Studio started, if it started one. */
const own = /** @type {{ pid: number | null, child: import('node:child_process').ChildProcess | null, error: string | null, stopping: boolean, smartMemory: boolean }} */ ({ pid: null, child: null, error: null, stopping: false, smartMemory: false });
/** Concurrent panels share one startup instead of spawning duplicate Python processes on the same port. */
/** @type {Promise<{ ok: boolean } & MossStatus> | null} */
let starting = null;
/** @type {string[]} */
let saidLines = [];
/** Where pictures are, by the taskId the asker gave. */
const runs = new Map();

/** Whether a path is a ComfyUI folder: its own Python and main.py. @param {string} folder */
function hasComfyUI(folder) {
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

/** The folder ComfyUI is in as configured, else the first usual one found. @returns {string} */
export function mossFolder() {
  const prefs = readPrefs();
  if (typeof prefs.mossFolder === 'string' && prefs.mossFolder) return prefs.mossFolder;
  const env = typeof process.env.HHAI_COMFYUI_DIR === 'string' ? process.env.HHAI_COMFYUI_DIR : '';
  if (env && hasComfyUI(env)) return env;
  /* 离线安装包会把 ComfyUI 放进 Studio 自己的 home：先认这里，用户打开就能用，不必再选文件夹 */
  const installed = comfyRootIn(runtimeRoot());
  if (installed) return installed;
  return DEFAULT_FOLDERS.find(hasComfyUI) ?? '';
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

/** Whether something listens on a port. @param {number} port @returns {Promise<boolean>} */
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

/** Whether ComfyUI answers on its port. @param {number} port */
async function live(port) {
  try {
    const said = await probeJson('/system_stats', port);
    return said && typeof said === 'object';
  } catch { return false; }
}

/** The weight folders, in the order they are tried: the person's, the env's, the usual ones. */
function weightRoots() {
  const prefs = readPrefs();
  /** @type {string[]} */
  const list = [];
  const held = prefs.imageWeightRoots;
  if (Array.isArray(held)) list.push(...held.filter((one) => typeof one === 'string' && one));
  else if (typeof held === 'string' && held) list.push(held);
  if (typeof process.env.HHAI_IMAGE_WEIGHTS === 'string' && process.env.HHAI_IMAGE_WEIGHTS) list.push(process.env.HHAI_IMAGE_WEIGHTS);
  /* the models folder of the ComfyUI that was found: its loaders look there, and a download goes there too */
  const comfy = mossFolder();
  if (comfy) list.push(join(comfy, 'ComfyUI', 'models'));
  return [...new Set(list.map((one) => resolve(one)))];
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
 * A file ComfyUI reads its models through, pointing at the weights where they are (they are never copied): passed as
 * `--extra-model-paths-config`. @param {string} root
 */
function extraModelPaths(root) {
  const at = join(studioHome(), 'moss-extra-model-paths.yaml');
  mkdirSync(dirname(at), { recursive: true });
  const yaml = [
    '# MOSS-Image 权重所在（HHAIStudio 生成，删掉无妨：下次生成会重建）',
    'hhai_image:',
    `  base_path: ${root.replace(/\\/g, '/')}`,
    '  diffusion_models: diffusion_models',
    '  text_encoders: text_encoders',
    '  vae: vae',
    '  loras: loras',
    '',
  ].join('\n');
  writeFileSync(at, yaml, 'utf8');
  return at;
}

/** What ComfyUI's own error means for the person, in one line: never its traceback. @param {unknown} raw */
export function humanError(raw) {
  const said = typeof raw === 'string' ? raw : '';
  if (!said) return null;
  if (/out of memory|OutOfMemory|显存|内存/i.test(said)) return '显存或内存不够；关掉占显存的程序，或把分辨率降到 768×768 再试。';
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
    weights: found, weightsRoot: weights.root, idle: mossIdleState(), ...(missing.length ? { missing } : {}), ...(error ? { error } : {}),
    runtime: { installed: Boolean(comfyRootIn(runtimeRoot())), target: runtimeRoot(), version: COMFY_RUNTIME.version, bytes: COMFY_RUNTIME.bytes } };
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
async function startMossOnce({ waitMs = 180_000, needImageWeights = true, weightsRoot = '' } = {}) {
  const folder = mossFolder();
  const python = pythonOf(folder);
  const weights = weightsNow();
  if (!python) {
    throw new LocalError('engine-missing', '没有找到 ComfyUI 运行时。', '在 设置 → 服务 → 本机服务 里指定 ComfyUI 文件夹（里面有 python_embeded\\python.exe 与 ComfyUI\\main.py）。');
  }
  if (needImageWeights && weights.missing.length) {
    throw new LocalError('weights-missing', `MOSS-Image 还缺 ${weights.missing.length} 个权重文件。`, `把 ${weights.missing.map((one) => one.file).join('、')} 放到权重文件夹（默认在 ComfyUI 的 models 文件夹），或指定已有权重的文件夹。`);
  }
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
    if (await portOpen(port)) throw new LocalError('port-busy', `端口 ${port} 已被其它程序占用，ComfyUI 没法启动。`, '关掉占用该端口的程序，或在设置里换一个端口。');
    spawnSidecar(folder, python, port, root, smartMemory);
  }
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (await live(port)) {
      own.error = null;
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
 * @param {{ smartMemory?: boolean }} [options]
 */
export function comfyArguments(folder, port, modelPaths, mode = process.env.HHAI_COMFYUI_VRAM_MODE ?? 'auto', options = {}) {
  const flags = { auto: [], normal: [], low: ['--lowvram'], high: ['--highvram'], cpu: ['--cpu'] };
  const selected = Object.hasOwn(flags, mode) ? mode : 'auto';
  const envSmart = process.env.HHAI_COMFYUI_SMART_MEMORY;
  const smart = envSmart === '1' ? true : envSmart === '0' ? false : options.smartMemory === true;
  const memory = smart ? [] : ['--disable-smart-memory'];
  return [join(folder, 'ComfyUI', 'main.py'), '--listen', '127.0.0.1', '--port', String(port),
    ...flags[/** @type {keyof typeof flags} */ (selected)], ...memory, '--disable-auto-launch', '--extra-model-paths-config', modelPaths];
}

/**
 * Spawn ComfyUI in a process of its own; its words go to Studio's log, its last lines are kept for a failure.
 * @param {string} folder @param {string} python @param {number} port @param {string} weightsRoot
 * @param {boolean} [smartMemory]
 */
function spawnSidecar(folder, python, port, weightsRoot, smartMemory = false) {
  own.stopping = false;
  own.error = null;
  own.smartMemory = smartMemory;
  saidLines = [];
  let child;
  try {
    child = spawn(python, comfyArguments(folder, port, extraModelPaths(weightsRoot), undefined, { smartMemory }), {
      cwd: join(folder, 'ComfyUI'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1', HF_HUB_OFFLINE: '1' },
    });
  } catch (e) {
    own.error = `ComfyUI 没有启动（${e instanceof Error ? e.message : String(e)}）${tail() ? `：${tail()}` : ''}`;
    logLine(`spawn failed: ${own.error}`);
    return;
  }
  own.pid = child.pid ?? null;
  own.child = child;
  logLine(`started ${python} --port ${port} (pid ${child.pid ?? '?'}) smartMemory=${smartMemory}`);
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
      own.error = `ComfyUI 启动后立刻退出了（退出码 ${code ?? '未知'}）${tail() ? `：${tail()}` : ''}。完整原因见设置 → 服务里的日志（app\\logs）；端口 ${port} 被其它程序占用时也会这样。`;
    }
  });
  child.unref();
}

/** Stop the instance Studio started itself, when Studio goes away. */
export function dispose() {
  cancelIdleRelease();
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
  if (!at || !isAbsolute(at)) throw new LocalError('bad-request', '这个文件夹路径无效。', '选放着 diffusion_models、text_encoders、vae 三个文件夹的那一层。');
  const folder = resolve(at);
  const seen = weightsAt(folder, inspect);
  writePrefs({ imageWeightRoots: [folder, ...weightRoots().filter((one) => one !== folder)] });
  if (seen.missing.length) {
    throw new LocalError('weights-missing', `这个文件夹里还缺 ${seen.missing.length} 个权重文件。`, `需要 ${seen.missing.map((one) => `${one.folder}\\${one.file}`).join('、')}。`);
  }
  return folder;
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
  /* a late message from an older run of the same taskId must not write over the newer one */
  if (token !== undefined && held && held.token !== token) return;
  runs.set(taskId, { ...state, ...(token !== undefined ? { token } : {}), at: Date.now() });
  const timer = setTimeout(() => runs.delete(taskId), 300_000);
  timer.unref?.();
}

/** Where a picture is. @param {string} taskId */
export const mossRun = (taskId) => runs.get(taskId) ?? null;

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
let imageGate = /** @type {Promise<void>} */ (Promise.resolve());
/** @type {ReturnType<typeof setTimeout> | null} */
let idleTimer = null;
/** The last runs that ended, for the metrics page and for cold/hot comparisons.
 * @type {Array<{ taskId: string, promptId: string, size: { width: number, height: number }, steps: number,
 *   kind: 'image' | 'video', tier: string, seed: number | null, prompt: string,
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
    keepWarm: prefs.mossKeepWarm !== false,
    idleReleaseMs: idleMsOf(prefs.mossIdleReleaseMs ?? DEFAULT_IDLE_RELEASE_MS),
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

/** After a run: free at once when the person turned warm-keeping off, else after the idle delay. */
function scheduleIdleRelease() {
  cancelIdleRelease();
  if (activeRuns > 0) return;
  const prefs = readPrefs();
  if (prefs.mossKeepWarm === false) { void releaseIdleVram(); return; }
  const ms = idleMsOf(prefs.mossIdleReleaseMs ?? DEFAULT_IDLE_RELEASE_MS);
  if (ms === 0) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeRuns === 0) void releaseIdleVram();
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
 *   kind: 'image' | 'video', tier: string, seed: number | null, prompt: string, processCold: boolean,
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
 *   kind: 'image' | 'video', tier: string, seed: number | null, prompt: string, processCold: boolean,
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
 * `signal` cancels (`/interrupt` first). Returns the PNG's bytes and what it was made with.
 * @param {{ prompt: string, width?: number, height?: number, steps?: number, cfg?: number, seed?: number, ref?: string,
 *   refs?: string[], mask?: string, strength?: number, refStrength?: number, tier?: string, signal?: AbortSignal, taskId?: string,
 *   timeoutMs?: number }} asked
 *   `ref` is one reference picture (img2img); `refs` is several (多图参考) and wins over `ref`.
 *   `mask` is an absolute path: the PNG whose transparent part is redrawn, only used with a single reference.
 *   `refStrength` is how strongly the references are followed when the edit LoRA is installed (1 = as trained).
 *   `tier` is the画质档位 this run used ('low' … 'max', from providers/local.mjs): it goes into the metrics record so a
 *   run can be read back as「哪一档、多慢」, the same way a video run carries 'quality' / 'speed'.
 */
export async function generateImage({ prompt, width = 1024, height = 1024, steps = 50, cfg = 3, seed = -1, ref = '', refs = undefined, mask = '', strength = 0.6, refStrength = 1, tier = '', signal, taskId = '', timeoutMs = 900_000 }) {
  const text = String(prompt ?? '').trim();
  if (!text) throw new LocalError('bad-request', '先写一句要生成什么。', '例如「雨后的旧巷子，清晨，胶片质感」。');
  const w = Math.round(Number(width) || 1024);
  const h = Math.round(Number(height) || 1024);
  if (!sizeOk(w, h)) throw new LocalError('bad-request', '这个尺寸太大了（首版最长边 1024，总像素不超过 1024×1024）。', '把分辨率降到 1024×1024 以内再试。');

  /* 闸门放在参数校验之后：尺寸不合法的请求不该占住队列。等前一张图做完再往下走。 */
  const previousRun = imageGate;
  /** @type {() => void} */
  let openGate = () => {};
  imageGate = new Promise((resolve) => { openGate = resolve; });
  await previousRun;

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
  const stop = (/** @type {string} */ why = 'run') => {
    logLine(`local run stopped (${why})`);
    ctrl?.abort();
    void fetch(`${base(port)}/interrupt`, { method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => {});
  };

  try {
    step('queued', null, 'queued', '正在启动 ComfyUI…');
    await startMoss({ waitMs: 180_000 });
    await releaseForKindSwitch(port, 'image');
    /* 图生图：LoadImage 只读 ComfyUI 自己的 input 目录，先把参考图放进去（一张或多张同一个去处） */
    const refList = (Array.isArray(refs) ? refs : []).filter(Boolean);
    if (refList.length) refList.forEach((file, i) => stagedRefs.push(stageReference(file, `${taskId || startedAt}-ref${i}`)));
    else if (ref) stagedRef = stageReference(ref, taskId || String(startedAt));
    /* 局部重绘的 mask 一样要先进 input 目录；只在单张参考图时成立，否则工作流里也会忽略 */
    if (mask && (stagedRef || stagedRefs.length === 1)) stagedMask = stageReference(mask, `${taskId || startedAt}-mask`);
    const workflow = buildWorkflow({ prompt: text, width: w, height: h, steps, cfg, seed,
      ref: stagedRef, refs: stagedRefs.length ? stagedRefs : undefined, mask: stagedMask, strength,
      refStrength, editLora: refList.length > 1 ? editLoraName() : '' });
    usedSeed = workflow.seed;
    const clientId = `hhai-${taskId || startedAt}-${Math.random().toString(36).slice(2, 8)}`;

    ctrl = new AbortController();
    signal?.addEventListener('abort', () => stop('request-aborted'), { once: true });
    timer = setTimeout(() => stop('timeout'), timeoutMs);
    timer.unref?.();
    step('queued', null, 'queued', '排队中…');

    const res = await fetch(`${base(port)}/prompt`, { method: 'POST', signal: ctrl.signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow.prompt, client_id: clientId }) });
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
        if (cachedNodesOf(data).includes(SAMPLER_NODE)) cacheHit = true;
        step('loading', null, 'loading', '正在读取已缓存的提示词…');
        return;
      }
      if (type === 'executing') {
        const node = String(data?.node ?? '');
        if (!node) { step('saving', null, 'saving', '正在收尾…'); return; }
        if (node === SAMPLER_NODE) {
          timings.samplingAt ??= Date.now();
          step('sampling', Math.max(lastPct, 0), 'sampling', '正在采样…');
          return;
        }
        if (node === '8') { timings.samplingEndAt ??= Date.now(); step('decoding', null, 'decoding', '正在解码画面…'); return; }
        if (node === '9') { step('saving', null, 'saving', '正在保存…'); return; }
        step('loading', null, 'loading', NODE_SAY[node] ?? '正在准备…');
        return;
      }
      if (type === 'progress') {
        const value = Number(data?.value);
        const max = Number(data?.max);
        const node = String(data?.node ?? SAMPLER_NODE);
        /* only the sampler is a real percentage: loading and decoding stay indeterminate */
        if (node !== SAMPLER_NODE || !(max > 0) || !Number.isFinite(value)) return;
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
      const said = await probeJson(`/history/${encodeURIComponent(id)}`, port, 5000).catch(() => null);
      if (said && said[id]) {
        history = said[id];
        /* ComfyUI 自己记着哪些节点没重算：采样节点在里面＝这次命中缓存，没有真生成 */
        if (cachedSampler(history, SAMPLER_NODE)) cacheHit = true;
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
    return { bytes, seed: workflow.seed, size: workflow.size, promptId: id, model: 'moss_image_int8' };
  } catch (e) {
    if (e instanceof LocalError) {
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
    signal?.removeEventListener('abort', /** @type {any} */ (stop));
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
      processCold: !wasLive, cacheHit, history, samplerNode: SAMPLER_NODE, state: outcome, timings,
    });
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
  const stop = (/** @type {string} */ why = 'run') => {
    logLine(`local run stopped (${why})`);
    ctrl?.abort();
    void fetch(`${base(port)}/interrupt`, { method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => {});
  };

  try {
    step('queued', null, 'queued', '正在启动 ComfyUI…');
    await startMoss({ waitMs: 180_000, needImageWeights: false, weightsRoot: weights.root });
    await releaseForKindSwitch(port, 'video');
    /* 首/尾帧走 LoadImage：MiniMaxH3ImageToVideo 要 IMAGE 张量，LoadImage 又只读 ComfyUI 的 input 目录，
       所以先把文件复制进去，再把文件名交给工作流 */
    if (firstFrame) stagedFirst = stageReference(firstFrame, `${taskId || startedAt}-first`);
    if (lastFrame) stagedLast = stageReference(lastFrame, `${taskId || startedAt}-last`);
    ctrl = new AbortController();
    signal?.addEventListener('abort', () => stop('request-aborted'), { once: true });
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
      const warmRes = await fetch(`${base(port)}/prompt`, { method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: warm, client_id: `${clientIdBase}-warm` }) });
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

    const res = await fetch(`${base(port)}/prompt`, { method: 'POST', signal: ctrl.signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow.prompt, client_id: clientId }) });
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
      const said = await probeJson(`/history/${encodeURIComponent(id)}`, port, 5000).catch(() => null);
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
    signal?.removeEventListener('abort', /** @type {any} */ (stop));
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
  'out-of-memory': 424, 'timeout': 504, 'cancelled': 408, 'bad-request': 400,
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
