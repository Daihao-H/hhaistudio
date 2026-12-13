/**
 * The panel's four modes, run on the app's own generation channel.
 *
 * The spec's four `/v1/audio/*` paths (lib/audio-node/seed-audio-api.ts) have no server behind them in this
 * repository — they stay as a contract with a pluggable transport. What the app really runs is `openfilm get
 * <verb>` (studio/server/get.mjs, reached from the renderer as `POST /api/get`), with whichever provider the
 * person connected. Each mode goes to the verb that makes what it asks for:
 *
 *   generate → sfx         a sound effect:      --prompt --sec
 *   tts      → tts         a voice-over:        --text --voice
 *   dub      → seed-audio  mode text, a script carrying [start:end]"line" timings
 *   music    → music       --prompt --sec --style --instrumental
 *
 * A verb takes the dials it has an argument for and no others, so `AUDIO_GEN_UNHONOURED` names what each mode
 * asks for and its verb cannot take. The panel shows that list beside the form: a dial dropped in silence reads
 * as though it had worked.
 *
 * **Every value goes as text.** `openfilm get` reads its options the way a command line gives them
 * (studio/server/get.mjs `checkArgs`: a value that is not a string is refused with `--<name> needs a value`), so a
 * number is written as its digits — the real run refused `sec: 3` before this.
 *
 * Kept free of `api` so the argument shapes can be checked without a server or a browser; the host makes the call.
 */
import type { AudioGenMode } from './audio-node-meta.ts';
import { MUSIC_DURATION_MAX, MUSIC_DURATION_MIN } from './music-duration.ts';
import type { DubRequest, GenerateRequest, MusicRequest, TtsRequest } from './seed-audio-api.ts';

/** The verbs the four modes run on; each is one `openfilm get` verb. */
export type AudioGenVerb = 'sfx' | 'tts' | 'seed-audio' | 'music';

export const AUDIO_GEN_VERB: Readonly<Record<AudioGenMode, AudioGenVerb>> = {
  generate: 'sfx',
  tts: 'tts',
  dub: 'seed-audio',
  music: 'music',
};

/**
 * The dials of a mode its verb has no argument for. `generate`'s reference sound is not here: `sfx --source`
 * takes it (as a clone). Everything else is either passed another way (music's BPM and key go into the prompt)
 * or left out, and the panel says which.
 */
export const AUDIO_GEN_UNHONOURED: Readonly<Record<AudioGenMode, readonly string[]>> = {
  generate: ['negativePrompt', 'loop', 'sampleRate'],
  tts: ['speed', 'pitch', 'pauseStrength', 'sampleRate'],
  dub: ['voiceId'],
  music: ['withDrums', 'structure', 'sampleRate'],
};

/** What a verb will take from a mode, in the words the panel shows (i18n keys under `audioGen.verb.*`). */
export const AUDIO_GEN_LIMIT: Readonly<Record<AudioGenMode, string>> = {
  generate: 'sfxSec',
  tts: 'ttsDials',
  dub: 'dubVoice',
  music: 'musicDials',
};

/** The longest sound `sfx` will ask for; the panel's own dial stops at the same 22 s (SPEC §7.1). */
export const SFX_MAX_SEC = 22;
/** The shortest and longest `music` may ask for; the single source is music-duration.ts (server `sec` uses it too). */
export const MUSIC_MIN_SEC = MUSIC_DURATION_MIN;
export const MUSIC_MAX_SEC = MUSIC_DURATION_MAX;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** One mode's request as the verb that runs it takes it. `out` is the name the file lands under. */
export interface AudioGenCall {
  verb: AudioGenVerb;
  args: Record<string, unknown>;
}

/**
 * The call for a mode. Throws nothing: a request that reached here was already checked by
 * `seedAudioProblem` (lib/audio-node/seed-audio-request.ts), so a malformed one is the caller's bug, not a
 * person's, and is passed through to the verb rather than guessed at.
 */
export function audioGenCall(mode: AudioGenMode, request: unknown, out: string): AudioGenCall {
  if (mode === 'generate') {
    const r = request as GenerateRequest;
    const args: Record<string, unknown> = { out, prompt: r.prompt, sec: String(clamp(r.duration, 0.5, SFX_MAX_SEC)) };
    /* a reference sound is a recording to make the effect after: sfx's clone mode takes it */
    if (r.referenceAudio) { args.source = r.referenceAudio; args.mode = 'clone'; }
    return { verb: 'sfx', args };
  }

  if (mode === 'tts') {
    const r = request as TtsRequest;
    /* one line per paragraph, the way the read-aloud box wrote them */
    return { verb: 'tts', args: { out, text: r.text.join('\n'), voice: r.voiceId } };
  }

  if (mode === 'dub') {
    const r = request as DubRequest;
    /* the timings go into the script itself: Seed Audio's text mode reads `[2.7s:5.7s]"line"` (get.mjs) */
    const script = r.segments
      .map((one) => `[${one.start.toFixed(2)}s:${one.end.toFixed(2)}s]"${one.text.replace(/"/g, "'")}"`)
      .join('\n');
    const args: Record<string, unknown> = { out, mode: 'text', text: script, format: 'wav' };
    if (finite(r.sampleRate)) args['sample-rate'] = String(r.sampleRate);
    return { verb: 'seed-audio', args };
  }

  const r = request as MusicRequest;
  /* no BPM or key argument: they are said in the words the music is asked for */
  const words = [
    r.genre,
    r.mood,
    finite(r.bpm) ? `${r.bpm} BPM` : '',
    r.key,
    r.withDrums === false ? 'no drums' : '',
    r.structure?.length ? r.structure.join(' / ') : '',
  ].filter((one) => typeof one === 'string' && one.trim()).join(', ');
  const args: Record<string, unknown> = { out, prompt: words, sec: String(clamp(r.duration, MUSIC_MIN_SEC, MUSIC_MAX_SEC)) };
  if (r.genre.trim()) args.style = r.genre.trim();
  if (r.withVocals === false) args.instrumental = true;
  /* Seed Audio's own music verb takes a seed too; without it two calls with the same prompt get the same song.
     Written as text, like every other value here (checkArgs refuses a number). */
  if (finite(r.seed)) args.seed = String(r.seed);
  return { verb: 'music', args };
}

/** A sound a run made, as the providers' receipts say it: the path in the project and, when measured, its seconds. */
export interface AudioGenMade {
  path: string;
  dur?: number;
}

/**
 * The sound a receipt is about. Every provider says it differently — `src` for tts, sfx and music, `audios` for
 * Seed Audio, `takes` for a service that makes several — so all of them are read, most direct first.
 */
export function audioGenMade(receipt: unknown): AudioGenMade | null {
  const one = (value: unknown): AudioGenMade | null => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const src = (value as { src?: unknown }).src;
    if (typeof src !== 'string' || !src) return null;
    const dur = (value as { dur?: unknown }).dur;
    return { path: src, ...(finite(dur) ? { dur } : {}) };
  };
  const first = (value: unknown): AudioGenMade | null => (Array.isArray(value) ? one(value[0]) : null);
  if (!receipt || typeof receipt !== 'object') return null;
  const r = receipt as Record<string, unknown>;
  return one(r) ?? first(r.audios) ?? first(r.takes) ?? first(r.clips);
}
