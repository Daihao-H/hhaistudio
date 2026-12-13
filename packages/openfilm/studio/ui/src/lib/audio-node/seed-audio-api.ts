/**
 * The SeedAudio 1.5 service as this app calls it: four modes, four paths, one answer shape, one way of failing.
 *
 *   POST /v1/audio/generate   prompt, negative_prompt, duration, loop, reference_audio, sample_rate
 *   POST /v1/audio/tts        text[], voice_id, speed, pitch, pause_strength
 *   POST /v1/audio/dub        segments[{text,start,end}], voice_id, align
 *   POST /v1/audio/music      genre, mood, bpm, key, duration, with_drums, with_vocals, structure
 *
 * Everything that is a policy rather than a path lives here, so every mode gets it the same way: the key goes on
 * every request; a generation may take 180 s and a read-aloud 60 s before it is given up; a network failure or a
 * 5xx is tried again at most twice, backing off each time; a refusal by content review is never tried again and
 * asks for different words.
 *
 * HOW THE SOUND ACTUALLY GETS MADE is not decided here. A `SeedAudioTransport` does that, and the one this module
 * uses can be replaced (`setSeedAudioTransport`) — which is how the tests drive it with a deterministic stand-in,
 * and how a build without the service shows the interface instead of pretending.
 */

import type { AudioGenMode } from './audio-node-meta.ts';
import { MUSIC_DURATION_MAX, MUSIC_DURATION_MIN } from './music-duration.ts';

/** What a mode made (SPEC §11). */
export interface SeedAudioResult {
  taskId: string;
  /** The service's own temporary address for the sound. */
  audioUrl?: string;
  /** Where Electron wrote it in the project cache. */
  localPath?: string;
  /** Seconds. */
  duration: number;
  sampleRate: 44100 | 48000;
  channels: 1 | 2;
  /** For example `seedaudio-1.5`. */
  model: string;
  meta?: { seed?: number; bpm?: number; loudnessLufs?: number };
}

export interface GenerateRequest {
  prompt: string;
  negativePrompt?: string;
  /** Seconds, 0.5–22. */
  duration: number;
  loop?: boolean;
  referenceAudio?: string;
  sampleRate?: 44100 | 48000;
}

export interface TtsRequest {
  /** One entry per paragraph; an empty line in the box is where one paragraph ends. */
  text: string[];
  voiceId: string;
  /** 0.5–2.0. */
  speed?: number;
  pitch?: number;
  pauseStrength?: number;
  sampleRate?: 44100 | 48000;
}

export interface DubSegment {
  text: string;
  /** Seconds, on the video's own time. */
  start: number;
  end: number;
}

export interface DubRequest {
  segments: DubSegment[];
  voiceId: string;
  align?: boolean;
  sampleRate?: 44100 | 48000;
}

export interface MusicRequest {
  genre: string;
  mood?: string;
  /** 40–200. */
  bpm?: number;
  key?: string;
  /** Seconds, bounded by the shared music range (MUSIC_DURATION_MIN..MAX). */
  duration: number;
  /** Sampling seed; carried through by the app's music verb (a missing one makes every take the same). */
  seed?: number;
  withDrums?: boolean;
  withVocals?: boolean;
  /** intro / verse / chorus counts, as the service names them. */
  structure?: string[];
  sampleRate?: 44100 | 48000;
}

/** Why a call failed, as the interface groups it (SPEC §10). */
export type SeedAudioErrorKind = 'auth' | 'quota' | 'timeout' | 'moderation' | 'service' | 'network' | 'unknown';

export class SeedAudioError extends Error {
  readonly kind: SeedAudioErrorKind;
  readonly status?: number;
  /** Whether the same request may be sent again: content review wants different words, an expired key wants a new key. */
  readonly retryable: boolean;

  constructor(kind: SeedAudioErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'SeedAudioError';
    this.kind = kind;
    this.status = status;
    this.retryable = kind !== 'moderation' && kind !== 'auth';
  }
}

/** What a mode sends: the path, the JSON body, and how long it may take. */
export interface SeedAudioCall {
  mode: AudioGenMode;
  path: string;
  body: Record<string, unknown>;
  timeoutMs: number;
}

export interface SeedAudioConfig {
  /** The service's base address, without a trailing slash. */
  endpoint: string;
  apiKey: string;
  model: string;
}

/** How a call is actually sent. The real one fetches; a test's one answers from a script. */
export interface SeedAudioTransport {
  send(call: SeedAudioCall, config: SeedAudioConfig, signal: AbortSignal): Promise<SeedAudioResult>;
  /** Whether the service answers at all, for the status dot. */
  probe?(config: SeedAudioConfig, signal: AbortSignal): Promise<boolean>;
}

/** How long each kind of request may take (SPEC §11: 生成 180s / TTS 60s). */
export const GENERATE_TIMEOUT_MS = 180_000;
export const TTS_TIMEOUT_MS = 60_000;

/** A network failure or a 5xx is tried again this many times (two retries, three tries in all). */
export const MAX_RETRIES = 2;
export const RETRY_BASE_MS = 500;

export const SEED_AUDIO_PATHS: Record<AudioGenMode, string> = {
  generate: '/v1/audio/generate',
  tts: '/v1/audio/tts',
  dub: '/v1/audio/dub',
  music: '/v1/audio/music',
};

/** What each mode may be asked for, so the interface can refuse before a request is sent. */
export const DURATION_RANGE: Record<AudioGenMode, [number, number]> = {
  generate: [0.5, 22],
  tts: [0.5, 600],
  dub: [0.5, 3600],
  /* one range for music everywhere now (the old 5–180 was the odd one out) */
  music: [MUSIC_DURATION_MIN, MUSIC_DURATION_MAX],
};

export const BPM_RANGE: [number, number] = [40, 200];
export const TTS_SPEED_RANGE: [number, number] = [0.5, 2.0];
export const REFERENCE_AUDIO_MAX_SECONDS = 30;
export const REFERENCE_AUDIO_FORMATS = ['wav', 'mp3', 'flac'] as const;

const inRange = (n: number, [lo, hi]: [number, number]) => Number.isFinite(n) && n >= lo && n <= hi;

/** What a request cannot be sent because of, in words the interface can show. Null: it may be sent. */
export function seedAudioProblem(mode: AudioGenMode, request: unknown): string | null {
  const r = (request ?? {}) as Record<string, unknown>;
  if (mode === 'generate') {
    if (typeof r.prompt !== 'string' || !r.prompt.trim()) return '写一句要生成的声音。';
    if (!inRange(r.duration as number, DURATION_RANGE.generate)) return '时长要在 0.5 到 22 秒之间。';
    return null;
  }
  if (mode === 'tts') {
    const text = Array.isArray(r.text) ? r.text.filter((t) => typeof t === 'string' && t.trim()) : [];
    if (!text.length) return '写一句要朗读的话。';
    if (typeof r.voiceId !== 'string' || !r.voiceId) return '选一个音色。';
    if (r.speed !== undefined && !inRange(r.speed as number, TTS_SPEED_RANGE)) return '语速要在 0.5 到 2.0 之间。';
    return null;
  }
  if (mode === 'dub') {
    const segments = Array.isArray(r.segments) ? r.segments : [];
    if (!segments.length) return '没有可配音的片段。';
    const bad = segments.some((s) => {
      const one = (s ?? {}) as Record<string, unknown>;
      return typeof one.text !== 'string' || !one.text.trim()
        || typeof one.start !== 'number' || typeof one.end !== 'number'
        || !Number.isFinite(one.start) || !Number.isFinite(one.end) || one.end <= one.start;
    });
    if (bad) return '每一段都要有文字和一段起止时间。';
    return null;
  }
  if (typeof r.genre !== 'string' || !r.genre.trim()) return '选一个曲风。';
  if (!inRange(r.duration as number, DURATION_RANGE.music)) return `时长要在 ${MUSIC_DURATION_MIN} 到 ${MUSIC_DURATION_MAX} 秒之间。`;
  if (r.bpm !== undefined && !inRange(r.bpm as number, BPM_RANGE)) return 'BPM 要在 40 到 200 之间。';
  return null;
}

/**
 * A reference sound the interface offers, checked before anything is sent (SPEC §15.15: 超时长/格式时立即报错).
 * `null`: it may be used.
 */
export function referenceAudioProblem(file: { name: string; duration?: number } | null | undefined): string | null {
  if (!file) return null;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!(REFERENCE_AUDIO_FORMATS as readonly string[]).includes(ext)) return '参考音频只能是 wav、mp3 或 flac。';
  if (file.duration !== undefined && (!Number.isFinite(file.duration) || file.duration <= 0)) return '参考音频读不出时长。';
  if (file.duration !== undefined && file.duration > REFERENCE_AUDIO_MAX_SECONDS) {
    return `参考音频不能超过 ${REFERENCE_AUDIO_MAX_SECONDS} 秒。`;
  }
  return null;
}

/** The request as the service is sent it: its own field names, and nothing undefined. */
export function seedAudioCall(mode: AudioGenMode, request: unknown): SeedAudioCall {
  const problem = seedAudioProblem(mode, request);
  if (problem) throw new SeedAudioError('unknown', problem);
  const r = request as Record<string, unknown>;
  const sampleRate = r.sampleRate;
  const tail = sampleRate === 44100 || sampleRate === 48000 ? { sample_rate: sampleRate } : {};
  if (mode === 'generate') {
    const body: Record<string, unknown> = { prompt: r.prompt, duration: r.duration, ...tail };
    if (typeof r.negativePrompt === 'string' && r.negativePrompt) body.negative_prompt = r.negativePrompt;
    if (r.loop === true) body.loop = true;
    if (typeof r.referenceAudio === 'string' && r.referenceAudio) body.reference_audio = r.referenceAudio;
    return { mode, path: SEED_AUDIO_PATHS.generate, body, timeoutMs: GENERATE_TIMEOUT_MS };
  }
  if (mode === 'tts') {
    const body: Record<string, unknown> = {
      text: (r.text as string[]).filter((t) => t.trim()), voice_id: r.voiceId, ...tail,
    };
    for (const [key, name] of [['speed', 'speed'], ['pitch', 'pitch'], ['pauseStrength', 'pause_strength']] as const) {
      if (typeof r[key] === 'number' && Number.isFinite(r[key] as number)) body[name] = r[key];
    }
    return { mode, path: SEED_AUDIO_PATHS.tts, body, timeoutMs: TTS_TIMEOUT_MS };
  }
  if (mode === 'dub') {
    const segments = (r.segments as DubSegment[]).map((s) => ({ text: s.text, start: s.start, end: s.end }));
    return {
      mode, path: SEED_AUDIO_PATHS.dub, timeoutMs: GENERATE_TIMEOUT_MS,
      body: { segments, voice_id: r.voiceId, align: r.align !== false, ...tail },
    };
  }
  const body: Record<string, unknown> = { genre: r.genre, duration: r.duration, ...tail };
  if (typeof r.mood === 'string' && r.mood) body.mood = r.mood;
  if (typeof r.bpm === 'number' && Number.isFinite(r.bpm)) body.bpm = r.bpm;
  if (typeof r.key === 'string' && r.key) body.key = r.key;
  if (typeof r.withDrums === 'boolean') body.with_drums = r.withDrums;
  if (typeof r.withVocals === 'boolean') body.with_vocals = r.withVocals;
  if (Array.isArray(r.structure) && r.structure.length) body.structure = r.structure;
  return { mode, path: SEED_AUDIO_PATHS.music, body, timeoutMs: GENERATE_TIMEOUT_MS };
}

/** An HTTP status as the kind of failure the interface groups it under. */
export function errorKindOfStatus(status: number): SeedAudioErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402 || status === 429) return 'quota';
  if (status === 422 || status === 451) return 'moderation';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'service';
  return 'unknown';
}

/** Whether a failed call is worth sending again unchanged (SPEC §11: 仅网络与 5xx). */
export function isRetryable(error: unknown): boolean {
  if (error instanceof SeedAudioError) return error.kind === 'network' || error.kind === 'service';
  return false;
}

let transport: SeedAudioTransport | null = null;

/**
 * The way calls are sent from now on. Passing null puts back the built-in one, which fetches the endpoint — and
 * has nothing to show but a refusal when no endpoint or key is set up.
 */
export function setSeedAudioTransport(next: SeedAudioTransport | null): void {
  transport = next;
}

export function currentSeedAudioTransport(): SeedAudioTransport {
  return transport ?? httpTransport;
}

/** The backoff before the Nth retry (1-based): twice as long each time. */
export function retryDelayMs(attempt: number): number {
  return RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1);
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) { reject(new SeedAudioError('timeout', '已取消。')); return; }
  const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); reject(new SeedAudioError('timeout', '已取消。')); };
  signal.addEventListener('abort', onAbort, { once: true });
});

/**
 * One mode's request, sent with the shared rules: the key on every request, the mode's own timeout, and the
 * retries only a network failure or a 5xx earns.
 */
export async function seedAudioRequest(
  mode: AudioGenMode, request: unknown, config: SeedAudioConfig, signal: AbortSignal = new AbortController().signal,
): Promise<SeedAudioResult> {
  const call = seedAudioCall(mode, request);
  const send = currentSeedAudioTransport();
  let attempt = 0;
  for (;;) {
    /* a request cancelled before it was sent is never sent */
    if (signal.aborted) throw new SeedAudioError('timeout', '已取消。');
    try {
      return await withTimeout(() => send.send(call, config, signal), call.timeoutMs, signal);
    } catch (cause) {
      attempt += 1;
      if (signal.aborted || attempt > MAX_RETRIES || !isRetryable(cause)) throw cause;
      await wait(retryDelayMs(attempt), signal);
    }
  }
}

/**
 * The work with the mode's time allowance on it. The work is only started once the signal is known to be live, and
 * its late settling is always caught, so a call that is given up on leaves nothing unhandled behind.
 */
function withTimeout(start: () => Promise<SeedAudioResult>, ms: number, signal: AbortSignal): Promise<SeedAudioResult> {
  if (signal.aborted) return Promise.reject(new SeedAudioError('timeout', '已取消。'));
  return new Promise<SeedAudioResult>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      settle();
    };
    const onAbort = () => finish(() => reject(new SeedAudioError('timeout', '已取消。')));
    timer = setTimeout(
      () => finish(() => reject(new SeedAudioError('timeout', `超过 ${Math.round(ms / 1000)} 秒没有应答。`, 408))),
      ms,
    );
    signal.addEventListener('abort', onAbort, { once: true });
    start().then(
      (value) => finish(() => resolve(value)),
      (cause: unknown) => finish(() => reject(cause)),
    );
  });
}

/**
 * Whether the service answers with the key it has, for the panel's status dot.
 *
 * A transport that cannot be asked (`probe` absent) is not known to answer: this says `false` rather than reading
 * the configuration and calling that a connection. "It has an address and a key" is not "it is reachable", and a
 * dot that showed green on the strength of a filled-in form would be telling the person something nobody checked.
 */
export async function probeSeedAudio(config: SeedAudioConfig, signal: AbortSignal = new AbortController().signal): Promise<boolean> {
  const send = currentSeedAudioTransport();
  if (!send.probe) return false;
  try { return await send.probe(config, signal); } catch { return false; }
}

/** A service that has not been set up: it says so instead of looking as though it would work. */
export const unconfiguredTransport: SeedAudioTransport = {
  async send() {
    throw new SeedAudioError('auth', '还没有设置 SeedAudio 的接口地址和密钥。', 401);
  },
  async probe() { return false; },
};

/** The real one: a POST of the mode's JSON to its path, with the key in the Authorization header. */
export const httpTransport: SeedAudioTransport = {
  async send(call, config, signal) {
    if (!config.endpoint || !config.apiKey) {
      throw new SeedAudioError('auth', '还没有设置 SeedAudio 的接口地址和密钥。', 401);
    }
    let res: Response;
    try {
      res = await fetch(`${config.endpoint}${call.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({ model: config.model, ...call.body }),
        signal,
      });
    } catch (cause) {
      if (signal.aborted) throw new SeedAudioError('timeout', '已取消。');
      throw new SeedAudioError('network', cause instanceof Error ? cause.message : String(cause));
    }
    const text = await res.text();
    if (!res.ok) {
      const kind = errorKindOfStatus(res.status);
      throw new SeedAudioError(kind, text.slice(0, 400) || `服务返回 ${res.status}。`, res.status);
    }
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new SeedAudioError('service', '服务返回的不是 JSON。', res.status); }
    return resultOf(value, config.model);
  },
  async probe(config, signal) {
    if (!config.endpoint || !config.apiKey) return false;
    try {
      const res = await fetch(`${config.endpoint}/v1/models`, { headers: { authorization: `Bearer ${config.apiKey}` }, signal });
      return res.ok;
    } catch { return false; }
  },
};

/** The service's answer as the one shape the app uses; a missing number is refused rather than guessed. */
export function resultOf(value: unknown, model: string): SeedAudioResult {
  const v = (value ?? {}) as Record<string, unknown>;
  const duration = typeof v.duration === 'number' ? v.duration : NaN;
  if (!Number.isFinite(duration)) throw new SeedAudioError('service', '服务没有返回时长。');
  const out: SeedAudioResult = {
    taskId: typeof v.taskId === 'string' && v.taskId ? v.taskId : `seed-${Date.now()}`,
    duration,
    sampleRate: v.sampleRate === 48000 ? 48000 : 44100,
    channels: v.channels === 1 ? 1 : 2,
    model: typeof v.model === 'string' && v.model ? v.model : model,
  };
  if (typeof v.audioUrl === 'string' && v.audioUrl) out.audioUrl = v.audioUrl;
  if (typeof v.localPath === 'string' && v.localPath) out.localPath = v.localPath;
  if (v.meta && typeof v.meta === 'object') {
    const m = v.meta as Record<string, unknown>;
    const meta: SeedAudioResult['meta'] = {};
    if (typeof m.seed === 'number') meta.seed = m.seed;
    if (typeof m.bpm === 'number') meta.bpm = m.bpm;
    if (typeof m.loudnessLufs === 'number') meta.loudnessLufs = m.loudnessLufs;
    if (Object.keys(meta).length) out.meta = meta;
  }
  return out;
}
