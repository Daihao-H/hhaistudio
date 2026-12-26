#!/usr/bin/env node
/**
 * record-selftest.mjs — 不开 Electron，直接验一遍本机的录屏链路（采集 helper + 光标采样 + 元数据）。
 *
 * 它是一个"照 main.mjs 那样调 RecordWorker"的最小驱动：起录（可给区域）、录 N 秒、停、落盘，然后用同目录的
 * ffprobe（有就用）报一下容器里的真实尺寸/帧率/时长。装完新机器、换了显卡驱动、怀疑录屏坏了的时候先跑它：
 * 它不通，软件里也不会通。
 *
 * 用法：
 *   node apps/desktop/scripts/record-selftest.mjs                       # 整块主屏，6 秒，30 fps，带系统声
 *   node apps/desktop/scripts/record-selftest.mjs --seconds=10 --fps=60
 *   node apps/desktop/scripts/record-selftest.mjs --region=200,150,1200,700
 *   node apps/desktop/scripts/record-selftest.mjs --out=D:\tmp\rec      # 落盘目录（默认系统临时目录）
 *
 * 产出的三个文件：screen.mp4（分片 mp4）、timeline.json（光标/点击/推镜）、probe.txt（ffprobe 的读数）。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { RecordWorker, resolveWorkerExe } from '../src/record-worker.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');

/** `--k=v` 形式的参数 */
const argv = new Map(
  process.argv.slice(2)
    .filter((one) => one.startsWith('--'))
    .map((one) => {
      const at = one.indexOf('=');
      return at < 0 ? [one.slice(2), 'true'] : [one.slice(2, at), one.slice(at + 1)];
    }),
);

const seconds = Math.max(1, Number(argv.get('seconds') ?? 6));
const fps = Number(argv.get('fps') ?? 30);
const outDir = argv.get('out') ?? path.join(os.tmpdir(), `hhai-record-selftest-${Date.now()}`);
const regionArg = argv.get('region');
/** @type {{x: number, y: number, w: number, h: number} | undefined} */
let region;
if (regionArg) {
  const parts = regionArg.split(',').map((one) => Number(one.trim()));
  if (parts.length !== 4 || parts.some((one) => !Number.isFinite(one))) {
    console.error('--region 要是 x,y,w,h 四个整数（物理像素）');
    process.exit(2);
  }
  region = { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
}

/* 开发态：采集 helper 在 apps/desktop/runtime/wgc-capture/；打包态才在 resources/ 下 */
const captureExe = existsSync(path.join(APP, 'runtime', 'wgc-capture', 'wgc-capture.exe'))
  ? path.join(APP, 'runtime', 'wgc-capture', 'wgc-capture.exe')
  : resolveWorkerExe(APP);
if (!existsSync(captureExe)) {
  console.error(`找不到采集 helper：${captureExe}\n先跑 node apps/desktop/scripts/build-wgc-helper.mjs（Windows + MSVC）`);
  process.exit(1);
}
console.log(`helper: ${captureExe}`);
console.log(`out:    ${outDir}`);
console.log(`plan:   ${seconds}s · ${fps} fps · ${region ? `region ${region.x},${region.y} ${region.w}x${region.h}` : 'whole primary screen'}`);

mkdirSync(outDir, { recursive: true });

/**
 * 屏幕清单（物理像素）：采集进程要拿它认显示器（它比对的必须是真实显示器矩形）。
 * 只有 Windows 需要；用 .NET 的 Screen 枚举，主屏排在第一位。
 * @returns {Array<{index: number, x: number, y: number, width: number, height: number, primary: boolean}>}
 */
function screens() {
  if (process.platform !== 'win32') return [];
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$all = [System.Windows.Forms.Screen]::AllScreens',
    '$out = @()',
    'foreach ($s in $all) { $b = $s.Bounds; $out += [pscustomobject]@{ x = $b.X; y = $b.Y; width = $b.Width; height = $b.Height; primary = $s.Primary } }',
    'ConvertTo-Json -InputObject @($out) -Compress',
  ].join('; ');
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  if (run.status !== 0 || !run.stdout.trim()) return [];
  try {
    const list = JSON.parse(run.stdout.trim());
    const rows = Array.isArray(list) ? list : [list];
    return rows.map((one, index) => ({
      index: index + 1,
      x: Number(one.x),
      y: Number(one.y),
      width: Number(one.width),
      height: Number(one.height),
      primary: one.primary === true,
    }));
  } catch {
    return [];
  }
}

const displays = screens();
if (displays.length) {
  console.log(`displays: ${displays.map((one) => `${one.index}:${one.width}x${one.height}@${one.x},${one.y}${one.primary ? ' primary' : ''}`).join(' · ')}`);
}

const worker = new RecordWorker(captureExe);
worker.on((event) => {
  if (event.type === 'recording') console.log(`recording at ${new Date(event.epochWallMs).toISOString()}`);
  if (event.type === 'error') console.error(`error: ${event.message}`);
});

const startedAt = Date.now();
const running = worker.start({
  outputPath: path.join(outDir, 'screen.mp4'),
  timelineOutPath: path.join(outDir, 'timeline.json'),
  ...(region ? { region } : {}),
  ...(displays.length ? { displays } : {}),
  fps,
  captureSystemAudio: argv.get('audio') !== 'false',
  captureMicrophone: false,
  includeCursor: argv.get('cursor') !== 'false',
});
const stopped = new Promise((done) => setTimeout(done, seconds * 1000)).then(() => worker.stop());
const [result] = await Promise.all([running, stopped]).catch((error) => {
  console.error(`failed: ${error?.message ?? error}`);
  process.exit(1);
});

console.log(`\nmp4:        ${result.rawPath}`);
console.log(`timeline:   ${result.timelinePath}`);
console.log(`durationMs: ${result.durationMs}（墙钟 ${Date.now() - startedAt - seconds * 1000} ms 收尾）`);
console.log(`cursor:     ${result.cursorSamples} 个采样 / ${result.clickEvents} 次点击`);
console.log(`zoom:       ${result.zoomSegments} 段自动推镜`);

const meta = JSON.parse(readFileSync(result.timelinePath, 'utf8')).timeline;
console.log(`meta:       ${meta.sourceWidth}x${meta.sourceHeight} @ ${meta.fps} fps · backend=${meta.config.backend} · encoder=${meta.config.encoder}`);

/* ffprobe 有就探一遍容器：客户端报的尺寸/帧率与文件里写的是不是一回事 */
const probe = path.join(APP, '..', '.worktrees', 'ai-page', 'tools', 'ffmpeg', 'bin', 'ffprobe.exe');
const probeExe = existsSync(probe) ? probe : 'ffprobe';
const read = spawnSync(probeExe, [
  '-v', 'error', '-select_streams', 'v:0',
  '-show_entries', 'stream=width,height,avg_frame_rate,duration',
  '-of', 'default=nw=1', result.rawPath,
], { encoding: 'utf8' });
if (read.status === 0 && read.stdout.trim()) {
  console.log(`\nffprobe:\n${read.stdout.trim()}`);
  process.exit(0);
}
console.log('\n（没有 ffprobe：跳过容器探测，客户端读数见上）');
