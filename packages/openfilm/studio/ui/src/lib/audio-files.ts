/**
 * An audio file the person brings in: what it is (name, size, length, sample rate, channels, the wave drawn small)
 * and whether it may be used. The numbers are the file's own: the browser's decoder reads it, so what is shown is
 * what it really is, not a guess from the name.
 *
 * The checks are here, apart from the words: a file that is too big or too long is refused before it is sent, and the
 * reason is a kind (not a sentence) so that it can be said in the person's language — with the numbers it was held to,
 * because "too long" alone does not tell anyone what to do.
 */

/** The kinds of audio the tools here take. */
export type AudioFormat = 'wav' | 'mp3' | 'm4a' | 'flac' | 'ogg';

export const AUDIO_FORMATS: readonly AudioFormat[] = ['wav', 'mp3', 'm4a', 'flac', 'ogg'];

/** What the person does with a file: a reference to follow, a voice to copy, or audio to work on. */
export type AudioPurpose = 'reference' | 'clone' | 'source';

/** The limits a file of one purpose is held to. */
export interface AudioLimits {
  minSeconds: number;
  maxSeconds: number;
  maxBytes: number;
  /** the kinds the picker offers */
  formats: readonly AudioFormat[];
}

/**
 * What each purpose takes, told by the server's own numbers rather than by a guess here — a file this lets through and
 * the server then refuses is a first experience of a 400, which §4.2 rules out.
 *
 * All three share the sample rules (src/audio-sample.mjs `SAMPLE_RULES`), because the server runs every one of them
 * through `prepareSample`: a clone's sample, and the `referenceAudio` of 复刻 / 续写 / 转风格. Those rules are 5 to 60
 * seconds, at most 64 MB, at least 16 kHz, mono or stereo.
 *
 * Only the size differs: a clone's sample travels inside a 32 MB JSON body and base64 makes it a third larger again, so
 * about 24 MB of audio is the most that can be posted; a reference travels as a path and is read on this computer.
 */
export const AUDIO_LIMITS: Record<AudioPurpose, AudioLimits> = {
  reference: { minSeconds: 5, maxSeconds: 60, maxBytes: 64 * 1024 * 1024, formats: AUDIO_FORMATS },
  source: { minSeconds: 5, maxSeconds: 60, maxBytes: 64 * 1024 * 1024, formats: AUDIO_FORMATS },
  clone: { minSeconds: 5, maxSeconds: 60, maxBytes: 24 * 1024 * 1024, formats: AUDIO_FORMATS },
};

export interface AudioFileFacts {
  name: string;
  size: number;
  format: AudioFormat;
  /** seconds; null when the browser cannot read the file (a codec it does not know) */
  duration: number | null;
  /** samples per second; null when it could not be read */
  sampleRate: number | null;
  /** 1 (mono) or 2 (stereo); null when it could not be read */
  channels: number | null;
  /** the wave drawn small: one number per bar, 0..1 */
  peaks: number[];
  /** the browser could read it (a codec it does not know leaves the numbers empty) */
  readable: boolean;
  /** the file of the project it was dragged out of: it is already there, and not read here */
  path?: string;
  /** the file itself, when it came from this computer: what is posted is its bytes (a clone's sample) */
  file?: File;
}

/** The format a name says, or null when it is not one of ours. */
export function audioFormatOf(name: string): AudioFormat | null {
  const end = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return (AUDIO_FORMATS as readonly string[]).includes(end) ? end as AudioFormat : null;
}

/**
 * Why a file may not be used, as a kind: the words are the interface's, in the person's language. `cloneShort`,
 * `cloneLong` and `cloneSize` say the same as `duration` and `size` but about a voice to copy, which is asked for in
 * its own terms ("a sample of 1.2 s is too short" rather than "not between 5 and 60 s").
 */
export type AudioProblem = 'format' | 'size' | 'duration' | 'empty' | 'cloneShort' | 'cloneLong' | 'cloneSize';

/** The limits a file was held to, and what is wrong with one that is not within them. */
export interface AudioCheck {
  ok: boolean;
  problem?: AudioProblem;
  /** the limit that was passed (bytes for a size, seconds for a length) */
  limit?: number;
  /** the file's own number that passed it (bytes, or seconds) */
  actual?: number;
}

/** The limits a purpose is held to (a purpose we do not know of is taken as a reference). */
export const limitsOf = (purpose: AudioPurpose): AudioLimits => AUDIO_LIMITS[purpose] ?? AUDIO_LIMITS.reference;

/**
 * Whether a file may be used: of a kind we take, not too big, and not empty nor endless. A file whose length could
 * not be read is let through (the browser does not know the codec; the server says so if it is a problem).
 */
export function checkAudio(file: { name: string; size: number; duration: number | null }, purpose: AudioPurpose = 'reference'): AudioCheck {
  const limits = limitsOf(purpose);
  if (!audioFormatOf(file.name)) return { ok: false, problem: 'format' };
  if (file.size <= 0) return { ok: false, problem: 'empty' };
  const clone = purpose === 'clone';
  if (file.size > limits.maxBytes) {
    return { ok: false, problem: clone ? 'cloneSize' : 'size', limit: limits.maxBytes, actual: file.size };
  }
  if (file.duration !== null) {
    if (file.duration < limits.minSeconds) {
      return { ok: false, problem: clone ? 'cloneShort' : 'duration', limit: limits.minSeconds, actual: file.duration };
    }
    if (file.duration > limits.maxSeconds) {
      return { ok: false, problem: clone ? 'cloneLong' : 'duration', limit: limits.maxSeconds, actual: file.duration };
    }
  }
  return { ok: true };
}

/** The wave of one channel, in `buckets` bars: the loudest of each stretch of samples, 0..1. */
export function peaksOf(samples: Float32Array, buckets = 48): number[] {
  if (!samples.length) return [];
  const step = Math.max(1, Math.floor(samples.length / buckets));
  const out: number[] = [];
  for (let i = 0; i < buckets; i += 1) {
    let loudest = 0;
    const from = i * step;
    const to = Math.min(samples.length, from + step);
    for (let j = from; j < to; j += 1) {
      const value = Math.abs(samples[j] ?? 0);
      if (value > loudest) loudest = value;
    }
    out.push(Math.min(1, loudest));
  }
  return out;
}

/** The length of a file in seconds, as it is read: two decimals is enough to say. */
export function secondsText(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

/**
 * What a file of this computer is: its own numbers, read by the browser's decoder. A file the browser cannot decode
 * (a codec it does not know) is still described — its name, size and kind — and marked as not read.
 */
export async function readAudioFile(file: File): Promise<AudioFileFacts> {
  const format = audioFormatOf(file.name);
  const base: AudioFileFacts = {
    name: file.name,
    size: file.size,
    format: format ?? 'wav',
    duration: null,
    sampleRate: null,
    channels: null,
    peaks: [],
    readable: false,
    file,
  };
  if (!format) return base;
  try {
    const bytes = await file.arrayBuffer();
    const Ctor = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
    if (!Ctor) return base;
    const context = new Ctor();
    try {
      const decoded = await context.decodeAudioData(bytes);
      const channel = decoded.getChannelData(0);
      return {
        ...base,
        duration: decoded.duration,
        sampleRate: decoded.sampleRate,
        channels: decoded.numberOfChannels,
        peaks: peaksOf(channel),
        readable: true,
      };
    } finally {
      void context.close();
    }
  } catch {
    /* a codec the browser does not know: the file is described, but not read */
    return base;
  }
}
