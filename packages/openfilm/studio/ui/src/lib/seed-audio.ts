/**
 * The Doubao Seed Audio panel's form and its `openfilm get seed-audio` arguments. Kept here, apart from the panel's
 * drawing, so the three modes' arguments can be checked without a browser: a form of one mode is never sent as another.
 */

export type SeedAudioMode = 'text' | 'dub' | 'translate';

export const SEED_AUDIO_MODES: readonly SeedAudioMode[] = ['text', 'dub', 'translate'];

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

/** Which reference audio a `@音频N` in a script names (one-based, as shown in the panel). */
export const refAudioLabel = (index: number) => `@音频${index + 1}`;

/** A public address wins over a project file: the backend uses it as-is and skips the project video's upload. */
function putVideo(args: Record<string, unknown>, form: SeedAudioForm): void {
  const url = form.videoUrl.trim();
  if (url) args['video-url'] = url;
  else if (form.video) args.video = form.video;
}

/**
 * The arguments sent to `openfilm get seed-audio`. Video dubbing refuses the three rate dials: they are left out here,
 * even when a form filled for another mode still holds them.
 */
export function seedAudioArgs(mode: SeedAudioMode, form: SeedAudioForm, out: string): Record<string, unknown> {
  const args: Record<string, unknown> = { out, mode, format: form.format || 'wav' };
  /* `--watermark` is a switch: leaving it out means no watermark; sending false is refused by get.mjs */
  if (form.watermark === true) args.watermark = true;
  const sample = Number(form.sampleRate);
  if (form.sampleRate.trim() && Number.isFinite(sample) && sample > 0) args['sample-rate'] = sample;
  if (mode === 'translate') {
    putVideo(args, form);
    if (form.targetLanguage) args['target-language'] = form.targetLanguage;
    /* the service's default answers with two subtitle tracks too; asking for the video alone keeps the checkbox honest */
    args.include = form.subtitles ? ['video_url', 'subtitles.srt', 'subtitles_source.srt'] : ['video_url'];
    return args;
  }
  if (form.text) args.text = form.text;
  if (mode === 'dub') {
    putVideo(args, form);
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
