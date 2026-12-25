/**
 * The Doubao Seed Audio panel's form and its `openfilm get seed-audio` arguments. Kept here, apart from the panel's
 * drawing, so the three modes' arguments can be checked without a browser: a form of one mode is never sent as another.
 */

import type { AudioOrigin } from './audio-node/audio-node-meta.ts';

export type SeedAudioMode = 'text' | 'dub' | 'translate';

export const SEED_AUDIO_MODES: readonly SeedAudioMode[] = ['text', 'dub', 'translate'];

/** A video clip already on the timeline, offered as a Seed Audio source and as the automatic backfill anchor. */
export interface SeedAudioTimelineSource {
  path: string;
  name: string;
  durationMs: number;
  clipId: string;
  startMs: number;
  endMs: number;
  /** Source in/out points and scalar playback rate, so the service receives the timeline cut rather than the whole file. */
  sourceInMs?: number;
  sourceOutMs?: number;
  speed?: number;
  track?: number;
}

/** Where a generated file should be inserted. No placement means the editor's playhead. */
export interface SeedAudioPlacement {
  atMs?: number;
  track?: number;
  sourceClipId?: string;
}

export function seedAudioPlacement(source: SeedAudioTimelineSource | null | undefined): SeedAudioPlacement {
  return source ? { atMs: source.startMs, track: source.track, sourceClipId: source.clipId } : {};
}

/** One completed output does not disable the other audio files returned by the same run. */
export function seedAudioBackfillPaths(paths: readonly string[], path: string): string[] {
  return paths.includes(path) ? [...paths] : [...paths, path];
}

/** The output format codes Ark accepts, in the order shown in the panel. */
export const SEED_AUDIO_FORMATS = ['wav', 'mp3', 'pcm', 'ogg_opus'] as const;

/** The 30 target languages Seed Audio 1.5 dubs into, exactly as named in the service docs (2026-12-02).
 * The code goes to the service (`--target-language`). Spanish and Portuguese are regional there — there is no
 * bare `es`/`pt` — and `he`/`uk` are not supported, so none of those may be offered in the panel. */
export const SEED_AUDIO_LANGUAGES: readonly { code: string; label: string }[] = [
  { code: 'zh', label: 'Chinese' }, { code: 'en', label: 'English' }, { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' }, { code: 'de', label: 'German' }, { code: 'fr', label: 'French' },
  { code: 'pt-BR', label: 'Portuguese (Brazil)' }, { code: 'th', label: 'Thai' }, { code: 'id', label: 'Indonesian' },
  { code: 'vi', label: 'Vietnamese' }, { code: 'ms', label: 'Malay' }, { code: 'fil', label: 'Filipino' },
  { code: 'it', label: 'Italian' }, { code: 'ru', label: 'Russian' }, { code: 'nl', label: 'Dutch' },
  { code: 'pl', label: 'Polish' }, { code: 'tr', label: 'Turkish' }, { code: 'sv', label: 'Swedish' },
  { code: 'es-ES', label: 'Spanish (Spain)' }, { code: 'es-MX', label: 'Spanish (Mexico)' }, { code: 'ar', label: 'Arabic' },
  { code: 'pt-PT', label: 'Portuguese (Portugal)' }, { code: 'fi', label: 'Finnish' }, { code: 'da', label: 'Danish' },
  { code: 'no', label: 'Norwegian' }, { code: 'cs', label: 'Czech' }, { code: 'hu', label: 'Hungarian' },
  { code: 'el', label: 'Greek' }, { code: 'ro', label: 'Romanian' }, { code: 'hi', label: 'Hindi' },
];

/** One form, kept for each mode: switching tabs never throws the words or dials of another mode away. */
export interface SeedAudioForm {
  text: string;
  /** A project video path; used only when no public address was supplied. */
  video: string;
  /** Optional public HTTP(S) address for a dub/translate video; skips the project file's upload. */
  videoUrl: string;
  /** Project paths in the order they are named `@音频1`, `@音频2`, … in a dub's script. */
  refAudio: string[];
  targetLanguage: string;
  /** The bilingual subtitles checkbox (translate only). */
  subtitles: boolean;
  format: string;
  sampleRate: string;
  speechRate: string;
  loudnessRate: string;
  pitchRate: string;
  watermark: boolean;
}

export function emptySeedAudioForm(): SeedAudioForm {
  return {
    text: '', video: '', videoUrl: '', refAudio: [], targetLanguage: 'zh', subtitles: true,
    format: 'wav', sampleRate: '', speechRate: '', loudnessRate: '', pitchRate: '', watermark: false,
  };
}

/** An outside request to open the panel on a tab with its words (and optionally a source video) filled in; `n` dedupes. */
export interface SeedAudioInitial {
  mode: SeedAudioMode;
  text?: string;
  video?: string;
  videoUrl?: string;
  refAudio?: string[];
  targetLanguage?: string;
  n: number;
}

/** Which reference audio a `@音频N` in a script names (one-based, as shown in the panel). */
export const refAudioLabel = (index: number) => `@音频${index + 1}`;

/** How an outside `initial` request updates one mode's form and its timeline-video anchor. Pure so it is unit-testable. */
export function applySeedAudioInitial(
  form: SeedAudioForm,
  initial: SeedAudioInitial,
): { form: SeedAudioForm; anchor: 'match-video' | 'clear' | 'keep' } {
  const clearVideoForUrl = Boolean(initial.videoUrl?.trim());
  const next: SeedAudioForm = {
    ...form,
    ...(initial.text != null ? { text: initial.text } : {}),
    ...(initial.video ? { video: initial.video, videoUrl: '' } : {}),
    ...(initial.videoUrl != null ? { videoUrl: initial.videoUrl, ...(clearVideoForUrl ? { video: '' } : {}) } : {}),
    ...(initial.refAudio ? { refAudio: [...initial.refAudio] } : {}),
    ...(initial.targetLanguage ? { targetLanguage: initial.targetLanguage } : {}),
  };
  const anchor = initial.video && !clearVideoForUrl ? 'match-video' : clearVideoForUrl ? 'clear' : 'keep';
  return { form: next, anchor };
}

/** The source that is both shown and sent for this mode; a URL or a changed project file cancels the old anchor. */
export function seedAudioRunSource(mode: SeedAudioMode, form: SeedAudioForm, source: SeedAudioTimelineSource | null | undefined): SeedAudioTimelineSource | null {
  return mode !== 'text' && source && !form.videoUrl.trim() && form.video === source.path ? source : null;
}

/** A public address wins over a project file: the backend uses it as-is and skips the project video's upload. */
function putVideo(args: Record<string, unknown>, form: SeedAudioForm, source: SeedAudioTimelineSource | null): void {
  const url = form.videoUrl.trim();
  if (url) args['video-url'] = url;
  else if (form.video) {
    args.video = form.video;
    if (source) {
      if (source.sourceInMs != null) args['video-start'] = source.sourceInMs / 1000;
      if (source.sourceOutMs != null) args['video-end'] = source.sourceOutMs / 1000;
      if (source.speed != null && source.speed > 0) args['video-speed'] = source.speed;
    }
  }
}

/** Generation is ready only when the current mode has the source it actually requires. */
export function seedAudioReady(mode: SeedAudioMode, form: SeedAudioForm, root: string, connected: boolean): boolean {
  if (!root || !connected) return false;
  if (mode === 'text') return Boolean(form.text.trim());
  if (!form.video && !form.videoUrl.trim()) return false;
  return mode === 'translate' ? Boolean(form.targetLanguage) : Boolean(form.text.trim());
}

/**
 * Insert once per output path. The in-flight set closes the double-click window; the inserted set keeps a completed
 * path blocked until the caller's React state has rendered its disabled button.
 */
export async function insertSeedAudioOnce(
  inFlight: Set<string>, inserted: Set<string>, path: string,
  onAdd: ((path: string, durationMs?: number, placement?: SeedAudioPlacement, origin?: AudioOrigin) => void | Promise<boolean>) | undefined,
  durationMs: number | undefined, placement: SeedAudioPlacement,
  origin?: AudioOrigin,
): Promise<boolean> {
  if (!onAdd || inFlight.has(path) || inserted.has(path)) return false;
  inFlight.add(path);
  try {
    const ok = await onAdd(path, durationMs, placement, origin);
    if (ok !== true) return false;
    inserted.add(path);
    return true;
  } catch { return false; }
  finally { inFlight.delete(path); }
}

/**
 * The arguments sent to `openfilm get seed-audio`. Video dubbing refuses the three rate dials: they are left out here,
 * even when a form filled for another mode still holds them.
 */
export function seedAudioArgs(mode: SeedAudioMode, form: SeedAudioForm, out: string, source?: SeedAudioTimelineSource | null): Record<string, unknown> {
  const runSource = seedAudioRunSource(mode, form, source);
  const args: Record<string, unknown> = { out, mode, format: form.format || 'wav' };
  /* `--watermark` is a switch: leaving it out means no watermark; sending false is refused by get.mjs */
  if (form.watermark === true) args.watermark = true;
  const sample = Number(form.sampleRate);
  if (form.sampleRate.trim() && Number.isFinite(sample) && sample > 0) args['sample-rate'] = sample;
  if (mode === 'translate') {
    putVideo(args, form, runSource);
    if (form.targetLanguage) args['target-language'] = form.targetLanguage;
    /* the service's default answers with two subtitle tracks too; asking for the video alone keeps the checkbox honest */
    args.include = form.subtitles ? ['video_url', 'subtitles.srt', 'subtitles_source.srt'] : ['video_url'];
    return args;
  }
  if (form.text) args.text = form.text;
  if (mode === 'dub') {
    putVideo(args, form, runSource);
    if (form.refAudio.length) args['ref-audio'] = [...form.refAudio];
  }
  for (const [key, value] of [['speech-rate', form.speechRate], ['loudness-rate', form.loudnessRate], ['pitch-rate', form.pitchRate]] as const) {
    const number = Number(value);
    if (value.trim() && Number.isFinite(number)) args[key] = number;
  }
  return args;
}

/** The receipt paths of a run, in the order they were made. */
export function receiptPaths(value: unknown): { path: string; dur?: number }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one) => {
    const path = one && typeof one === 'object' && typeof (one as { src?: unknown }).src === 'string' ? (one as { src: string }).src : '';
    if (!path) return [];
    const dur = one && typeof one === 'object' && typeof (one as { dur?: unknown }).dur === 'number' ? { dur: (one as { dur: number }).dur } : {};
    return [{ path, ...dur }];
  });
}
