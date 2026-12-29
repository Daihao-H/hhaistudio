/**
 * 归一（conform）：把任意源素材变成「FFmpeg 滤镜图能直接吃」的形状。
 *
 * 为什么需要它：真实工程里的录屏五花八门——自带音轨、帧率 29.8665、没有色彩标记、HEVC、SAR 非 1:1、隔行。
 * 现有 native 单层路径逐条拒绝它们（`probeSource`/`probeFlexibleSource`），于是一部部都落回页面逐帧。
 * 归一之后只剩「h264 / 24–60 fps 网格 / yuv420p / bt709 标记齐全 / 无音轨」，滤镜图才敢直接叠。
 *
 * 归一产物进缓存（`.film/cache/conform/`），键 = 源文件身份 + 归一参数；同一素材导出十次只归一一次。
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';

const run = promisify(execFile);

/** 读一条素材的流信息（只读需要判定的字段）；失败返回空数组，交由调用方按「没有视频流」处理。 */
export async function probeStreams(file, { signal } = {}) {
  try {
    const { stdout } = await run(ffmpegPrograms().ffprobe, [
      '-v', 'error', '-show_streams',
      '-show_entries', 'stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,field_order,color_space,color_transfer,color_primaries,color_range,sample_aspect_ratio,duration',
      '-of', 'json', file,
    ], { windowsHide: true, timeout: 8000, maxBuffer: 4 << 20, signal });
    return JSON.parse(stdout).streams ?? [];
  } catch { return []; }
}

/** 需要归一的理由；空数组表示源片本来就能直用。 */
export function conformReasons(streams, fps) {
  const list = Array.isArray(streams) ? streams : [];
  const v = list.find((s) => s.codec_type === 'video');
  if (!v) return ['没有视频流'];
  const reasons = [];
  if (list.length !== 1) reasons.push('源片带音轨（或多余流）');
  if (v.codec_name !== 'h264') reasons.push(`编码 ${v.codec_name}`);
  if (v.pix_fmt !== 'yuv420p') reasons.push(`像素格式 ${v.pix_fmt}`);
  if (v.sample_aspect_ratio && v.sample_aspect_ratio !== '1:1') reasons.push(`SAR ${v.sample_aspect_ratio}`);
  if (v.field_order && !['progressive', 'unknown'].includes(v.field_order)) reasons.push(`隔行 ${v.field_order}`);
  if ([v.color_space, v.color_transfer, v.color_primaries].some((c) => c !== 'bt709')) reasons.push('色彩未标 bt709');
  if (v.color_range !== 'tv') reasons.push(`range 不是 tv`);
  const [n, d] = String(v.avg_frame_rate ?? '0/1').split('/').map(Number);
  const rate = d ? n / d : 0;
  /* 容差取千分之一而不是现有 native 的 0.02：合成要按帧索引取画面，差 0.0056 帧率累积到一分钟就错位一帧 */
  if (!(rate > 0) || Math.abs(rate - fps) > 0.001) reasons.push(`帧率 ${rate ? rate.toFixed(4) : '未知'} ≠ ${fps}`);
  return reasons;
}

/** 归一滤镜链：顺序不能乱——先几何解隔行，再重采样到帧率网格，再定色彩，最后统一像素格式。 */
export function conformFilter({ fps, w, h, streams, keepSize = true }) {
  const v = (Array.isArray(streams) ? streams : []).find((s) => s.codec_type === 'video') ?? {};
  const chain = [];
  if (v.field_order && !['progressive', 'unknown'].includes(v.field_order)) chain.push('yadif=0:-1:0');
  chain.push(`fps=${fps}`);
  const size = keepSize && v.width > 0 && v.height > 0 ? `${v.width}:${v.height}` : `${w}:${h}`;
  chain.push(`scale=${size}:flags=lanczos`);
  if (v.width > 0 && v.height > 0) chain.push('setsar=1');
  if ([v.color_space, v.color_transfer, v.color_primaries].some((c) => c !== 'bt709') || v.color_range !== 'tv') {
    chain.push('setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv');
    chain.push('scale=out_color_matrix=bt709:out_range=tv');
  }
  chain.push('format=yuv420p');
  return chain.join(',');
}

/** 归一产物路径：键里带源身份与目标参数，换帧率/换盘符都不会误用旧产物。 */
export function conformKey({ source, stamp, size, fps }) {
  const hash = createHash('sha1')
    .update(String(source)).update('|').update(String(stamp?.mtimeMs ?? 0)).update('|').update(String(stamp?.size ?? 0))
    .update('|').update(`${fps}`).update('|').update(`${size.w}x${size.h}`)
    .digest('hex').slice(0, 16);
  return `${hash}-${fps}-${size.w}x${size.h}.mp4`;
}

/** 归一命令：只取视频流、不带音轨（声音走既有的 filmSound 混音），产物必须能逐帧对齐。 */
export function conformArgs({ input, output, filter }) {
  return [
    '-v', 'error', '-nostdin', '-y',
    '-i', input,
    '-map', '0:v:0', '-an',
    '-vf', filter,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '4', '-pix_fmt', 'yuv420p',
    '-g', '60', '-movflags', '+faststart',
    output,
  ];
}

/** 归一一段素材；已经在缓存里就只读一次 stat。返回 { path, w, h, frames, conformed, reasons }。 */
export async function conformSource(root, src, { fps, size, cacheDir, signal, probe = probeStreams }) {
  const input = join(root, src);
  const stamp = await stat(input);
  const key = conformKey({ source: src, stamp, size, fps });
  const output = join(cacheDir, key);
  const streams = await probe(input, { signal });
  const reasons = conformReasons(streams, fps);
  if (reasons.length === 0) return { path: input, w: 0, h: 0, frames: 0, conformed: false, reasons };
  let cached = false;
  try {
    cached = (await stat(output)).size > 0;
  } catch { cached = false; }
  if (!cached) {
    await mkdir(cacheDir, { recursive: true });
    const filter = conformFilter({ fps, w: size.w, h: size.h, streams });
    await run(ffmpegPrograms().ffmpeg, conformArgs({ input, output, filter }), {
      windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 8 << 20, signal,
    });
  }
  /* 归一产物自己也要报尺寸与帧数：调用方按帧索引取画面，不能回头再用源片参数 */
  const made = await probe(output, { signal });
  const v = made.find((s) => s.codec_type === 'video') ?? {};
  const dur = Number(v.duration ?? 0);
  return {
    path: output, w: Number(v.width ?? 0), h: Number(v.height ?? 0),
    frames: dur > 0 ? Math.round(dur * fps) : 0,
    conformed: true, cached, reasons,
  };
}
