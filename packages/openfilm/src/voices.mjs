// @ts-check
/**
 * The voices made on this computer: `~/.hhai-studio/voices/<id>/`.
 *
 *   <id>/
 *     reference.wav   the normalized sample (44.1 kHz · 16 bit · stereo) every engine reads
 *     meta.json       what it is: the name, where it came from, when it was made, how long it is,
 *                     the engine and the model, the parameters that made it, and what the sample says
 *     waveform.png    a picture of it (optional; ffmpeg draws it)
 *
 * The folder sits beside the other faces of HHAIStudio's home (`projects/`, `Saved/`, `exports/`) and touches none of
 * them: the voices folder is only ever read and written here.
 *
 * **Deleting a voice deletes that one folder and nothing else.** The id is checked (letters, digits, `-` and `_`
 * only — no path separators, no `..`), and the folder that is about to be removed is checked to be inside the voices
 * folder before anything is deleted. A voice is never removed by accident, and no other data of the person is.
 *
 * This is the voice a **local** clone made. The voices of the online services (ElevenLabs, Inworld, Cartesia) are a
 * different thing and a different place: they are in the Studio's own library (`library/voices.json`), and nothing here
 * has anything to do with them.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LocalError } from './local-errors.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { SAMPLE_RULES } from './audio-sample.mjs';

/** The sample's own length, said the way the rules say it (the rules are the truth; these words follow them). */
export const SAMPLE_SECONDS = `${SAMPLE_RULES.minSeconds} 到 ${SAMPLE_RULES.maxSeconds} 秒`;

const run = promisify(execFile);

/** The file every engine reads. */
export const REFERENCE_FILE = 'reference.wav';
/** What it is, written beside it. */
export const META_FILE = 'meta.json';
/** Its picture, beside it. */
export const WAVEFORM_FILE = 'waveform.png';
/** Its shape, as numbers, so a page can draw it without opening the audio. */
export const PEAKS_FILE = 'waveform.json';
/** How many bars the small waveform has. */
export const PEAKS = 64;

/**
 * Where the voices are: `OPENFILM_VOICES`, else `~/.hhai-studio/voices` — beside the projects and the saved things,
 * like them shared by every build of HHAIStudio on this computer.
 */
export const voicesRoot = () => (process.env.OPENFILM_VOICES ?? '').trim() || join(home(), 'voices');

/** Where the person's own things are kept (the same folder prefs.mjs uses). */
const home = () => process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');

/** An id a voice may have: letters, digits, `-` and `_`. Nothing that could walk out of the folder. */
export const VOICE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * The folder of one voice, checked twice: the id may not be anything but a name, and the folder has to be inside the
 * voices folder.
 * @param {string} id
 * @returns {string}
 */
export function voiceFolder(id) {
  const name = String(id ?? '').trim();
  if (!VOICE_ID.test(name)) {
    throw new LocalError('bad-request', '这个音色的编号不合法。', '用只有字母、数字、- 和 _ 的编号。');
  }
  const root = resolve(voicesRoot());
  const at = resolve(root, name);
  if (at !== root && !at.startsWith(root + sep)) {
    throw new LocalError('bad-request', '这个音色不在音色目录里。', '换一个编号。');
  }
  return at;
}

/**
 * A new id for a voice: a short name of its own, never taken. Readable on purpose — it is a folder a person may see.
 * @param {string} [prefix]
 */
export function newVoiceId(prefix = 'v') {
  const now = new Date();
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const rand = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0');
  return `${prefix}-${stamp}-${rand}`;
}

/**
 * The small waveform of a WAV file: how loud each bar is, from 0 to 1.
 * @param {Buffer} wav
 * @param {number} [bars]
 * @returns {number[]}
 */
export function waveform(wav, bars = PEAKS) {
  const peaks = new Array(bars).fill(0);
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF') return peaks;
  let rate = 0;
  let channels = 1;
  let bits = 16;
  /** @type {Buffer | null} */
  let data = null;
  for (let at = 12; at + 8 <= wav.length;) {
    const id = wav.toString('ascii', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === 'fmt ') { channels = wav.readUInt16LE(at + 10); bits = wav.readUInt16LE(at + 22); }
    if (id === 'data') { data = wav.subarray(at + 8, Math.min(wav.length, at + 8 + size)); break; }
    at += 8 + size + (size & 1);
  }
  if (!data || bits !== 16) return peaks;
  const frames = Math.floor(data.length / 2 / Math.max(1, channels));
  if (!frames) return peaks;
  const step = Math.max(1, Math.floor(frames / bars));
  for (let bar = 0; bar < bars; bar++) {
    let loudest = 0;
    const from = bar * step;
    const to = Math.min(frames, from + step);
    for (let frame = from; frame < to; frame++) {
      const at = frame * channels * 2;
      const value = Math.abs(data.readInt16LE(at)) / 32768;
      if (value > loudest) loudest = value;
    }
    peaks[bar] = Math.round(loudest * 1000) / 1000;
  }
  return peaks;
}

/**
 * How long a PCM WAV plays, in seconds; null when it is not one.
 * @param {Buffer} wav
 */
export function wavSeconds(wav) {
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF') return null;
  let rate = 0;
  for (let at = 12; at + 8 <= wav.length;) {
    const id = wav.toString('ascii', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === 'fmt ') rate = wav.readUInt32LE(at + 16);
    if (id === 'data') {
      const there = wav.length - at - 8;
      return rate ? Math.round(((size && size < there ? size : there) / rate) * 1000) / 1000 : null;
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

/**
 * Whether a sample is long enough and short enough to be a voice. The numbers are the sample rules' own
 * (src/audio-sample.mjs): 5 to 60 seconds, because a shorter one has no voice left in it and a longer one only makes
 * the upload and the conversion work for nothing.
 * @param {number} seconds
 */
export function checkSample(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new LocalError('sample-bad', '这个音色样本读不出时长。', `换一段 ${SAMPLE_SECONDS}、干净的人声样本。`);
  }
  if (seconds < SAMPLE_RULES.minSeconds) {
    throw new LocalError('sample-bad', `这个音色样本只有 ${seconds.toFixed(1)} 秒，太短了。`, `换一段 ${SAMPLE_RULES.minSeconds} 秒以上的干净人声样本。`);
  }
  if (seconds > SAMPLE_RULES.maxSeconds) {
    throw new LocalError('sample-bad', `这个音色样本有 ${seconds.toFixed(1)} 秒，太长了。`, `换一段 ${SAMPLE_SECONDS}、干净的人声样本。`);
  }
}

/**
 * @typedef {{
 *   id: string, name: string, createdAt: string, duration: number | null, durationSec: number | null,
 *   sampleRate: number | null, channels: number | null, source: string,
 *   engine: string | null, model: string | null, params: Record<string, unknown>,
 *   refText: string, reference: string, waveform: string | null, peaks: number[], folder: string,
 * }} Voice
 */

/**
 * meta.json as it is on disk: only what a voice report reads, each field checked before it is used.
 * @typedef {{ duration?: unknown, name?: unknown, createdAt?: unknown, sampleRate?: unknown, channels?: unknown, source?: unknown, engine?: unknown, model?: unknown, params?: Record<string, unknown>, refText?: unknown }} VoiceMeta
 */

/**
 * What a voice is, read from its own meta.json.
 * @param {string} id
 * @returns {Voice | null}
 */
export function readVoice(id) {
  let at;
  try { at = voiceFolder(id); } catch { return null; }
  const metaAt = join(at, META_FILE);
  if (!existsSync(metaAt)) return null;
  /** @type {VoiceMeta} */
  let meta = {};
  try { meta = JSON.parse(readFileSync(metaAt, 'utf8')) ?? {}; } catch { meta = {}; }
  /** @type {number[]} */
  let peaks = [];
  try { peaks = JSON.parse(readFileSync(join(at, PEAKS_FILE), 'utf8'))?.peaks ?? []; } catch { /* no shape: the voice is still there */ }
  const duration = typeof meta.duration === 'number' ? meta.duration : null;
  return {
    id: basename(at),
    name: String(meta.name ?? basename(at)),
    createdAt: String(meta.createdAt ?? ''),
    duration,
    durationSec: duration,
    sampleRate: typeof meta.sampleRate === 'number' ? meta.sampleRate : null,
    channels: typeof meta.channels === 'number' ? meta.channels : null,
    source: String(meta.source ?? 'local'),
    engine: typeof meta.engine === 'string' ? meta.engine : null,
    model: typeof meta.model === 'string' ? meta.model : null,
    params: (meta.params && typeof meta.params === 'object') ? meta.params : {},
    /* 参考样本里说的那句话（Breeze 这类引擎要它才能克隆；没有就是没有，不猜） */
    refText: typeof meta.refText === 'string' ? meta.refText : '',
    reference: join(at, REFERENCE_FILE),
    waveform: existsSync(join(at, WAVEFORM_FILE)) ? join(at, WAVEFORM_FILE) : null,
    peaks,
    folder: at,
  };
}

/**
 * Every voice on this computer, newest first.
 * @param {{ root?: string }} [options]
 * @returns {Voice[]}
 */
export function listVoices({ root = voicesRoot() } = {}) {
  let names = [];
  try { names = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
  const voices = [];
  for (const name of names) {
    const voice = readVoice(name);
    if (voice) voices.push(voice);
  }
  voices.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return voices;
}

/**
 * Keep a voice: its normalized sample, what it is, and (maybe) its picture.
 * @param {{
 *   id?: string, name: string, reference: string | Buffer, duration?: number | null, sampleRate?: number | null,
 *   channels?: number | null, source?: string, engine?: string | null, model?: string | null,
 *   params?: Record<string, unknown>, createdAt?: string, waveform?: boolean, refText?: string,
 *   programs?: { ffmpeg: string, ffprobe: string, dir: string | null },
 * }} voice
 * @returns {Promise<Voice>}
 */
export async function saveVoice(voice) {
  const id = voice.id && VOICE_ID.test(voice.id) ? voice.id : newVoiceId();
  const at = voiceFolder(id);
  const reference = join(at, REFERENCE_FILE);
  /* the sample is copied in: the engine may want it while the person still has the original elsewhere */
  if (Buffer.isBuffer(voice.reference)) {
    if (!voice.reference.length) throw new LocalError('sample-bad', '这个音色没有可用的参考音频。', '重新上传一次样本。');
    mkdirSync(at, { recursive: true });
    writeFileSync(reference, voice.reference);
  } else {
    if (!existsSync(voice.reference)) throw new LocalError('bad-request', '这个音色没有可用的参考音频。', '重新上传一次样本。');
    mkdirSync(at, { recursive: true });
    copyFileSync(voice.reference, reference);
  }
  /* its shape, as numbers: a page draws it without opening the audio */
  /** @type {number[]} */
  let peaks = [];
  try { peaks = waveform(readFileSync(reference)); } catch { /* no shape: the voice is still there */ }
  writeFileSync(join(at, PEAKS_FILE), `${JSON.stringify({ peaks, seconds: voice.duration ?? null })}\n`, 'utf8');
  /* the picture: what it is, is written down last, so it can say whether there is one */
  let waveformFile = null;
  if (voice.waveform !== false) {
    const made = await makeWaveform(reference, join(at, WAVEFORM_FILE), { programs: voice.programs });
    if (made) waveformFile = WAVEFORM_FILE;
  }
  const meta = {
    id,
    name: voice.name || id,
    createdAt: voice.createdAt ?? new Date().toISOString(),
    duration: voice.duration ?? null,
    sampleRate: voice.sampleRate ?? null,
    channels: voice.channels ?? null,
    source: voice.source ?? 'local-clone',
    engine: voice.engine ?? null,
    model: voice.model ?? null,
    params: voice.params ?? {},
    /* 参考样本里说的那句话：给要它的引擎（Breeze）留着，没有就是没有 */
    ...(typeof voice.refText === 'string' && voice.refText.trim() ? { refText: voice.refText.trim().slice(0, 600) } : {}),
    reference: REFERENCE_FILE,
    ...(waveformFile ? { waveform: waveformFile } : {}),
  };
  writeFileSync(join(at, META_FILE), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  const saved = readVoice(id);
  return saved ?? {
    ...meta,
    refText: typeof voice.refText === 'string' ? voice.refText.trim().slice(0, 600) : '',
    durationSec: meta.duration,
    waveform: null,
    peaks,
    folder: at,
  };
}

/**
 * Delete a voice: its own folder, and nothing else.
 * @param {string} id
 * @returns {boolean} whether there was one to delete
 */
export function deleteVoice(id) {
  const at = voiceFolder(id);
  if (!existsSync(at)) return false;
  const root = resolve(voicesRoot());
  if (!at.startsWith(root + sep)) return false;
  rmSync(at, { recursive: true, force: true });
  return true;
}

/** The name this used to have: a voice thrown away, with its files. @param {string} id */
export const removeVoice = deleteVoice;

/**
 * Where the sample of a voice is on this computer; null when there is no such voice.
 * @param {string} id
 * @returns {string | null}
 */
export function voiceSamplePath(id) {
  let at;
  try { at = voiceFolder(id); } catch { return null; }
  const reference = join(at, REFERENCE_FILE);
  return existsSync(reference) ? reference : null;
}

/**
 * The sample of a voice, as it was kept.
 * @param {string} id
 * @returns {Buffer | null}
 */
export function voiceSample(id) {
  const at = voiceSamplePath(id);
  if (!at) return null;
  try { return readFileSync(at); } catch { return null; }
}

/**
 * Draw the shape of a sample as a small picture (ffmpeg does it; no picture is not a failure).
 * @param {string} reference
 * @param {string} out
 * @param {{ programs?: { ffmpeg: string, ffprobe: string, dir: string | null }, width?: number, height?: number }} [options]
 * @returns {Promise<boolean>}
 */
export async function makeWaveform(reference, out, { programs, width = 800, height = 160 } = {}) {
  const bin = programs ?? ffmpegPrograms();
  try {
    await run(bin.ffmpeg, [
      '-hide_banner', '-nostdin', '-y',
      '-i', reference,
      '-filter_complex', `showwavespic=s=${width}x${height}:colors=0x8ab4f8`,
      '-frames:v', '1', '-f', 'image2', out,
    ], { maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    return existsSync(out) && statSync(out).size > 0;
  } catch {
    return false;
  }
}
