// @ts-check
/**
 * 引擎适配层：AI 页只认工作流和平台，认不出引擎。这个模块是中间那一层。
 *
 *   submit({ task, inputs, refs, seed, index })  接手一个任务，把它跑完，再把它做出来的东西交给 ai.settle()
 *   cancel(taskId)                               停掉正在跑的那一个
 *   channels                                    真的接了的通道
 *   describe(platform)                          这个平台能不能跑、为什么不能
 *
 * 接了真函数的：
 *
 *   local-comfyui  本机 ComfyUI。图片走 moss.generateImage，视频走 moss.generateVideo（studio/server/moss.mjs）。
 *                  本机没有 ComfyUI，或者权重还没有就位，就照实说不行 —— 引擎不假装成功，任务就 failed，
 *                  页面看到的是这句话，不是空的等待。
 *   studio-api    本机音频。音效、音乐、语音走 get.mjs 的 runGet（providers/local.mjs 的本机引擎），文件由它落在
 *                  项目里（assets/audio/…）。本机没有装这个模型，照实说不行。
 *
 * 没有接的（这里是契约占位，不是"快了"）：
 *
 *   comfyui-mirror / runninghub-cn / runninghub-global
 *                  仓库里没有它们的接入点，也没有任何凭据。describe() 说"没有接入"，submit() 当场拒
 *                  （400 engine-unavailable）。这三个平台跑不了，就是跑不了。
 *
 * 引擎自己不写状态：任务的状态由 ai/index.mjs 管（report / reportMoss / settle / fail）。引擎只做三件事：
 * 跑、说进度、把做出来的东西交出去。
 *
 * 依赖都是注进来的（ai / project / moss / local），测试里可以换成假的；真的那几份在 studio/server/server.mjs 里接上。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { MAX_PIXELS, MAX_SIDE as IMAGE_MAX_SIDE, sizeOk as imageSizeOk } from '../../../src/local-image-engines.mjs';
import { CONTEXT_WINDOW_FRAMES, MAX_FRAMES, VIDEO_LONG_SIDES, sizeForFrames, snapFrames } from '../../../src/local-video-engines.mjs';
import { HttpError } from '../http.mjs';
import { BUILTIN_WORKFLOWS, workflowById } from './workflows.mjs';

/** @typedef {import('./types.mjs').AITask} AITask */
/** @typedef {import('./types.mjs').AIChannel} AIChannel */
/** @typedef {import('./types.mjs').AIPlatform} AIPlatform */
/** @typedef {'image' | 'video' | 'audio'} MediaKind */

/**
 * 本机 ComfyUI 的那几份真函数（studio/server/moss.mjs）。这里只写用得到的那几份，测试里换成假的。
 * @typedef {{
 *   generateImage?: (asked: { prompt: string, width?: number, height?: number, steps?: number, cfg?: number, seed?: number, refs?: string[], model?: string, magic?: boolean, snapback?: boolean, signal?: AbortSignal, taskId?: string }) => Promise<{ bytes: Uint8Array, seed?: number, model?: string }>,
 *   generateVideo?: (asked: { prompt: string, width?: number, height?: number, frames?: number, steps?: number, seed?: number, base?: string, accel?: string, signal?: AbortSignal, taskId?: string }) => Promise<{ bytes: Uint8Array, seed?: number, model?: string, filename?: string }>,
 *   mossFound?: () => boolean,
 *   mossReadyNow?: () => boolean,
 *   videoReadyNow?: () => boolean,
 *   upscaleImage?: (asked: { src: string, model?: string, scale?: number, detail?: number, kernels?: string, creativity?: number, seed?: number, signal?: AbortSignal, taskId?: string }) => Promise<{ bytes: Uint8Array, model?: string, scale?: number }>,
 *   upscaleVideo?: (asked: { src: string, model?: string, scale?: number, detail?: number, kernels?: string, stitch?: string, seed?: number, fps?: number, signal?: AbortSignal, taskId?: string }) => Promise<{ bytes: Uint8Array, model?: string, scale?: number, filename?: string }>,
 *   mossRun?: (taskId: string) => { state?: string, stage?: string, percent?: number, pct?: number, message?: string } | null,
 * }} MossEngine
 */
/**
 * 本机音频（providers/local.mjs 那一路，经 get.mjs 的 runGet）。
 * @typedef {{
 *   runAudio?: (asked: { root: string, verb: 'sfx' | 'music' | 'tts', prompt: string, voice: string, seconds: number | null, seed: number | null, out: string, taskId: string, signal: AbortSignal }) => Promise<{ path: string, model?: string }>,
 * }} LocalAudio
 */

/** 真的接了的通道。 */
export const ENGINE_CHANNELS = /** @type {AIChannel[]} */ (['local-comfyui', 'studio-api']);

/** 仓库里没有接入点的三个平台（如实说没有接入）。 */
const CLOUD = /** @type {AIPlatform[]} */ (['comfyui-mirror', 'runninghub-cn', 'runninghub-global']);

const PLATFORM_NAME = /** @type {Record<string, string>} */ ({
  'local-comfyui': '本机 ComfyUI',
  'comfyui-mirror': 'ComfyUI 镜像',
  'runninghub-cn': 'RunningHub 国内',
  'runninghub-global': 'RunningHub 国际',
});

/** 一张卡做的是什么：图片、视频，还是声音。 */
const MEDIA_OF_MAKE = /** @type {Record<string, MediaKind>} */ ({ image: 'image', video: 'video', sfx: 'audio', music: 'audio', tts: 'audio' });

/** 视频卡 → 本机的基座（src/local-video-engines.mjs 的 VIDEO_BASES）。 */
const VIDEO_BASE = /** @type {Record<string, string>} */ ({
  'sulphur3_h3_video': 'sulphur-gguf',
  'h3_fl2va_int8': 'fl2va-int8',
  'h3_fl2va_gguf': 'fl2va-gguf',
});

/** 本机音频引擎一次最多跑多久（秒）：第一次要装权重，慢。 */
const AUDIO_LIMIT_SEC = 900;

const text = (/** @type {unknown} */ v) => (typeof v === 'string' ? v.trim() : '');
const number = (/** @type {unknown} */ v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

/**
 * 本机音频：走 get.mjs 的 runGet（本机 provider）。文件由它落在项目里（assets/audio/…），
 * 所以这里只要把它说的那个路径取出来，交给 settle 记进 canvas-made.json。
 * @param {{ root: string, verb: 'sfx' | 'music' | 'tts', prompt: string, voice: string, seconds: number | null, seed: number | null, out: string, taskId: string, signal: AbortSignal }} asked
 * @returns {Promise<{ path: string, model?: string }>}
 */
const defaultRunAudio = async (asked) => {
  const { runGet } = await import('../get.mjs');
  /** @type {Record<string, unknown>} */
  const given = { out: asked.out, prompt: asked.prompt };
  /* 语音要念的话和音色，那是它自己的两个必填项 */
  if (asked.verb === 'tts') { given.text = asked.prompt; given.voice = asked.voice; }
  if (asked.seconds !== null) given.sec = String(asked.seconds);
  if (asked.seed !== null) given.seed = String(asked.seed);
  /* runGet 把它交给 agent 的那一份收据是一段 JSON 文本；这里要的只是它落在项目里的那个路径 */
  const receipt = await runGet(asked.root, asked.verb, given, { via: 'local', yes: true, signal: asked.signal, timeoutSec: AUDIO_LIMIT_SEC });
  const facts = typeof receipt === 'string' ? JSON.parse(receipt) : receipt;
  const path = String(/** @type {any} */ (facts)?.src ?? '');
  if (!path) throw new Error('本机的音频引擎没有说它的文件落在哪儿。');
  return { path, model: typeof (/** @type {any} */ (facts)?.model) === 'string' ? /** @type {any} */ (facts).model : '' };
};

/**
 * 图片的尺寸：按页面上要的宽高来，但本机的图片引擎只收 1024×1024 以内
 * （src/local-image-engines.mjs 的 sizeOk），超了就按比例缩下来 —— 画幅保住，本机的上限也不破。
 * @param {unknown} size @param {unknown} ratio
 * @returns {{ width: number, height: number }}
 */
const imageSize = (size, ratio) => {
  const asked = text(size).toLowerCase();
  const pair = asked.match(/^(\d+)\s*[x×*]\s*(\d+)$/);
  let width = pair ? Number(pair[1]) : 0;
  let height = pair ? Number(pair[2]) : 0;
  if (!width || !height) {
    const shape = text(ratio) === '9:16' ? [576, 1024] : text(ratio) === '16:9' ? [1024, 576] : [1024, 1024];
    width = shape[0];
    height = shape[1];
  }
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
  let w = Math.max(64, Math.round((width * scale) / 16) * 16);
  let h = Math.max(64, Math.round((height * scale) / 16) * 16);
  if (!imageSizeOk(w, h)) { w = IMAGE_MAX_SIDE; h = IMAGE_MAX_SIDE; }
  return { width: w, height: h };
};

/**
 * 视频的尺寸与帧数：照 providers/local.mjs 那一路算（24 fps → H3 的 17k+5 帧格，装不下就按像素×帧的预算缩画面）。
 * @param {unknown} size @param {unknown} ratio @param {unknown} seconds
 * @returns {{ width: number, height: number, frames: number, windowed: boolean }}
 */
const videoPlan = (size, ratio, seconds) => {
  const long = VIDEO_LONG_SIDES[text(size)] ?? 480;
  const sec = Math.max(1, Math.min(15, Math.round(number(seconds) ?? 5)));
  const frames = Math.min(snapFrames(sec * 24), MAX_FRAMES);
  /* 长片走官方的窗口采样：显存由窗口决定而不是总长 */
  const windowed = long <= 480 && frames > 124;
  const budgetFrames = windowed ? CONTEXT_WINDOW_FRAMES : frames;
  const dims = sizeForFrames(text(ratio) || '16:9', budgetFrames, long);
  return { width: dims.width, height: dims.height, frames, windowed };
};

/**
 * @param {{
 *   ai?: {
 *     report?: (taskId: string, patch: Record<string, unknown>) => Promise<unknown>,
 *     reportMoss?: (taskId: string, run: Record<string, unknown>) => Promise<unknown>,
 *     settle?: (taskId: string, done: { files: Array<{ path: string, make: string }>, prompt?: string, model?: string }) => Promise<unknown>,
 *   },
 *   project?: (id: string) => Promise<{ path: string } | null>,
 *   moss?: MossEngine,
 *   local?: LocalAudio,
 * }} [o]
 */
export function createEngine({ ai = {}, project, moss = {}, local = {} } = {}) {
  /** 正在跑的任务 → 停它的那个开关 */
  /** @type {Map<string, AbortController>} */
  const running = new Map();

  const rootOf = async (/** @type {string} */ projectId) => {
    const found = project ? await project(projectId).catch(() => null) : null;
    if (!found?.path) throw new HttpError(404, 'no such project', { code: 'no-project' });
    return found.path;
  };

  /**
   * 这个平台能不能跑、为什么不能。说不出来的就是不能：引擎不替平台说谎。
   * @param {string} platform
   * @returns {{ platform: string, name: string, connected: boolean, kinds: string[], reason: string }}
   */
  const describe = (platform) => {
    const name = PLATFORM_NAME[platform] ?? String(platform);
    if (CLOUD.includes(/** @type {AIPlatform} */ (platform))) {
      return { platform, name, connected: false, kinds: [], reason: '这个平台还没有接入：仓库里没有它的接入点，也没有任何凭据。' };
    }
    if (platform === 'local-comfyui') {
      const found = moss.mossFound?.() ?? false;
      const image = found && (moss.mossReadyNow?.() ?? false);
      const video = found && (moss.videoReadyNow?.() ?? false);
      const kinds = [...(image ? ['image'] : []), ...(video ? ['video'] : [])];
      const reason = !found
        ? '本机没有 ComfyUI：先在 设置 → 服务 → 本机服务 里装好并启动。'
        : kinds.length ? '' : '本机的 ComfyUI 权重还没有就位。';
      return { platform, name, connected: kinds.length > 0, kinds, reason };
    }
    if (platform === 'studio-api') {
      return { platform, name: 'Studio 自己的通道', connected: false, kinds: [], reason: 'studio-api 是通道，不是平台：它不能被准备成一次运行。' };
    }
    return { platform, name, connected: false, kinds: [], reason: `没有这个平台：${name}` };
  };

  /**
   * 接手一个任务：跑它，说进度，把它的文件交给 settle。
   * 抛出去的错就是任务的错（ai/index.mjs 接住，任务 failed）。
   * @param {{ task: AITask, inputs: Record<string, unknown>, refs: string[], seed: number, index: number }} run
   */
  const submit = async ({ task, inputs, refs, seed, index }) => {
    const platform = String(task.channel ?? '');
    /* 这一张卡做什么：内置的表里没有导入的卡，所以导入的那张要从项目里读回来
     * （ai/workflows.mjs 的 workflowById）——不然导入的工作流就永远跑不起来 */
    const card = BUILTIN_WORKFLOWS.find((one) => one.id === task.workflowId)
      ?? (await workflowById(await rootOf(task.projectId), task.workflowId).catch(() => null));
    const make = text(inputs?.make) || text(inputs?.verb);
    const media = MEDIA_OF_MAKE[make] || text(inputs?.media) || card?.media || '';
    if (CLOUD.includes(/** @type {AIPlatform} */ (platform))) {
      throw new HttpError(400, `这个平台还没有接入：${PLATFORM_NAME[platform] ?? platform}`, { code: 'engine-unavailable' });
    }
    /* Studio 自己的通道跑的是声音；画面和视频是本机 ComfyUI 的 */
    if (platform === 'studio-api' && media !== 'audio') {
      throw new HttpError(400, '这个通道跑不了画面和视频', { code: 'engine-unavailable' });
    }
    /* 超分两张卡：不吃提示词，吃带进来的源文件；引擎（RelayVSR / Kandinsky SR 2.0）与倍数在 inputs 里 */
    if (card?.category === 'image-upscale' || task.workflowId === 'image-upscale') {
      return await runUpscale({ task, inputs, refs, seed });
    }
    if (card?.category === 'video-upscale' || task.workflowId === 'video-upscale') {
      return await runVideoUpscale({ task, inputs, refs, seed });
    }
    if (media === 'audio') return await runAudio({ task, inputs, seed, index, make: make || 'sfx' });
    if (media === 'video') return await runVideo({ task, inputs, refs, seed, index });
    if (media === 'image') return await runImage({ task, inputs, refs, seed, index });
    throw new HttpError(400, `这张卡要做什么，没有说清楚：${task.workflowId}`, { code: 'bad-request' });
  };

  /**
   * 本机 ComfyUI 的图片。
   * @param {{ task: AITask, inputs: Record<string, unknown>, refs: string[], seed: number, index: number }} run
   */
  const runImage = async ({ task, inputs, refs, seed, index }) => {
    const generate = moss.generateImage;
    if (!generate) throw new HttpError(400, '本机没有接上 ComfyUI 的图片引擎', { code: 'engine-unavailable' });
    if (!(moss.mossFound?.() ?? false)) {
      throw new HttpError(400, '本机没有 ComfyUI：先在 设置 → 服务 → 本机服务 里装好并启动', { code: 'engine-unavailable' });
    }
    const prompt = text(inputs?.prompt);
    if (!prompt) throw new HttpError(400, '先写一句要生成什么', { code: 'bad-request' });
    const root = await rootOf(task.projectId);
    const { width, height } = imageSize(inputs?.size, inputs?.ratio);
    const controller = new AbortController();
    running.set(task.taskId, controller);
    const watch = watchRun(task.taskId, controller.signal);
    try {
      await ai.report?.(task.taskId, { state: 'preparing', stage: 'starting' });
      const made = await generate({
        prompt, width, height, steps: number(inputs?.steps) ?? 50, cfg: number(inputs?.cfg) ?? 3,
        seed: seed >= 0 ? seed : -1,
        refs: refs.map((one) => (isAbsolute(one) ? one : join(root, one))),
        /* 卡片上选的模型（Ideogram 4.6 等）与它的两个开关：以前这里没传，选了 Ideogram 也还是走默认模型 */
        model: text(inputs?.model),
        magic: inputs?.magic === true || inputs?.magic === 'true',
        snapback: inputs?.snapback === true || inputs?.snapback === 'true',
        signal: controller.signal, taskId: task.taskId,
      });
      const dir = await mkdtemp(join(tmpdir(), 'hhai-ai-'));
      try {
        const path = join(dir, 'image.png');
        await writeFile(path, made.bytes);
        await ai.report?.(task.taskId, { state: 'running', stage: 'saving' });
        await ai.settle?.(task.taskId, { files: [{ path, make: 'image' }], prompt, model: made.model ?? 'moss_image_int8' });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    } finally {
      watch();
      running.delete(task.taskId);
    }
  };

  /**
   * 本机 ComfyUI 的视频。
   * @param {{ task: AITask, inputs: Record<string, unknown>, refs: string[], seed: number, index: number }} run
   */
  const runVideo = async ({ task, inputs, refs, seed, index }) => {
    const generate = moss.generateVideo;
    if (!generate) throw new HttpError(400, '本机没有接上 ComfyUI 的视频引擎', { code: 'engine-unavailable' });
    if (!(moss.mossFound?.() ?? false)) {
      throw new HttpError(400, '本机没有 ComfyUI：先在 设置 → 服务 → 本机服务 里装好并启动', { code: 'engine-unavailable' });
    }
    const prompt = text(inputs?.prompt);
    if (!prompt) throw new HttpError(400, '先写一句要生成什么', { code: 'bad-request' });
    const root = await rootOf(task.projectId);
    const plan = videoPlan(inputs?.size, inputs?.ratio, inputs?.seconds);
    const controller = new AbortController();
    running.set(task.taskId, controller);
    const watch = watchRun(task.taskId, controller.signal);
    try {
      await ai.report?.(task.taskId, { state: 'preparing', stage: 'starting' });
      const made = await generate({
        prompt, width: plan.width, height: plan.height, frames: plan.frames, steps: number(inputs?.steps) ?? 8,
        seed: seed >= 0 ? seed : -1, base: VIDEO_BASE[task.workflowId] ?? '', accel: 'none',
        signal: controller.signal, taskId: task.taskId,
      });
      const dir = await mkdtemp(join(tmpdir(), 'hhai-ai-'));
      try {
        const path = join(dir, videoName(made.filename));
        await writeFile(path, made.bytes);
        await ai.report?.(task.taskId, { state: 'running', stage: 'saving' });
        await ai.settle?.(task.taskId, { files: [{ path, make: 'video' }], prompt, model: made.model ?? 'h3' });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    } finally {
      watch();
      running.delete(task.taskId);
    }
  };

  /**
   * 本机音频：音效、音乐、语音。文件由本机引擎落在项目里，settle 把它记进 canvas-made.json。
   * @param {{ task: AITask, inputs: Record<string, unknown>, seed: number, index: number, make: string }} run
   */
  const runAudio = async ({ task, inputs, seed, index, make }) => {
    const verb = make === 'music' || make === 'tts' ? make : 'sfx';
    const run = local.runAudio ?? defaultRunAudio;
    const prompt = verb === 'tts' ? text(inputs?.text) || text(inputs?.prompt) : text(inputs?.prompt);
    if (!prompt) throw new HttpError(400, verb === 'tts' ? '先写一句要念的话' : '先写一句要生成什么', { code: 'bad-request' });
    if (verb === 'tts' && !text(inputs?.voice)) {
      throw new HttpError(400, '念出来要选一个音色（voice）', { code: 'bad-request' });
    }
    const root = await rootOf(task.projectId);
    const controller = new AbortController();
    running.set(task.taskId, controller);
    try {
      await ai.report?.(task.taskId, { state: 'preparing', stage: 'starting' });
      /* 秒数按引擎自己的上限夹住：音效 0.5–22 秒，音乐 3–300 秒（get.mjs 的 VERBS） */
      const asked = number(inputs?.seconds);
      const seconds = verb === 'sfx' ? (asked === null ? null : Math.min(22, Math.max(0.5, asked)))
        : verb === 'music' ? (asked === null ? null : Math.min(300, Math.max(3, asked))) : null;
      const made = await run({
        root, verb, prompt, voice: text(inputs?.voice), seconds, seed: seed >= 0 ? seed : null,
        out: `ai-${task.taskId}-${index}`, taskId: task.taskId, signal: controller.signal,
      });
      if (!made?.path) throw new HttpError(400, '本机的音频引擎没有说它的文件落在哪儿', { code: 'engine-failed' });
      await ai.report?.(task.taskId, { state: 'running', stage: 'saving' });
      await ai.settle?.(task.taskId, { files: [{ path: made.path, make: verb }], prompt, model: made.model ?? 'local' });
    } finally {
      running.delete(task.taskId);
    }
  };

  /**
   * 本机 ComfyUI 的图片超分：源图是这次运行带进来的第一张参考图（`refs[0]`），引擎与倍数来自卡片的输入。
   * @param {{ task: AITask, inputs: Record<string, unknown>, refs: string[], seed: number }} run
   */
  const runUpscale = async ({ task, inputs, refs, seed }) => {
    const upscale = moss.upscaleImage;
    if (!upscale) throw new HttpError(400, '本机没有接上超分引擎', { code: 'engine-unavailable' });
    if (!(moss.mossFound?.() ?? false)) {
      throw new HttpError(400, '本机没有 ComfyUI：先在 设置 → 服务 → 本机服务 里装好并启动', { code: 'engine-unavailable' });
    }
    const src = refs[0];
    if (!src) throw new HttpError(400, '先选一张要放大的图片（参考图里的第一张）', { code: 'bad-request' });
    const root = await rootOf(task.projectId);
    const controller = new AbortController();
    running.set(task.taskId, controller);
    const watch = watchRun(task.taskId, controller.signal);
    const model = text(inputs?.model);
    try {
      await ai.report?.(task.taskId, { state: 'preparing', stage: 'starting' });
      const made = await upscale({
        src: isAbsolute(src) ? src : join(root, src), model,
        scale: number(inputs?.scale) ?? 2, detail: number(inputs?.detail) ?? 1,
        kernels: text(inputs?.kernels), creativity: number(inputs?.creativity) ?? 4,
        seed: seed >= 0 ? seed : -1, signal: controller.signal, taskId: task.taskId,
      });
      const dir = await mkdtemp(join(tmpdir(), 'hhai-ai-'));
      try {
        const path = join(dir, 'upscaled.png');
        await writeFile(path, made.bytes);
        await ai.report?.(task.taskId, { state: 'running', stage: 'saving' });
        await ai.settle?.(task.taskId, { files: [{ path, make: 'image' }], prompt: `放大 ${made.scale}×`, model: made.model ?? 'relayvsr_int8' });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    } finally {
      watch();
      running.delete(task.taskId);
    }
  };

  /**
   * 本机 ComfyUI 的视频超分：源片是这次运行带进来的视频（`refs` 里的第一个视频文件）。
   * @param {{ task: AITask, inputs: Record<string, unknown>, refs: string[], seed: number }} run
   */
  const runVideoUpscale = async ({ task, inputs, refs, seed }) => {
    const upscale = moss.upscaleVideo;
    if (!upscale) throw new HttpError(400, '本机没有接上视频超分引擎', { code: 'engine-unavailable' });
    if (!(moss.mossFound?.() ?? false)) {
      throw new HttpError(400, '本机没有 ComfyUI：先在 设置 → 服务 → 本机服务 里装好并启动', { code: 'engine-unavailable' });
    }
    const src = refs.find((one) => /\.(mp4|webm|mov|mkv|m4v)$/i.test(one)) ?? '';
    if (!src) throw new HttpError(400, '先选一段要放大的视频', { code: 'bad-request' });
    const root = await rootOf(task.projectId);
    const controller = new AbortController();
    running.set(task.taskId, controller);
    const watch = watchRun(task.taskId, controller.signal);
    try {
      await ai.report?.(task.taskId, { state: 'preparing', stage: 'starting' });
      const made = await upscale({
        src: isAbsolute(src) ? src : join(root, src), model: text(inputs?.model),
        scale: number(inputs?.scale) ?? 2, detail: number(inputs?.detail) ?? 1,
        kernels: text(inputs?.kernels), stitch: text(inputs?.stitch) || 'pixels',
        seed: seed >= 0 ? seed : 42, fps: number(inputs?.fps) ?? 0,
        signal: controller.signal, taskId: task.taskId,
      });
      const dir = await mkdtemp(join(tmpdir(), 'hhai-ai-'));
      try {
        const path = join(dir, videoName(made.filename));
        await writeFile(path, made.bytes);
        await ai.report?.(task.taskId, { state: 'running', stage: 'saving' });
        await ai.settle?.(task.taskId, { files: [{ path, make: 'video' }], prompt: `放大 ${made.scale}×`, model: made.model ?? 'relayvsr_int8' });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    } finally {
      watch();
      running.delete(task.taskId);
    }
  };

  /**
   * 看着本机 ComfyUI 那一跑自己的进度，转成任务的话（ai/index.mjs 的 reportMoss）。
   * 跑完的那一下不说：结果还没有落进项目，任务是 settle 把它落进去才结束的。
   * @param {string} taskId @param {AbortSignal} signal
   * @returns {() => void} 不看了
   */
  const watchRun = (taskId, signal) => {
    const read = moss.mossRun;
    const say = ai.reportMoss;
    if (!read || !say) return () => {};
    /** @type {NodeJS.Timeout | null} */
    let timer = null;
    const tick = async () => {
      if (signal.aborted) return;
      const run = read(taskId);
      /* 只报还在跑的那几个状态：done/failed 留给引擎自己的结果和错 */
      if (run && ['queued', 'loading', 'sampling', 'decoding', 'saving'].includes(String(run.state))) {
        await say(taskId, run).catch(() => {});
      }
    };
    timer = setInterval(() => { void tick(); }, 1500);
    timer.unref?.();
    return () => { if (timer) clearInterval(timer); timer = null; };
  };

  /**
   * 停掉正在跑的那一个。
   * @param {string} taskId
   * @returns {boolean} 有没有停到
   */
  const cancel = (taskId) => {
    const controller = running.get(taskId);
    if (!controller) return false;
    controller.abort();
    running.delete(taskId);
    return true;
  };

  return { submit, cancel, channels: [...ENGINE_CHANNELS], describe };
}

/**
 * 视频文件的名字：ComfyUI 给的是什么就是什么（mp4 / webm / mov），只认视频的扩展名。
 * @param {unknown} filename
 * @returns {string}
 */
const videoName = (filename) => {
  const name = String(filename ?? '');
  const ext = (name.match(/\.(mp4|webm|mov|m4v)$/i)?.[1] ?? 'mp4').toLowerCase();
  return `video.${ext}`;
};
