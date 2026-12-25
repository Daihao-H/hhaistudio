/** film.html, as read by film-doc.mjs: the types of a project's edit (the value its file says). */
import type { ClipTimeRemap } from './time-remap.mjs';

/** What a clip is, from its file: a web page (.html), a video, a still picture or a sound. */
export type FilmClipKind = 'page' | 'video' | 'still' | 'sound';
/** `[start]` or `[start, end]`, in the source's own seconds. */
export type FilmTimeSpan = [number] | [number, number];

/**
 * Where a picture sits, in CSS px from the stage's top-left (its style's left, top, width, height and rotate). `w` /
 * `h` default to the picture's own size; with one of them, the other follows its proportions. `r` turns it clockwise,
 * degrees. A video or still is its box (the picture inside as its CSS says); a page is fitted inside it, centered.
 */
export type FilmBox = {
  x: number;
  y: number;
  w?: number;
  h?: number;
  r?: number;
}

/**
 * A person's change made in Studio: with `at`, a tweak of one element inside a web page, applied after the page draws
 * each frame; without it, the clip's own (its `fade`).
 */
export type FilmOverride = {
  /** CSS selector of the element; absent on the clip's own entry. */
  at?: string;
  /** Which match, from 1 (every match when not written). */
  n?: number;
  t?: [number, number];
  s?: number | [number, number];
  r?: number;
  /** camelCase CSS properties; numbers get px where CSS wants a length. */
  style?: Record<string, string | number>;
  /** An editor's lock: the film itself ignores it. */
  lock?: true;
  /** The element's text (only where it holds text alone). */
  text?: string;
  /** The picture drawn in the element's place (an <img> / <video> really takes a `src`). */
  src?: string | null;
  /** The element's own keyframes, by channel. */
  anim?: Record<string, { keys: [number, number | number[]][]; easing?: string }>;
  /** Attributes written onto the element (`data-*` / `aria-*`, `class`, `alt`, `title`, `role`); `null` removes one. */
  attrs?: Record<string, string | null>;
  /** The clip's own entry only: seconds its picture and sound ramp up from 0 at its start, and down to 0 at its end. */
  fade?: [number, number];
  /** The clip's own entry only: `[in, out]` tensions −1…1 that shape those ramps, 0 linear; written only when not 0. */
  curve?: [number, number];
}

/** One band of a clip's export-only equalizer. */
export type FilmEqBand = { type: 'highpass' | 'lowpass' | 'peaking' | 'lowshelf' | 'highshelf'; freq: number; q: number; gainDb: number };
export type FilmCompressor = { thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; kneeDb: number; makeupDb: number };
export type FilmGate = { thresholdDb: number; attackMs: number; releaseMs: number };
export type FilmLimiter = { ceilingDb: number; releaseMs: number };
/** Ordered clip processors applied by export after speed and before fades. */
export type FilmAudioFx =
  | { type: 'eq'; params: { bands: FilmEqBand[] } }
  | { type: 'compressor'; params: FilmCompressor }
  | { type: 'gate'; params: FilmGate }
  | { type: 'limiter'; params: FilmLimiter };

/** One segment of a music edit: a part of the file, played at this point of the clip. */
export type FilmMusicEditSegment = { atMs: number; fromMs: number; toMs: number; firstBar: number; lastBar: number };
export type FilmMusicEditSeam = { atMs: number; fadeMs: number; fromMs: number; toMs: number; kind: 'cut' | 'loop'; bars: number; likeness: number };
export type FilmMusicEditVersion = {
  profile: string;
  strategy: string;
  actualMs: number;
  segments: FilmMusicEditSegment[];
  seams: FilmMusicEditSeam[];
  tail: { kind: 'natural' } | { kind: 'fade'; fadeOutMs: number };
};
/** A sound's AI music edit: one analysis, four placements of the same file, and which one plays. */
export type FilmMusicEdit = {
  version: 1;
  engine?: string;
  targetMs: number;
  actualMs: number;
  durationMs?: number;
  bpm: number;
  meter: 3 | 4;
  barMs: number;
  confidence?: number | { beat?: number; octave?: number; downbeat?: number };
  warnings?: string[];
  analysisId?: string;
  selected: number;
  versions: FilmMusicEditVersion[];
};

/** A clip. Which fields it takes follows what its file is (film-doc.mjs CLIP_FIELDS). */
export type FilmClip = {
  src: string;
  id: string;
  at?: number;
  time?: FilmTimeSpan;
  /** Neither drawn nor heard; its timing and original level stay available in the editor. */
  disabled?: true;
  /** pictures: pages, videos, stills */
  box?: FilmBox;
  /** pages: the CSS pixels a page without a size of its own is laid out at */
  size?: { w: number; h: number };
  /** videos and sounds: piecewise-linear playback rate over source-local seconds, starting at 0 */
  speedCurve?: { at: number; speed: number }[];
  /** Output-time to source-time mapping; mutually exclusive with speedCurve. */
  timeRemap?: ClipTimeRemap;
  /** videos and sounds */
  volume?: number;
  /**
   * videos and sounds: keyframes of the clip's own loudness over its source, in dB, replaced by `volume` where absent.
   * `at` is source-local seconds from the clip's source start (as speedCurve's), `gainDb` is in [-60, 12]; between
   * points the gain is a straight line in dB, outside them it holds the end points. A fade multiplies on top.
   */
  volumeCurve?: { at: number; gainDb: number }[];
  /**
   * videos and sounds: keyframes of the clip's own pan over its source, in −1…1 (−1 hard left, 0 centre, 1 hard right),
   * replaced by `panner` where absent. The same clock and the same point vocabulary as `volumeCurve`; equal power, as
   * the panner's `pan` mode (each side gains cos/sin of (pan + 1)·π/4).
   */
  panCurve?: { at: number; value: number; interp?: 'hold' | 'easeIn' | 'easeOut' | 'easeInOut' }[];
  /** videos and sounds */
  speed?: number;
  /** sounds: the AI music editor's chosen placement; its segments replace `time` and `speed`. */
  musicEdit?: FilmMusicEdit;
  /** pictures: class names, for the film's styles */
  class?: string;
  /** pictures: its own CSS, but for where it sits (that is `box`) */
  style?: string;
  /** a clip of a video file's sound alone: an <audio> of it in film.html (its picture is a clip of its own) */
  sound?: true;
  /** the person's changes made in Studio: a page's elements (entries with `at`), any clip's fades (the one without) */
  overrides?: FilmOverride[];
  /** attributes kept as they are: alt, title, lang, dir, data-*, aria-* (and a sound's class) */
  attrs?: Record<string, string>;
  /**
   * Ordered user-added effects. Structurally equivalent to `EffectChain` in
   * studio/ui/src/lib/effects/model.ts; inlined here so core does not depend on the UI layer.
   * Each instance has `{ id: string; effectId: string; enabled: boolean; params: Record<string, number | string | boolean>; keyframes?: Record<string, { t: number; value: number | string | boolean; ease?: string }[]>; label?: string }`.
   */
  fx?: { effects: {
    id: string;
    effectId: string;
    enabled: boolean;
    params: Record<string, number | string | boolean>;
    keyframes?: Record<string, { t: number; value: number | string | boolean; ease?: string }[]>;
    label?: string;
  }[] };
  /** export-only audio processors, in order: trim → speed → audioFx → fade → volume → pan */
  audioFx?: FilmAudioFx[];
  /** reserved for P1: independent left/right levels, in linear gain */
  channelVolume?: { left?: number; right?: number };
  /** reserved for P1: stereo balance or pan */
  panner?: { balance?: number; mode?: 'balance' | 'pan' };
}

/** A track: clips that do not overlap. Any clip goes on any track; the first track's pictures are on top. */
export type FilmTrack = {
  clips: FilmClip[];
  locked?: boolean;
  hidden?: boolean;
  muted?: boolean;
  /** attributes of its <section> kept as they are: id, class, title, lang, dir, data-*, aria-* */
  attrs?: Record<string, string>;
  /** a caption track (it has no clips): its WebVTT file on the film's time (SPEC §1 Captions) */
  captions?: FilmCaptions;
}

/** A caption track's `<track>`: its WebVTT file, and the language and name it is shown by. */
export type FilmCaptions = { src: string; kind: 'captions' | 'subtitles'; srclang?: string; label?: string };

/**
 * E-11: the project's effect presets, a root field saved with the film (a head `<meta name="openfilm:fx-presets">`).
 * Structurally equivalent to `EffectPresets` in studio/ui/src/lib/effects/model.ts; inlined so core keeps no UI import.
 * Parameters are defaults' diffs, and `version` is the preset schema's, read and migrated by the UI.
 */
export type FilmFxPreset = {
  id: string;
  name: string;
  effects: { effectId: string; enabled?: boolean; params?: Record<string, number | string | boolean> }[];
};
export type FilmFxPresets = { version: number; items: FilmFxPreset[] };

export type FilmDoc = {
  stage: { w: number; h: number };
  tracks: FilmTrack[];
  /**
   * The film's root `@keyframes`: each name (a clip's `<id>--<property>`, see src/clip-motion.mjs) its body. A clip
   * moves by CSS animation on its own time, so this is where its keyframes live, beside the style that names them.
   */
  keyframes?: Record<string, string>;
  fxPresets?: FilmFxPresets;
}

export declare const FILM_FILE: 'film.html';
export declare const DEFAULT_STAGE: Readonly<{ w: number; h: number }>;
export declare const SPEED_MIN: number;
export declare const SPEED_MAX: number;
export declare const MEDIA_RATE_MIN: number;
export declare const MEDIA_RATE_MAX: number;
export declare function mediaPlays(rate: number): boolean;

export declare function isStill(src: string): boolean;
export declare function isPage(src: string): boolean;
/** A clip's src as an address: its path with `%`, `#` and `?` escaped; a src with a scheme as written. */
export declare function srcHref(src: string): string;
/** The path a src attribute names: its escapes read (`%23` is `#`), a `%` that escapes nothing kept as it is. */
export declare function srcPath(value: string): string;
/** One mark of a film's markup: a start tag (with its attributes, in order), an end tag, a comment, a doctype or text. */
export interface FilmMark {
  type: 'open' | 'close' | 'comment' | 'doctype' | 'text';
  /** The tag's name, in lower case; none for a comment, a doctype or text. */
  name?: string;
  /** A start tag's attributes, in the order they are written, each with its text as a browser reads it. */
  attrs?: { name: string; value: string }[];
  /** Where it is in the text. */
  start: number;
  end: number;
}
/** The markup of a film.html as a list of marks — the one reading of a film's file, shared by the gate and the export. */
export declare function markup(text: string): FilmMark[];
export declare function soundRole(src: string): 'voice' | 'music' | 'sfx';
export declare function clipKind(src: unknown): FilmClipKind | null;
export declare function hasPicture(src: unknown): boolean;
/** What a clip is: its file's kind, but a video's sound alone (`sound: true`) is a sound. */
export declare function kindOf(clip: { src?: unknown; sound?: unknown } | null | undefined): FilmClipKind | null;
export declare function clipIdFor(src: string | undefined, used: Iterable<string>): string;

export declare function readFilm(value: unknown): { doc: FilmDoc | null; problems: string[]; whole?: boolean };
/** E-11: shape check for the project's effect presets (version and items); semantics stay in the UI. */
export declare function validFxPresets(value: unknown): value is FilmFxPresets;
/** A film.html: the value it says (`value`, clips named), checked (`doc`), or every problem, each with its line. */
export declare function readFilmFile(text: string): { value: FilmDoc | null; doc: FilmDoc | null; problems: string[]; layout: unknown };
/** The part of a film.html that is not its tracks: its head (stage, styles, fonts), as text. */
export declare function filmHead(text: string): string;
/** The film.html that says `value`, written over `before` (what did not change keeps its text). */
export declare function filmHtml(value: {
  stage?: { w: number; h: number };
  tracks: readonly unknown[];
  keyframes?: Record<string, string>;
  fxPresets?: FilmFxPresets | null;
}, before?: string): string;
/** A clip's element as film.html writes it: its attributes in one order, its picture's place first in its style. */
export declare function clipTag(clip: FilmClip): string;
export declare function parseFilm(value: unknown): FilmDoc;

export declare function clipSpeed(clip: { src: string; speed?: unknown }): number;
export type FilmClipSpan = { from: number; to: number; speed: number; length: number; speedCurve?: readonly { at: number; speed: number }[] }
export type FilmSpeedSegment = { from: number; to: number; fromSpeed: number; toSpeed: number }
export type FilmSpeedPlayback = { from: number; to: number; at: number; length: number; speed: number }
export declare function clipSpan(clip: { src: string; time?: FilmTimeSpan; speed?: unknown; speedCurve?: readonly { at: number; speed: number }[] }, native: number | undefined, where?: string): FilmClipSpan;
export declare function sourceAt(span: FilmClipSpan, localSec: number, clip: { src: string }, native?: number): number;
export declare function filmAt(span: FilmClipSpan, sourceSec: number): number;
export declare function speedCurveSegments(span: Pick<FilmClipSpan, 'from' | 'to' | 'speedCurve'>): FilmSpeedSegment[];
export declare function speedCurvePlayback(span: Pick<FilmClipSpan, 'from' | 'to' | 'speedCurve'>): FilmSpeedPlayback[];
export declare function speedAt(span: FilmClipSpan, sourceSec: number): number;

/** The quietest and loudest gain a volumeCurve point may ask for, in dB; the most points a curve may hold. */
export declare const GAIN_DB_MIN: -60;
export declare const GAIN_DB_MAX: 12;
export declare const VOLUME_CURVE_POINTS: 128;
/** The gain a volume curve asks for at a second of its source, in dB (straight lines between points, ends held). */
export declare function volumeDbAt(curve: readonly { at: number; gainDb: number }[], sourceTime: number): number;
/**
 * A clip's gain at a second of its source, as a linear multiplier: its `volumeCurve` read there, else its constant
 * `volume` (1 if neither). A fade is a gain of its own, applied on top — so the two multiply.
 */
export declare function volumeAt(clip: { volume?: number; volumeCurve?: readonly { at: number; gainDb: number }[] } | null | undefined, sourceTime: number): number;

/** The pan range a panCurve point may ask for (−1 hard left … 1 hard right); the most points a curve may hold. */
export declare const PAN_MIN: -1;
export declare const PAN_MAX: 1;
export declare const PAN_CURVE_POINTS: 128;
/** The pan a pan curve asks for at a second of its source (−1…1, straight lines between points, ends held). */
export declare function panAt(curve: readonly { at: number; value: number }[], sourceTime: number): number;

/** A clip's fades `[in, out]` in seconds, or null. */
export declare function clipFade(clip: { overrides?: readonly unknown[] } | null | undefined): [number, number] | null;
/** A clip's fade curve `[in, out]` (−1…1 tensions, 0 linear), or null when it shaped none. */
export declare function clipFadeCurve(clip: { overrides?: readonly unknown[] } | null | undefined): [number, number] | null;
/** A clip's fade sides the author set `[in, out]` booleans (`manual`), or null when the film says nothing (an older film). */
export declare function clipFadeManual(clip: { overrides?: readonly unknown[] } | null | undefined): [boolean, boolean] | null;
/** A fade ramp's progress → gain at `u` (0…1), shaped by its tension `ti` (−1…1); 0 is the identity. */
export declare function fadeRamp(u: number, ti?: number): number;
/**
 * How much of a clip shows and is heard `local` seconds into its `length`, 0 to 1. A crossfade's two ramps are
 * complements in **amplitude** (`out + in = 1` at one moment), not in power.
 */
export declare function fadeGain(local: number, length: number, fade: readonly [number, number] | null | undefined, curve?: readonly [number, number] | null): number;
/** Fades shortened alike to fit in `length`, or null. */
export declare function fittedFade(fade: readonly [number, number] | null | undefined, length: number): [number, number] | null;
/** The corners of a clip's fades after `local` seconds: `[local seconds, gain]`, then each corner after it, a shaped ramp sampled between them. */
export declare function fadeKnots(local: number, length: number, fade: readonly [number, number] | null | undefined, curve?: readonly [number, number] | null): [number, number][];
/** 同轨叠放的上限（ms），与它带来的自动淡化是同一个量：十秒。 */
export declare const CROSSFADE_MAX_MS: number;
/** 把一段重叠（或它带来的淡化）夹到 0…CROSSFADE_MAX_MS，两端都算在内。 */
export declare function clampCrossfadeMs(ms: number): number;
/** 同轨重叠素材的自动交叉淡化：每项一个 [in, out]（没有为 null），顺序不变。自动段的曲线恒为 [0, 0]。 */
export declare function autoCrossfadeFades(items: readonly { at: number; end: number; fade?: readonly [number, number] | null; manual?: readonly [boolean, boolean] | null; motion?: boolean }[], min?: number, max?: number): ([number, number] | null)[];
/** 一条轨道上每段素材的有效淡化：作者写的，叠加同轨重叠的自动交叉淡化，再按长度收短；出参携带 curve。 */
export declare function effectiveFades(items: readonly {
  at: number; end: number; fade?: readonly [number, number] | null; manual?: readonly [boolean, boolean] | null;
  curve?: readonly [number, number] | null; motion?: boolean;
  hidden?: boolean; disabled?: boolean; missing?: boolean;
}[], min?: number): ({ in: number; out: number; curve: [number, number] } | null)[];

export declare function pictureRect(kind: FilmClipKind | null, own: { w: number; h: number } | null | undefined, stage: { w: number; h: number }, box?: FilmBox | null): { x: number; y: number; w: number; h: number; r: number };
/** A style attribute's declarations, in order: `[property, value]`, the property in lower case. */
export declare function declarations(style: string): [string, string][];
