// @ts-check
/**
 * An uploaded audio sample: what it is, whether it can be used, and the one file every engine gets.
 *
 * The same file is used for three things (a reference for a generation, a sample to clone a voice from, a source to
 * continue), so it is checked once, here, and every engine downstream gets the same normalized WAV:
 *
 *   44.1 kHz · 16 bit · stereo · WAV (pcm_s16le)
 *
 * Why those numbers: every engine that reads a sample (audio.cpp's `clon`, IndexTTS2's server) resamples anyway, and
 * they all resample to 44.1 kHz — handing them 44.1 kHz stereo 16-bit PCM means nothing is thrown away and nothing is
 * converted twice. They are constants, not a promise: `NORMALIZED` can be changed, and every rule that a number
 * belongs to says why it has that number.
 *
 * A sample that cannot be used is refused **with the reason**, never with "invalid file":
 *
 *   这个格式（.aiff）读不了，请换成 wav、mp3、m4a、flac 或 ogg。
 *   样本只有 1.2 秒，至少需要 5 秒以上的清晰人声。
 *   音频有 3 分 20 秒，太长了：克隆只用一段 10~30 秒的干净人声，请截短一些。
 *   这段音频有 6 个声道（环绕声），克隆需要单声道的人声，请换一段普通录音。
 *   这段音频的采样率只有 8 kHz（电话音质），克隆请用 16 kHz 以上的录音。
 *   这段音频几乎没有声音（最响只有 -60 dB），请录一段有说话声的。
 *
 * The failures are `LocalError`s (src/local-errors.mjs): a code, one line in Chinese, and what to do next. The codes
 * are the ones that table already names — `sample-bad` (the sample cannot be used), `too-long` (it is longer than
 * allowed) — because that is what Studio shows the person.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { LocalError } from './local-errors.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';

const run = promisify(execFile);

/**
 * The rules a sample has to pass, each with the reason it has that number.
 * @typedef {{
 *   minSeconds: number, maxSeconds: number, maxBytes: number, minSampleRate: number,
 *   maxChannels: number, minPeakDb: number, extensions: readonly string[], formats: readonly string[],
 * }} SampleRules
 */

/**
 * The rules, as they are now. Copy it and change what you need to pass to `checkSample`.
 * @type {Readonly<SampleRules>}
 */
export const SAMPLE_RULES = Object.freeze({
  /** 克隆至少要这么多秒：少于 5 秒，声纹的音高、节奏、共鸣都没了，克隆出来不像本人。 */
  minSeconds: 5,
  /** 上限 60 秒：克隆只需要 10~30 秒的干净人声，再长只是让上传和转码白跑。 */
  maxSeconds: 60,
  /** 64 MB：60 秒的 48 kHz 立体声 WAV 约 11 MB；留一倍余量给无损母带。 */
  maxBytes: 64 * 1024 * 1024,
  /** 16 kHz 是电话音质的上限，低于它人声是闷的，克隆不出干净的声音。 */
  minSampleRate: 16000,
  /** 超过两声道就是环绕声，不是人声录音。 */
  maxChannels: 2,
  /** 最响也要到这个 dB 才算数：再轻就是几乎没声音。 */
  minPeakDb: -60,
  /** 收这些扩展名（只是入口；真正认的是 ffprobe 报出来的格式）。 */
  extensions: Object.freeze(['.wav', '.mp3', '.m4a', '.flac', '.ogg']),
  /** ffprobe 报出来的格式名（它把 m4a 报成 mp4/aac，这里都认）。 */
  formats: Object.freeze(['wav', 'mp3', 'm4a', 'mp4', 'aac', 'flac', 'ogg', 'opus']),
});

/**
 * What every engine is handed: 44.1 kHz · 16 bit · stereo · WAV.
 * @type {Readonly<{ sampleRate: number, bitDepth: number, channels: number, container: string }>}
 */
export const NORMALIZED = Object.freeze({ sampleRate: 44100, bitDepth: 16, channels: 2, container: 'wav' });

/**
 * What a sample is, as the file itself says it (never as its name says it).
 * @typedef {{
 *   duration: number, sampleRate: number, channels: number, codec: string, format: string,
 *   bitRate: number, bytes: number, extension: string,
 * }} SampleProbe
 */

/** One ffprobe stream entry, as much as a sample needs. @typedef {{ codec_type?: string, codec_name?: string, sample_rate?: number | string, channels?: number }} ProbeStream */

/** A second, as "1 分 20 秒" or "3.2 秒". @param {number} seconds */
export function humanSeconds(seconds) {
  const s = Math.max(0, Math.round(seconds * 10) / 10);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s - m * 60);
  return rest ? `${m} 分 ${rest} 秒` : `${m} 分`;
}

/**
 * What the file is, read by ffprobe. Throws a `sample-bad` when the file cannot be read at all.
 * @param {string} file
 * @param {{ programs?: { ffmpeg: string, ffprobe: string, dir: string | null } }} [options]
 * @returns {Promise<SampleProbe>}
 */
export async function probeSample(file, { programs } = {}) {
  if (!existsSync(file)) throw new LocalError('sample-bad', '找不到这个音频文件。', '重新选一次文件。');
  const stat = statSync(file);
  const bin = programs ?? ffmpegPrograms();
  let raw = '';
  try {
    const done = await run(bin.ffprobe, [
      '-v', 'error',
      '-show_entries', 'format=duration,format_name,bit_rate,size',
      '-show_entries', 'stream=codec_type,codec_name,sample_rate,channels',
      '-of', 'json', file,
    ], { maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    raw = done.stdout;
  } catch (e) {
    const said = e instanceof Error ? e.message : String(e);
    throw new LocalError('sample-bad', '这个文件读不出声音（可能不是音频，或者已经损坏）。', '换一段能正常播放的音频试试。', { detail: said });
  }
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  const format = parsed?.format ?? {};
  const stream = (parsed?.streams ?? []).find((/** @type {ProbeStream} */ s) => s.codec_type === 'audio') ?? null;
  const duration = Number(format.duration ?? 0);
  const sampleRate = Number(stream?.sample_rate ?? 0);
  const channels = Number(stream?.channels ?? 0);
  return {
    duration: Number.isFinite(duration) ? duration : 0,
    sampleRate: Number.isFinite(sampleRate) ? sampleRate : 0,
    channels: Number.isFinite(channels) ? channels : 0,
    codec: String(stream?.codec_name ?? ''),
    format: String(format.format_name ?? '').split(',')[0] ?? '',
    bitRate: Number(format.bit_rate ?? 0),
    bytes: Number(format.size ?? stat.size),
    extension: extname(file).toLowerCase(),
  };
}

/**
 * Whether a sample can be used, and why not when it cannot.
 * @param {SampleProbe} probe
 * @param {{ rules?: Readonly<SampleRules> }} [options]
 * @returns {{ ok: true } | { ok: false, code: string, message: string, action: string }}
 */
export function checkSample(probe, { rules = SAMPLE_RULES } = {}) {
  const bad = (/** @type {string} */ message, /** @type {string} */ action, /** @type {string} */ code = 'sample-bad') =>
    ({ ok: /** @type {const} */ (false), code, message, action });

  if (!rules.extensions.includes(probe.extension)) {
    return bad(
      `这个格式（${probe.extension || '没有扩展名'}）读不了，请换成 wav、mp3、m4a、flac 或 ogg。`,
      '在文件管理器里另存为 wav，再拖进来。',
    );
  }
  if (!rules.formats.includes(probe.format)) {
    return bad(
      `这个文件其实是 ${probe.format || '别的格式'}，不是音频。`,
      '换一段 wav、mp3、m4a、flac 或 ogg。',
    );
  }
  if (!probe.duration || probe.duration <= 0) {
    return bad('这个文件读不出时长（可能已经损坏，或者根本不是音频）。', '换一段能正常播放的音频试试。');
  }
  if (probe.bytes > rules.maxBytes) {
    return bad(
      `文件有 ${humanSeconds(0) && ''}${(probe.bytes / 1024 / 1024).toFixed(1)} MB，太大了。`,
      `截短一点，或压成 mp3（上限 ${(rules.maxBytes / 1024 / 1024).toFixed(0)} MB）。`,
    );
  }
  if (probe.duration < rules.minSeconds) {
    return bad(
      `样本只有 ${probe.duration.toFixed(1)} 秒，至少需要 ${rules.minSeconds} 秒以上的清晰人声。`,
      '录长一点再传。',
    );
  }
  if (probe.duration > rules.maxSeconds) {
    return bad(
      `音频有 ${humanSeconds(probe.duration)}，太长了：克隆只用一段 10~30 秒的干净人声。`,
      '截一段连续的、不换人的说话声再传。',
      'too-long',
    );
  }
  if (probe.channels > rules.maxChannels) {
    return bad(
      `这段音频有 ${probe.channels} 个声道（环绕声），克隆需要普通的人声录音。`,
      '换一段单声道或双声道的录音。',
    );
  }
  if (probe.channels === 0) {
    return bad('这段音频里没有声音轨道。', '换一段能正常播放的音频试试。');
  }
  if (probe.sampleRate && probe.sampleRate < rules.minSampleRate) {
    return bad(
      `这段音频的采样率只有 ${probe.sampleRate} Hz（电话音质），听起来是闷的。`,
      `请用 ${rules.minSampleRate} Hz 以上的录音（手机自带录音机就可以）。`,
    );
  }
  return { ok: true };
}

/**
 * The same, as a thrown error: what a person can act on.
 * @param {SampleProbe} probe
 * @param {{ rules?: Readonly<SampleRules> }} [options]
 * @returns {void}
 */
export function assertSample(probe, options = {}) {
  const result = checkSample(probe, options);
  if (!result.ok) throw new LocalError(result.code, result.message, result.action);
}

/**
 * The one file every engine gets: 44.1 kHz · 16 bit · stereo · WAV, and how loud it was.
 * @param {string} file
 * @param {{ out?: string, programs?: { ffmpeg: string, ffprobe: string, dir: string | null }, loudness?: boolean }} options
 * @returns {Promise<{ path: string, duration: number, sampleRate: number, channels: number, peakDb: number | null }>}
 */
export async function normalizeSample(file, { out, programs, loudness = true } = {}) {
  if (!out) throw new Error('normalizeSample needs where to write the file.');
  const bin = programs ?? ffmpegPrograms();
  const filter = loudness
    ? `aresample=${NORMALIZED.sampleRate},aformat=sample_fmts=s${NORMALIZED.bitDepth}:channel_layouts=stereo,volumedetect`
    : `aresample=${NORMALIZED.sampleRate},aformat=sample_fmts=s${NORMALIZED.bitDepth}:channel_layouts=stereo`;
  let said = '';
  try {
    const done = await run(bin.ffmpeg, [
      '-hide_banner', '-nostdin', '-y',
      '-i', file,
      '-vn',
      '-af', filter,
      '-ac', String(NORMALIZED.channels),
      '-ar', String(NORMALIZED.sampleRate),
      '-c:a', `pcm_s${NORMALIZED.bitDepth}le`,
      '-f', NORMALIZED.container,
      out,
    ], { maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    said = done.stderr ?? '';
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new LocalError('sample-bad', '这段音频转不出来（文件可能已经损坏）。', '换一段能正常播放的音频试试。', { detail: why });
  }
  const peak = said.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/);
  const normalized = await probeSample(out, { programs: bin });
  return {
    path: out,
    duration: normalized.duration,
    sampleRate: normalized.sampleRate,
    channels: normalized.channels,
    peakDb: peak ? Number(peak[1]) : null,
  };
}

/**
 * The whole thing in one call: what it is → whether it can be used → the one file every engine gets.
 * @param {string} file
 * @param {{ out?: string, programs?: { ffmpeg: string, ffprobe: string, dir: string | null }, rules?: Readonly<SampleRules>, loudness?: boolean }} options
 * @returns {Promise<{ path: string, source: SampleProbe, duration: number, sampleRate: number, channels: number, peakDb: number | null }>}
 */
export async function prepareSample(file, { out, programs, rules = SAMPLE_RULES, loudness = true } = {}) {
  const bin = programs ?? ffmpegPrograms();
  const source = await probeSample(file, { programs: bin });
  assertSample(source, { rules });
  const made = await normalizeSample(file, { out, programs: bin, loudness });
  if (made.peakDb !== null && made.peakDb < rules.minPeakDb) {
    throw new LocalError(
      'sample-bad',
      `这段音频几乎没有声音（最响只有 ${made.peakDb.toFixed(0)} dB）。`,
      '录一段有说话声的再传。',
    );
  }
  return { path: made.path, source, duration: made.duration, sampleRate: made.sampleRate, channels: made.channels, peakDb: made.peakDb };
}

/**
 * The ffmpeg line that makes the normalized file, as a string (for the log and for the help text).
 * @param {string} file
 * @param {string} out
 */
export function transcodeCommand(file, out) {
  return [
    'ffmpeg', '-i', file, '-vn',
    '-af', `aresample=${NORMALIZED.sampleRate},aformat=sample_fmts=s${NORMALIZED.bitDepth}:channel_layouts=stereo`,
    '-ac', String(NORMALIZED.channels), '-ar', String(NORMALIZED.sampleRate),
    '-c:a', `pcm_s${NORMALIZED.bitDepth}le`, '-f', NORMALIZED.container, out,
  ].join(' ');
}

/** Where the default work file of a sample goes, inside a work folder. @param {string} workDir @param {string} name */
export const samplePathIn = (workDir, name) => join(workDir, `${name}.${NORMALIZED.container}`);
