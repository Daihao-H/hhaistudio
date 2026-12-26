/**
 * record-worker.mjs — 屏幕录制的采集进程客户端（HHAIStudio 自己的这一侧）
 *
 * 换芯说明（1.1.30）：这一段原先驱动的是 Tools3000 Worker（GPL-3.0，随包 48.5 MB、自带一套 ffmpeg/opencv DLL）。
 * 现在是 OpenScreen 的 `wgc-capture`（MIT，Windows Graphics Capture + Media Foundation，单文件约 600 KB，
 * 静态链接 CRT、零 DLL），源码与区域裁剪补丁都在 `apps/desktop/native/wgc-capture/`，由
 * `scripts/build-wgc-helper.mjs` 编到 `apps/desktop/runtime/wgc-capture/`。
 *
 * 两个进程各管一件事：
 *   · `wgc-capture.exe`  —— 录画面与声音，写分片 mp4（1 秒一片，进程崩了也留到最后一片），stdout 走 NDJSON 事件
 *   · `cursor-sampler.exe` —— 采光标位置/形状与左键按下，写 NDJSON 采样行（采集进程本身不产光标轨迹）
 *
 * 本文件把两者拼成页面要的那一份结果：mp4 + timeline.json（光标轨迹、点击、推镜段），并且保持原来
 * `RecordWorker` 的对外形状（start/stop/abort/on、`{type:'ready'|'recording'|'done'|'error'}`），
 * 所以 main.mjs 那边的接线基本不动。
 *
 * 与上游 helper 的契约（实测，见 native/wgc-capture/src/main.cpp）：
 *   · 整份配置以**单个命令行参数**传进去（argv[1] 就是 JSON 文本，不是文件路径），UTF-8 无 BOM
 *   · stdin 收 `stop` / `pause` / `resume`；stdin 关掉也当 stop 收尾
 *   · `displayX/Y/W/H + hasDisplayBounds` 只是用来认显示器（匹配 EnumDisplayMonitors 的矩形），不是裁剪框
 *   · 区域裁剪是我们自己的补丁：`hasCrop + cropX/cropY/cropWidth/cropHeight`（原图坐标，偶数对齐）
 */

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { suggestZoomSegments } from './record-zoom.mjs';

/** 光标采样间隔（毫秒）。30 次/秒与 30 fps 的片对得上，60 fps 时也够画一条顺滑轨迹。 */
export const CURSOR_INTERVAL_MS = 33;

/** 交给页面的画框/光标默认值：与元数据里同名字段一一对应（readScreencast 会读这些）。 */
const FRAME_META = Object.freeze({
  paddingRatio: 0.092,
  cornerRadius: 18,
  shadowIntensity: 0.72,
  cursorScale: 1.35,
  cursorHighlightHalo: true,
  showClickRipple: true,
  autoFrame: true,
});

/**
 * @typedef {object} RecordJobInput
 * @property {string} outputPath 纯净原片输出路径（.mp4）
 * @property {string} timelineOutPath 时间轴输出路径（.timeline.json）
 * @property {string} [keysOutPath] 旧 Worker 的按键事件路径；新链路不产出按键遥测，收了也不写
 * @property {{x: number, y: number, w: number, h: number}} [region] 录制区域（物理像素，屏幕坐标）；缺省为整块主屏
 * @property {number} [fps]
 * @property {boolean} [captureSystemAudio]
 * @property {boolean} [captureMicrophone]
 * @property {boolean} [includeCursor]
 * @property {number} [countdown] 开录前的倒计时秒数
 * @property {Array<{id?: string, index?: number, x: number, y: number, width: number, height: number, primary?: boolean}>} [displays]
 *   屏幕清单（物理像素，main.mjs 的 recordDisplays 给的就是这个），用来把区域落到正确的显示器上
 */

/**
 * @typedef {object} RecordResult
 * @property {string} rawPath
 * @property {string} timelinePath
 * @property {string} keysPath
 * @property {number} durationMs
 * @property {number} cursorSamples
 * @property {number} clickEvents
 * @property {number} zoomSegments
 */

/**
 * @typedef {{type: 'ready'}
 *   | {type: 'recording', epochWallMs: number}
 *   | {type: 'paused'}
 *   | {type: 'resumed'}
 *   | {type: 'done', result: RecordResult}
 *   | {type: 'error', message: string}} WorkerEvent
 */

/**
 * 采集进程定位：随包捆绑目录（打包后在 `resources/wgc-capture/`）。
 * @param {string} resourcesPath
 * @returns {string}
 */
export function resolveWorkerExe(resourcesPath) {
  return path.join(resourcesPath, 'wgc-capture', 'wgc-capture.exe');
}

/**
 * 光标采样进程：与采集进程同目录，名字固定。
 * @param {string} captureExe
 * @returns {string}
 */
export function resolveSamplerExe(captureExe) {
  return path.join(path.dirname(captureExe), 'cursor-sampler.exe');
}

const evenFloor = (/** @type {number} */ v) => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) & ~1 : 0);
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));

/**
 * 区域 + 屏幕清单 → 这次要录哪块屏的哪一块。纯函数，单测直接吃它。
 *
 * 区域是**虚拟桌面**坐标（record-options 已按虚拟屏校验过），采集进程只认一块屏：所以先挑与区域中心重叠面积
 * 最大的那块屏，再把区域换算成这块屏内的裁剪矩形。没有区域就是整块（主）屏。宽高按偶数向下取整——H.264
 * 的色度是 2×2 采样，奇数边会被编码器拒绝。
 *
 * 没有屏幕清单时（单测、或拿不到 Electron 的 screen）不编一份假屏幕：`bounds: false` 让采集进程自己用主屏，
 * 裁剪矩形按主屏偏移 0 算——只有"主屏就在原点"时才等于真实坐标，所以这只当兜底。
 * @param {{ region?: {x: number, y: number, w: number, h: number}, displays?: Array<{index?: number, x: number, y: number, width: number, height: number, primary?: boolean}> }} job
 * @returns {{ display: {index: number, x: number, y: number, width: number, height: number}, crop: {x: number, y: number, w: number, h: number}, full: boolean, bounds: boolean } | null}
 */
export function capturePlan(job) {
  const screens = (Array.isArray(job?.displays) ? job.displays : [])
    .filter((one) => one && [one.x, one.y, one.width, one.height].every((v) => Number.isFinite(v)) && one.width > 0 && one.height > 0)
    .map((one) => ({
      index: Number.isFinite(one.index) ? Math.max(1, Math.round(one.index)) : 1,
      x: Math.round(one.x),
      y: Math.round(one.y),
      width: Math.round(one.width),
      height: Math.round(one.height),
      primary: one.primary === true,
    }));
  /* 没有屏幕清单（测试、或非 Windows）时按主屏原点 0,0 兜底：区域照原样用 */
  const region = job?.region ?? null;
  if (!screens.length) {
    if (!region) return null;
    const crop = { x: evenFloor(region.x), y: evenFloor(region.y), w: evenFloor(region.w), h: evenFloor(region.h) };
    return { display: { index: 1, x: 0, y: 0, width: 0, height: 0 }, crop, full: false, bounds: false };
  }
  if (!region) {
    const primary = screens.find((one) => one.primary) ?? screens[0];
    return {
      display: primary,
      crop: { x: 0, y: 0, w: evenFloor(primary.width), h: evenFloor(primary.height) },
      full: true,
      bounds: true,
    };
  }
  /* 挑重叠面积最大的那块屏：跨屏的区域归它覆盖得最多的那块 */
  let best = screens[0];
  let bestArea = -1;
  for (const screen of screens) {
    const ox = Math.max(0, Math.min(region.x + region.w, screen.x + screen.width) - Math.max(region.x, screen.x));
    const oy = Math.max(0, Math.min(region.y + region.h, screen.y + screen.height) - Math.max(region.y, screen.y));
    const area = ox * oy;
    if (area > bestArea) {
      bestArea = area;
      best = screen;
    }
  }
  const x = evenFloor(clamp(region.x - best.x, 0, Math.max(0, best.width - 16)));
  const y = evenFloor(clamp(region.y - best.y, 0, Math.max(0, best.height - 16)));
  const w = evenFloor(clamp(region.w, 16, best.width - x));
  const h = evenFloor(clamp(region.h, 16, best.height - y));
  return {
    display: best,
    crop: { x, y, w: Math.max(16, w), h: Math.max(16, h) },
    full: x === 0 && y === 0 && w >= best.width - 1 && h >= best.height - 1,
  };
}

/**
 * 采集进程认的那一份配置。`videoWidth/Height` 给的是裁剪后的尺寸（补丁里用来算缩放到什么大小）。
 * @param {RecordJobInput} job
 * @param {NonNullable<ReturnType<typeof capturePlan>>} plan
 * @param {string} outputPath
 * @returns {Record<string, unknown>}
 */
export function captureRequest(job, plan, outputPath) {
  const { display, crop, full } = plan;
  return {
    schemaVersion: 2,
    recordingId: `hhai-${Date.now()}`,
    sourceType: 'display',
    sourceId: `screen:${display.index - 1}:0`,
    displayId: display.index,
    outputPath,
    videoWidth: crop.w,
    videoHeight: crop.h,
    fps: Number.isFinite(job.fps) ? Math.round(job.fps) : 30,
    captureSystemAudio: job.captureSystemAudio === true,
    captureMic: job.captureMicrophone === true,
    captureCursor: job.includeCursor !== false,
    hasDisplayBounds: plan.bounds !== false,
    displayX: display.x,
    displayY: display.y,
    displayW: display.width,
    displayH: display.height,
    /* 我们的补丁：整屏时不打裁剪标记，走上游原路径 */
    hasCrop: !full,
    cropX: crop.x,
    cropY: crop.y,
    cropWidth: crop.w,
    cropHeight: crop.h,
  };
}

/**
 * 光标采样行 → 框内坐标的 `[ms, x, y, shapeId, 0, 0]`（Tools3000 的元组口径，readScreencast 只认前三列）。
 * 落在框外的采样按边钳住：光标滑出录制区时，画出来的光标停在框边，而不是整段轨迹断掉。
 * @param {Array<{timestampMs?: number, x?: number, y?: number, visible?: boolean, cursorType?: string | null, leftButtonPressed?: boolean}>} rows
 * @param {{startMs: number, crop: {x: number, y: number, w: number, h: number}, cursorTypes: Map<string, number>}} where
 * @returns {{samples: unknown[][], clicks: unknown[][]}}
 */
export function telemetry(rows, where) {
  const { startMs, crop, cursorTypes } = where;
  /** @type {unknown[][]} */
  const samples = [];
  /** @type {unknown[][]} */
  const clicks = [];
  let wasDown = false;
  for (const row of rows) {
    if (!row || !Number.isFinite(row.timestampMs) || !Number.isFinite(row.x) || !Number.isFinite(row.y)) continue;
    const ms = Math.round(row.timestampMs - startMs);
    if (ms < 0) continue;
    const x = Math.round(clamp(row.x - crop.x, 0, Math.max(0, crop.w - 1)));
    const y = Math.round(clamp(row.y - crop.y, 0, Math.max(0, crop.h - 1)));
    const shape = row.cursorType ? cursorTypes.get(row.cursorType) ?? -1 : -1;
    samples.push([ms, x, y, shape, 0, 0]);
    /* 只在「按下」那一下记一次点击：采样是 33 ms 一次，按住不动会连着好几行 true */
    const down = row.leftButtonPressed === true;
    if (down && !wasDown) clicks.push([ms, x, y, 0]);
    wasDown = down;
  }
  return { samples, clicks };
}

export class RecordWorker {
  /** @type {import('node:child_process').ChildProcessWithoutNullStreams | null} */
  child = null;
  /** @type {Array<(e: WorkerEvent) => void>} */
  listeners = [];
  /** @type {import('node:child_process').ChildProcessWithoutNullStreams | null} */
  sampler = null;
  /** 采集进程此刻是否按在暂停上（helper 回了 recording-paused 且没回 resumed） */
  paused = false;

  /** @param {string} exePath 采集进程可执行文件，或测试用的 .mjs 假进程 */
  constructor(exePath, /** @type {{samplerPath?: string}} */ options = {}) {
    this.exePath = exePath;
    this.samplerPath = options.samplerPath ?? resolveSamplerExe(exePath);
  }

  /**
   * @param {(e: WorkerEvent) => void} listener
   * @returns {() => void}
   */
  on(listener) {
    this.listeners.push(listener);
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  /** @param {WorkerEvent} e */
  emit(e) {
    for (const l of this.listeners) l(e);
  }

  /**
   * 启动一次录制会话；resolve 于采集进程退出、元数据写完以后。
   * @param {RecordJobInput} job
   * @returns {Promise<RecordResult>}
   */
  async start(job) {
    if (this.child) throw new Error('record worker already running');

    const dir = path.dirname(job.timelineOutPath);
    await fs.mkdir(dir, { recursive: true });
    await fs.rm(job.outputPath, { force: true }).catch(() => {});

    const plan = capturePlan(job);
    if (!plan) throw new Error('no display to record');
    const request = captureRequest(job, plan, job.outputPath);

    /* 倒计时由我们数：采集进程一启动就开录，没有倒计时开关。数完再拉进程，条上的计时以它报的开录时刻为准。 */
    const countdownMs = Math.max(0, Math.min(10, Number(job.countdown) || 0)) * 1000;
    if (countdownMs) await new Promise((done) => setTimeout(done, countdownMs));

    const scripted = this.exePath.toLowerCase().endsWith('.mjs');
    const command = scripted ? process.execPath : this.exePath;
    /* 整份 JSON 作为**一个**参数传进去（helper 的 argv[1] 就是 JSON 本体，不认文件路径） */
    const argv = [...(scripted ? [this.exePath] : []), JSON.stringify(request)];
    const child = /** @type {import('node:child_process').ChildProcessWithoutNullStreams} */ (
      spawn(command, argv, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    );
    this.child = child;

    /** @type {RecordResult | null} */
    let result = null;
    let errorMessage = '';
    /** @type {number | null} */
    let exitCode = null;
    let stderrText = '';
    let backend = '';
    let encoder = '';
    /** @type {number | null} */
    let recordingAt = null;
    /** @type {Array<{timestampMs?: number, x?: number, y?: number, visible?: boolean, cursorType?: string | null, leftButtonPressed?: boolean}>} */
    const cursorRows = [];

    /* 暂停区间（墙钟毫秒）。helper 是真暂停：暂停时不写帧、时间戳整体扣掉暂停时长
       （native/wgc-capture/src/main.cpp 的 pausedDurationHns / 编码时间戳），音频 mixer 也一起 setPaused。
       所以光标轨迹得同口径：把落在暂停里的采样行删掉，再把后面行的时间前移，否则续录后光标比画面早走一段。 */
    /** @type {Array<{from: number, to: number}>} */
    const pauseSpans = [];
    /** @type {number | null} */
    let pausedFrom = null;

    /* 光标采样与采集同时起：两边都用系统时钟，换算成录制内的毫秒靠 recordingAt 对齐 */
    this.startSampler(cursorRows);

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return; // helper 会混几行人看的日志，忽略
      /** @type {any} */
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      switch (msg.event) {
        case 'ready':
          this.emit({ type: 'ready' });
          break;
        case 'capture-backend':
          backend = String(msg.backend ?? '');
          break;
        case 'encoder-selection':
          encoder = String(msg.videoEncoderRuntime ?? '');
          break;
        case 'recording-started':
          recordingAt = Date.now();
          this.emit({ type: 'recording', epochWallMs: recordingAt });
          break;
        case 'recording-stopped':
          break;
        case 'recording-paused':
          if (pausedFrom === null) pausedFrom = Date.now();
          this.paused = true;
          this.emit({ type: 'paused' });
          break;
        case 'recording-resumed':
          if (pausedFrom !== null) {
            pauseSpans.push({ from: pausedFrom, to: Date.now() });
            pausedFrom = null;
          }
          this.paused = false;
          this.emit({ type: 'resumed' });
          break;
        default:
          break;
      }
    });

    child.stderr.on('data', (/** @type {Buffer} */ buf) => {
      const text = buf.toString('utf8');
      stderrText = (stderrText + text).slice(-4000);
      for (const line of text.split(/\r?\n/)) {
        if (/^ERROR:/i.test(line.trim())) errorMessage = line.trim();
      }
      process.stderr.write(`[wgc-capture] ${text}`);
    });

    await new Promise((resolve) => {
      child.on('exit', (code) => {
        exitCode = code;
        resolve(undefined);
      });
      child.on('error', (error) => {
        stderrText += `\n${error.message}`;
        if (exitCode === null) exitCode = -1;
        resolve(undefined);
      });
    });
    this.child = null;
    /* 收尾时还按在暂停上：那一段按到此刻为止，别让它从时间轴里漏出去 */
    if (pausedFrom !== null) {
      pauseSpans.push({ from: pausedFrom, to: Date.now() });
      pausedFrom = null;
    }
    this.paused = false;
    await this.stopSampler();
    const rows = cursorRows;

    if (exitCode !== 0) {
      /* 诊断只留 helper 自己的那几行，Exception 里别把同一句 ERROR 说两遍 */
      const said = stderrText.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const detail = said.slice(-3).join(' | ').slice(0, 500);
      const base = `the capture helper exited with code ${exitCode}`;
      if (errorMessage) this.emit({ type: 'error', message: errorMessage });
      throw new Error(detail ? `${base}: ${detail}` : base);
    }

    const written = await fs.stat(job.outputPath).catch(() => null);
    if (!written || written.size === 0) throw new Error('the capture helper wrote no file');

    /* 采集进程自己报了开录时刻就用它；没报（极短的片）就退回采样里的第一行 */
    const startMs = recordingAt ?? rows.find((row) => Number.isFinite(row.timestampMs))?.timestampMs ?? Date.now();
    /* 某个墙钟时刻之前一共暂停了多久；暂停内的行按「到暂停开始为止」算，边界行不会被多扣 */
    const pausedMsBefore = (wall) => pauseSpans.reduce((sum, span) => sum + Math.max(0, Math.min(wall, span.to) - span.from), 0);
    /** @type {typeof rows} */
    let keptRows = rows;
    if (pauseSpans.length) {
      keptRows = rows
        .filter((row) => !(Number.isFinite(row.timestampMs)
          && pauseSpans.some((span) => row.timestampMs >= span.from && row.timestampMs < span.to)))
        .map((row) => (Number.isFinite(row.timestampMs)
          ? { ...row, timestampMs: row.timestampMs - pausedMsBefore(row.timestampMs) }
          : row));
    }
    const shapeIds = new Map();
    const { samples, clicks } = telemetry(keptRows, { startMs, crop: plan.crop, cursorTypes: shapeIds });
    const durationMs = Math.max(
      0,
      Number(samples.at(-1)?.[0]) || 0,
      Date.now() - startMs - pausedMsBefore(Date.now()),
    );
    /* 片长以容器为准更准，但这里不为了几十毫秒再起一次 ffprobe：页面拿到素材后会自己探时长 */
    const zoomSegments = suggestZoomSegments({
      cursor: samples,
      clicks,
      width: plan.crop.w,
      height: plan.crop.h,
      durationMs,
    });
    const timeline = {
      schemaVersion: 2,
      timeline: {
        sourceWidth: plan.crop.w,
        sourceHeight: plan.crop.h,
        regionX: plan.display.x + plan.crop.x,
        regionY: plan.display.y + plan.crop.y,
        durationMs,
        fps: request.fps,
        cursorSamples: samples,
        clickEvents: clicks,
        zoomSegments: zoomSegments.map((one) => ({
          enabled: true,
          startMs: one.startMs,
          endMs: one.endMs,
          focusX: one.focusX,
          focusY: one.focusY,
          targetZoom: one.targetZoom,
        })),
        focusEvents: [],
        cutSegments: [],
        windowEvents: [],
        /* 暂停过的段（成片时间轴坐标，已扣掉更早的暂停）：剪辑页拿它在时间轴上画断点，不画也不影响播 */
        pausedIntervals: pauseSpans.map((span) => ({
          startMs: Math.max(0, Math.round(span.from - startMs - pausedMsBefore(span.from))),
          endMs: Math.max(0, Math.round(span.to - startMs - pausedMsBefore(span.to))),
        })),
        ...FRAME_META,
        config: {
          backend,
          encoder,
          source: 'wgc-capture',
          crop: plan.crop,
          display: { x: plan.display.x, y: plan.display.y, width: plan.display.width, height: plan.display.height },
          captureSystemAudio: request.captureSystemAudio,
          captureMicrophone: request.captureMic,
          captureCursor: request.captureCursor,
          cursorSampling: CURSOR_INTERVAL_MS,
          pausedCount: pauseSpans.length,
        },
      },
    };
    await fs.writeFile(job.timelineOutPath, JSON.stringify(timeline), 'utf8');

    result = {
      rawPath: job.outputPath,
      timelinePath: job.timelineOutPath,
      /* 新链路不采按键（旧 Worker 的 keys.json 只有组合键、裸修饰键也没有，双 Ctrl 一直是自己听的） */
      keysPath: '',
      durationMs,
      cursorSamples: samples.length,
      clickEvents: clicks.length,
      zoomSegments: zoomSegments.length,
    };
    this.emit({ type: 'done', result });
    return result;
  }

  /**
   * 拉起光标采样进程。它拿不到（没编出来、被杀毒删了）就只是没有轨迹：录制照常。
   * @param {Array<{timestampMs?: number, x?: number, y?: number, visible?: boolean, cursorType?: string | null, leftButtonPressed?: boolean}>} sink
   */
  startSampler(sink) {
    if (this.samplerPath.toLowerCase().endsWith('.mjs')) {
      /* 测试用假采样器 */
      const fake = spawn(process.execPath, [this.samplerPath, String(CURSOR_INTERVAL_MS)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      this.sampler = /** @type {any} */ (fake);
      createInterface({ input: fake.stdout }).on('line', (line) => this.pushSample(line, sink));
      return;
    }
    try {
      const child = spawn(this.samplerPath, [String(CURSOR_INTERVAL_MS)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      child.on('error', (error) => process.stderr.write(`[wgc-capture] cursor sampler: ${error?.message ?? error}\n`));
      createInterface({ input: child.stdout }).on('line', (line) => this.pushSample(line, sink));
      this.sampler = /** @type {any} */ (child);
    } catch (error) {
      process.stderr.write(`[wgc-capture] cursor sampler not started: ${error?.message ?? error}\n`);
      this.sampler = null;
    }
  }

  /** @param {string} line @param {Array<any>} sink */
  pushSample(line, sink) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) return;
    try {
      const row = JSON.parse(trimmed);
      if (row && row.type === 'sample') sink.push(row);
    } catch {
      /* 半行/坏行跳过 */
    }
  }

  /**
   * 停采样进程：先给它 120 ms 把管道里剩下的行吐完，再杀；行都由 start() 的 sink 收着。
   * 真正的 cursor-sampler 不会自己退（它只在 stdout 断管时退），所以这里必须主动收尾。
   * @returns {Promise<void>}
   */
  async stopSampler() {
    const child = this.sampler;
    this.sampler = null;
    if (!child) return;
    await new Promise((done) => {
      let finished = false;
      const fin = () => { if (!finished) { finished = true; done(undefined); } };
      child.once('close', fin);
      setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 120).unref?.();
      setTimeout(fin, 1500).unref?.();
    });
  }

  /** 请求停止（正常收尾；分片 mp4 里最后一片就是完整到这一秒的画面） */
  stop() {
    if (!this.child) return;
    try {
      this.child.stdin.write('stop\n');
    } catch {
      /* 子进程可能已退出 */
    }
  }

  /**
   * 暂停（helper 的 stdin 契约：`pause`）。真暂停——不写帧、时间戳扣掉这段、音频一起停；
   * 所以续录后画面接着走，不会出现一段静止画面。没在录就什么都不做。
   * @returns {boolean} 是否真的发出去了
   */
  pause() {
    if (!this.child || this.paused) return false;
    try {
      this.child.stdin.write('pause\n');
      this.paused = true;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 继续录（helper 的 stdin 契约：`resume`）。
   * @returns {boolean} 是否真的发出去了
   */
  resume() {
    if (!this.child || !this.paused) return false;
    try {
      this.child.stdin.write('resume\n');
      this.paused = false;
      return true;
    } catch {
      return false;
    }
  }

  /** 立即终止（放弃本次录制） */
  abort() {
    try { this.sampler?.kill(); } catch { /* gone */ }
    this.sampler = null;
    if (!this.child) return;
    this.child.kill();
    this.child = null;
  }

  get running() {
    return this.child !== null;
  }
}

