/**
 * record-worker.mjs — HHAIStudio 主进程侧的 Tools3000 录制 Worker 客户端
 *
 * 职责：拉起源码 fork 出的 GPL Worker（独立进程，进程边界通信），
 *       以 stdin 行协议控制开始/停止，收取 raw.mp4 + timeline.json + keys.json。
 *
 * 合规说明：本文件属 HHAIStudio（MIT）。Worker 为独立 GPL-3.0 程序，
 *          双方仅通过命令行与文件通信，不链接、不静态合并。
 */

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * @typedef {object} RecordJobInput
 * @property {string} outputPath 纯净原片输出路径（.mp4）
 * @property {string} timelineOutPath 时间轴输出路径（.timeline.json）
 * @property {string} [keysOutPath] 按键事件输出路径（.keys.json），可选
 * @property {{x: number, y: number, w: number, h: number}} [region] 录制区域；缺省为全屏
 * @property {number} [fps]
 * @property {number} [bitrateMbps]
 * @property {boolean} [captureSystemAudio]
 * @property {boolean} [captureMicrophone]
 * @property {boolean} [includeCursor]
 * @property {number} [countdown]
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
 *   | {type: 'done', result: RecordResult}
 *   | {type: 'error', message: string}} WorkerEvent
 */

/**
 * Worker 可执行文件定位：随包捆绑目录
 * @param {string} resourcesPath
 * @returns {string}
 */
export function resolveWorkerExe(resourcesPath) {
  return path.join(resourcesPath, 'tools3000-worker', 'Tools3000.exe');
}

export class RecordWorker {
  /** @type {import('node:child_process').ChildProcessWithoutNullStreams | null} */
  child = null;
  /** @type {Array<(e: WorkerEvent) => void>} */
  listeners = [];

  /** @param {string} exePath Worker 可执行文件，或测试用的 .mjs 假 Worker */
  constructor(exePath) {
    this.exePath = exePath;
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
   * 启动一次录制会话；resolve 于子进程退出后
   * @param {RecordJobInput} job
   * @returns {Promise<RecordResult>}
   */
  async start(job) {
    if (this.child) throw new Error('record worker already running');

    // 1) 写作业文件（避免命令行长度与转义问题，沿用上游 --job= 约定）
    const jobDir = path.dirname(job.timelineOutPath);
    await fs.mkdir(jobDir, { recursive: true });
    const jobPath = path.join(jobDir, `.record-job-${Date.now()}.json`);
    await fs.writeFile(
      jobPath,
      JSON.stringify({ ...job, studioMode: true, countdown: job.countdown ?? 0 }),
      'utf8',
    );

    // 2) 拉起 Worker：--worker=record 由 Plugin_Capture 的策略表分发
    /* 测试用假 Worker：以 .mjs 给出时由 node 运行；正式产物是 Tools3000.exe */
    const scripted = this.exePath.toLowerCase().endsWith('.mjs');
    const command = scripted ? process.execPath : this.exePath;
    const argv = [
      ...(scripted ? [this.exePath] : []),
      '--worker=record', `--job=${jobPath}`, `--parent-pid=${process.pid}`,
    ];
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

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return; // 上游可能混入日志，忽略非 JSON 行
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
        case 'recording':
          this.emit({ type: 'recording', epochWallMs: Number(msg.epochWallMs) || 0 });
          break;
        case 'done':
          result = {
            rawPath: msg.rawPath,
            timelinePath: msg.timelinePath,
            keysPath: msg.keysPath ?? '',
            durationMs: Number(msg.durationMs) || 0,
            cursorSamples: Number(msg.cursorSamples) || 0,
            clickEvents: Number(msg.clickEvents) || 0,
            zoomSegments: Number(msg.zoomSegments) || 0,
          };
          break;
        case 'error':
          errorMessage = String(msg.message ?? 'unknown worker error');
          this.emit({ type: 'error', message: errorMessage });
          break;
        default:
          break;
      }
    });

    child.stderr.on('data', (/** @type {Buffer} */ buf) => {
      stderrText += buf.toString('utf8');
      process.stderr.write(`[tools3000-worker] ${buf.toString('utf8')}`);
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
    await fs.unlink(jobPath).catch(() => {});

    if (exitCode !== 0 || !result) {
      const detail = stderrText.trim().split('\n').slice(-3).join(' | ').slice(0, 500);
      const base = errorMessage || `record worker exited with code ${exitCode}`;
      throw new Error(detail ? `${base}: ${detail}` : base);
    }
    this.emit({ type: 'done', result });
    return result;
  }

  /** 请求停止（正常收尾，产出文件完整） */
  stop() {
    if (!this.child) return;
    try {
      this.child.stdin.write('stop\n');
    } catch {
      /* 子进程可能已退出 */
    }
  }

  /** 立即终止（放弃本次录制） */
  abort() {
    if (!this.child) return;
    this.child.kill();
    this.child = null;
  }

  get running() {
    return this.child !== null;
  }
}
