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
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { LocalError } from '../../src/local-errors.mjs';
import { TELA_ACCELS, TELA_BASES, TELA_REF2VA_DIT, TELA_WEIGHTS, telaRecipe } from '../../src/local-tela-engines.mjs';
import { defaultRun, parseNvidiaSmi } from '../../src/hardware-probe.mjs';
import { inferenceEnv } from '../../src/inference-gate.mjs';
import { beginTask, endTask, reportTask } from '../../src/task-progress.mjs';
import { claimEngine, finishJob, leaseState } from './gpu-lease.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { readPrefs, writePrefs } from './prefs.mjs';
import { findFolders, walkFolders } from './discover.mjs';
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
 * What `install-models.ps1` (shipped beside the engine) recorded when it copied the weights in: a model-library
 * index at `<studioHome>/library.json`, sibling of prefs.json. That script is how a fresh machine gets its weights,
 * and it knows the answer — so the app reads it instead of making the user pick the folder again.
 * @returns {string}
 */
function telaFromIndex() {
  try {
    const file = join(studioHome(), 'library.json');
    if (!existsSync(file)) return '';
    const one = JSON.parse(readFileSync(file, 'utf8'));
    const folder = one && one.tela && typeof one.tela.folder === 'string' ? one.tela.folder : '';
    return folder;
  } catch { return ''; }
}

/**
 * Where Tela lives. Asked in this order, and no drive letter is ever written down (the model library moves between
 * machines and drives): the preference the settings page writes, the model-library index the installer wrote, the
 * parent of `TELA_MODELS` (the variable the engine itself reads, so a machine configured once is found again),
 * `TELA_HOME`, Studio's own folder, and finally a sweep of the fixed drives (see sweepForTela) — that last step is
 * what lets a fresh machine work with no settings at all, as long as the folder was copied somewhere on a local disk.
 * @returns {string}
 */
export function telaFolder() {
  const prefs = readPrefs();
  /** @type {string[]} */
  const candidates = [];
  if (typeof prefs.telaFolder === 'string' && prefs.telaFolder) candidates.push(prefs.telaFolder);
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

/** The weights root the engine reads: `TELA_MODELS` wins, else `<folder>/models`. */
export function telaModels() {
  const env = process.env.TELA_MODELS;
  if (env && existsSync(env)) return env;
  return join(telaFolder(), 'models');
}

/** Is Tela installed (binary present)? */
export function telaFound() {
  return Boolean(telaBin());
}

/**
 * Which of the five weights are on disk. Same shape as moss.mjs `weightsAt`, so the settings page and the model list
 * can talk about both engines the same way.
 * @param {string} [dir]
 */
export function weightsAt(dir = telaModels()) {
  const one = weightsFor('tela-fl2va-int8', dir);
  return { dir: one.dir, present: one.present, missing: one.missing };
}

/**
 * What one base is missing. The DiT is the only base-specific file; the text encoder, the two VAEs and the turbo LoRA
 * are shared by every base, so installing Ref2VA beside FL2VA costs one file, not five.
 * @param {unknown} base @param {string} [dir]
 */
export function weightsFor(base, dir = telaModels()) {
  const one = TELA_BASES[typeof base === 'string' && TELA_BASES[base] ? base : 'tela-fl2va-int8'];
  /** Shared tail of TELA_WEIGHTS: clip, video_vae, audio_vae, lora */
  const need = [one.dit, ...TELA_WEIGHTS.slice(1)];
  const missing = need.filter((file) => !existsSync(join(dir, file.folder, file.file)));
  return { dir, present: need.length - missing.length, total: need.length, missing };
}

/** True when the files a base needs are here (the DiT is the only base-specific file). */
export function telaBaseReady(/** @type {unknown} */ base) {
  const name = typeof base === 'string' ? base : '';
  if (!TELA_BASES[name]) return false;
  const dit = TELA_BASES[name].dit;
  return existsSync(join(telaModels(), dit.folder, dit.file));
}

/** True when an accelerator's LoRA is here (`none` needs nothing). */
export function telaAccelReady(/** @type {unknown} */ accel) {
  const one = TELA_ACCELS[String(accel ?? '')];
  if (!one) return false;
  return one.lora ? existsSync(join(telaModels(), one.lora.folder, one.lora.file)) : true;
}

/** A model can be offered only when the binary and all five files are here. */
export function telaReadyNow() {
  if (!telaFound()) return false;
  return weightsAt().missing.length === 0;
}

/** `tela --version`, cached for the session: it spawns a process, and the answer cannot change under us. */
let versionCache = /** @type {string | null} */ (null);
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
 * What the engine sees. `COMFYUI_MODELS=off` and `HF_HUB_CACHE=off` stop it from quietly borrowing ComfyUI's folders
 * (its default fallback order is TELA_MODELS → ComfyUI → HF cache, and a half-shared root is how the wrong
 * quantization gets loaded). The budget caps keep a 12 GB card inside its streamed plan.
 * @param {Record<string, string | undefined>} [extra]
 */
export function telaEnv(extra = {}) {
  const folder = telaFolder();
  return {
    ...inferenceEnv(),
    TELA_MODELS: telaModels(),
    TELA_CACHE: process.env.TELA_CACHE || join(folder, 'cache'),
    TELA_OUTPUT_DIR: process.env.TELA_OUTPUT_DIR || join(folder, 'output'),
    COMFYUI_MODELS: 'off',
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

/** 正在跑的出片进程：取消/超时之后 Windows 上偶尔留个不肯退的，租约交接时按这个名单收尸。 */
const running = new Set();

/**
 * 把还挂着的 tela.exe 杀掉。正常路径上这里永远是空的（进程自己退），只有「取消后子进程没跟着死」才会用上。
 * gpu-lease 在把卡交给别的引擎之前会调它，所以下一个引擎不会撞上一个仍在读 19.5 GB 权重的残留进程。
 */
export async function stopTelaRenders() {
  let killed = 0;
  for (const child of running) {
    try { child.kill('SIGKILL'); killed++; } catch { /* already gone */ }
  }
  running.clear();
  if (killed) logTo(`[tela] killed ${killed} leftover render process(es)`);
  return { released: true, killed, reason: killed ? 'killed' : 'not-running' };
}

/** 卡上现在被占了多少 MiB（null＝问不到，比如没装驱动或没有 nvidia-smi）。 */
async function vramUsedMb() {
  try {
    const out = await defaultRun('nvidia-smi', ['--query-gpu=memory.total,memory.free', '--format=csv,noheader,nounits']);
    const card = parseNvidiaSmi(out)[0];
    return card && card.freeMb != null ? Math.max(0, card.totalMb - card.freeMb) : null;
  } catch { return null; }
}

/** The card's total VRAM in MiB, or null when nvidia-smi cannot answer. */
async function vramTotalMb() {
  try {
    const out = await defaultRun('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits']);
    const card = parseNvidiaSmi(out)[0];
    return card && card.totalMb ? card.totalMb : null;
  } catch { return null; }
}

/** 等显存空到 `limitMb` 以下；问不到或等到头就带着当前读数返回，不在这里拦人。
 * @param {number} limitMb @param {number} maxWaitMs */
async function waitForVramAtMost(limitMb, maxWaitMs) {
  const until = Date.now() + maxWaitMs;
  for (;;) {
    const used = await vramUsedMb();
    if (used == null || used <= limitMb) return used;
    if (Date.now() >= until) return used;
    await new Promise((done) => setTimeout(done, 400));
  }
}

/**
 * One render, as a process. Resolves with the mp4's bytes and what the engine measured.
 *
 * @param {{ prompt: string, width: number, height: number, frames: number, steps?: number,
 *   base?: unknown, accel?: unknown, loraStrength?: number, seed?: number,
 *   firstFrame?: string, lastFrame?: string, audio?: string,
 *   signal?: AbortSignal, taskId?: string, onLine?: (line: string) => void, timeoutMs?: number }} req
 */
export async function generateVideo(req) {
  const bin = telaBin();
  if (!bin) {
    throw new LocalError('model-missing', 'Tela 引擎还没装在这台电脑上（找不到 tela.exe）。',
      '在 设置 → 服务 → 本机服务 里指向 Tela 的安装文件夹（含 app\\bin\\tela.exe 与 models\\）。');
  }
  const weights = weightsFor(req.base);
  if (weights.missing.length) {
    throw new LocalError('model-missing', `这个基座还缺 ${weights.missing.length} 个权重：${weights.missing.map((one) => one.name).join('、')}。`,
      `把缺的文件放到 ${weights.dir} 下对应的 diffusion_models / text_encoders / vae / loras 文件夹，再回来生成。`);
  }
  const recipe = telaRecipe(req.base, req.accel);
  const strength = Math.max(0, Math.min(4, Number(req.loraStrength ?? 1)));
  const seed = Number.isFinite(req.seed) && Number(req.seed) >= 0 ? Math.trunc(Number(req.seed)) : -1;
  const audio = typeof req.audio === 'string' && req.audio ? req.audio : 'none';
  const taskId = typeof req.taskId === 'string' ? req.taskId : '';
  /* 提示词走文件（--prompt @file）：中文长句放在命令行上会撞 32k 上限，而且引号在 cmd 里的转义会吃掉字符 */
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const promptFile = join(tmpdir(), `tela-prompt-${stamp}.txt`);
  const out = join(tmpdir(), `tela-out-${stamp}.mp4`);
  await writeFile(promptFile, req.prompt, 'utf8');
  /* 显存预算按卡算，不写死：12 GB 得 10gb（与 2026-12-24 在这块 2060 上的实测一致，留 2 GB 给显示与上下文），
     24 GB 得 22gb，8 GB 的 3070 / 4060 得 6gb —— 写死 10gb 在 8 GB 卡上会直接 out of memory。
     读不到卡时退回 10gb，因为那是唯一验证过的取值。 */
  const cardMb = await vramTotalMb();
  const vramBudget = cardMb ? `${Math.max(4, Math.floor(cardMb / 1024) - 2)}gb` : '10gb';
  /** @type {string[]} */
  const args = ['render',
    '--checkpoint', recipe.dit.file,
    /* 三段量化与磁盘上的文件名一致：INT8 ConvRot 的 DiT / 编码器 / 视频 VAE。Tela 默认就取文件里的
       .comfy_quant 标记，这里显式写出来是为了让命令行本身说清「跑的是哪套」，日志里能对得上。 */
    '--quant', 'dit=int8', '--quant', 'text=int8', '--quant', 'vae-video-dec=int8',
    /* sm_75 上 spark（稀疏注意力）未验证：官方 0.49 版本说 20/16 系可用，但那是 ComfyUI 的节点；Tela 自己的
       --spark 在这块卡上没测过，先关着跑通，再单独试开。 */
    '--spark', 'off',
    '--size', `${req.width}x${req.height}`,
    '--frames', String(req.frames),
    '--steps', String(recipe.steps),
    '--cfg', String(recipe.cfg),
    '--shift', recipe.shift,
    '--sampler', recipe.sampler,
    '--seed', String(seed),
    '--audio', audio,
    '--vram-budget', vramBudget,
    '--ram-budget', '32gb',
    '--preview', 'off',
    '--prompt', `@${promptFile}`,
    '-o', out];
  if (recipe.lora && strength > 0) args.push('--lora', `${recipe.lora.file}:${strength}:fold`);
  if (recipe.knots) args.push('--knots', recipe.knots.join(','));
  if (req.firstFrame) args.push('--first-frame', req.firstFrame);
  if (req.lastFrame) args.push('--last-frame', req.lastFrame);

  /* 把卡要过来。ComfyUI 很可能正热着（MOSS 的 7 GB 编码器和 5 GB DiT 都在显存里），而 Tela 一上来就要
     10 GB 的流式窗口：不先让它 /free 回来，这场必然是 out of memory。claim 会把对方的模型卸掉并交接租约。 */
  await claimEngine('tela');
  /* /free 是「Python 已经丢了张量」，不等于「驱动已经收回显存」：Tela 秒级启动，所以要真看一眼再 spawn。 */
  const stillUsed = await waitForVramAtMost(3000, 20_000);
  if (stillUsed != null && stillUsed > 3000) logTo(`[tela] starting anyway, ${stillUsed} MiB still in use elsewhere`);
  const started = Date.now();
  beginTask(taskId, 'analyse');
  let held = '';
  /** @type {string[]} */
  const tail = [];
  const onLine = (/** @type {string} */ line) => {
    const one = line.trim();
    if (!one) return;
    tail.push(one);
    if (tail.length > 40) tail.shift();
    req.onLine?.(one);
    /* 阶段里程碑只用来给画布一个"到哪一步了"的说法：Tela 不打印逐 step 进度，
       所以按它自己会说的那几行推一个节点，而不是假装有精确百分比。 */
    if (one.startsWith('model checkpoint=')) reportTask(taskId, 'analyse', 4);
    else if (one.startsWith('text_weights')) reportTask(taskId, 'analyse', 8);
    else if (one.includes('released text_encoder')) reportTask(taskId, 'analyse', 22);
    else if (one.startsWith('schedule ')) reportTask(taskId, 'analyse', 30);
    else if (one.startsWith('decode video_vae')) reportTask(taskId, 'analyse', 94);
    else if (one.startsWith('stages ')) reportTask(taskId, 'analyse', 99);
    /* 采样与解码都在这两行里，日志会自己说话：stages 里 sample_ms / decode_ms 就是实测值 */
    if (one.startsWith('[tela:perf]')) logTo(one);
  };
  const consume = (/** @type {Buffer | string} */ chunk) => {
    held += String(chunk);
    const lines = held.split(/\r?\n/);
    held = lines.pop() ?? '';
    for (const one of lines) onLine(one);
  };

  await new Promise((/** @type {(v?: unknown) => void} */ done, /** @type {(e: Error) => void} */ fail) => {    const child = execFile(bin, args, {
      windowsHide: true,
      maxBuffer: 32 << 20,
      timeout: req.timeoutMs ?? 1_800_000,
      signal: req.signal,
      env: telaEnv(),
    }, (e, _stdout, stderr) => {
      if (held.trim()) onLine(held);
      if (!e) { done(); return; }
      endTask(taskId);
      logTo(`---- render failed ----\n${tail.join('\n')}\n${stderr ?? ''}`);
      if (req.signal?.aborted || e.name === 'AbortError') {
        fail(new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）'));
        return;
      }
      const said = tail.slice(-6).join(' ');
      const why = /multiple of 32/.test(said) ? '出片尺寸必须是 32 的倍数（比如 480×288，不是 480×272）。'
        : /out of memory|cudaMalloc|CUDA error/.test(said) ? '显存不够：12 GB 卡上 Tela 要独占，先关掉 ComfyUI / ACE 再试，或把分辨率降到 480p。'
          : /not found|missing/i.test(said) ? '权重或二进制没找到：检查 Tela 安装文件夹与 models 目录。'
            : `引擎退出码 ${e.code ?? '未知'}。`;
      fail(new LocalError('engine-failed', `Tela 没有出片：${why}`, '看 ~/.hhai-studio/logs/tela.log 的最后几行（那里有引擎原话）。', { detail: said }));
    });
    child.stdout?.on('data', consume);
    child.stderr?.on('data', consume);
    running.add(child);
    child.on('close', () => running.delete(child));
  }).finally(() => finishJob('tela'));
  endTask(taskId);

  const ms = Date.now() - started;
  /** @type {Buffer} */
  let bytes;
  try {
    bytes = await readFile(out);
  } catch {
    throw new LocalError('engine-failed', 'Tela 跑完了但没有落出文件。', '看 ~/.hhai-studio/logs/tela.log 里 -o 的那一行。');
  }
  const perf = tail.find((one) => one.startsWith('stages ')) ?? '';
  return {
    bytes,
    seed: seed < 0 ? 0 : seed,
    size: `${req.width}x${req.height}`,
    frames: req.frames,
    ms,
    recipe,
    detail: perf,
    log: tail.join('\n'),
  };
}

/**
 * What the settings page shows: installed or not, what it would run, and the measured shape of the last render.
 * `doctor` is deliberately not run here — it loads CUDA and takes seconds; the page asks for it on demand.
 */
export function telaStatus() {
  const folder = telaFolder();
  const weights = weightsAt();
  return {
    installed: telaFound(),
    folder,
    bin: telaBin(),
    models: weights.dir,
    version: versionCache ?? '',
    ready: telaFound() && weights.missing.length === 0,
    missing: weights.missing.map((one) => ({ file: one.file, folder: one.folder, name: one.name, bytes: one.bytes })),
    /* 盘上已装的字节数：两个 DiT 都算，用户看的是"这套库占了多少地方" */
    bytes: [...TELA_WEIGHTS, TELA_REF2VA_DIT].reduce((sum, one) => sum + (existsSync(join(weights.dir, one.folder, one.file)) ? one.bytes : 0), 0),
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
  writePrefs({ telaFolder: folder });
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
      return json(res, 200, { ...telaStatus(), version: await telaVersion(), lease: leaseState() });
    }
    if (parts.length === 1 && parts[0] === 'folder' && req.method === 'PUT') {
      const body = await readJson(req);
      setTelaFolder(body?.path);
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
