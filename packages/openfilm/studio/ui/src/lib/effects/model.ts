/**
 * FX effects: the data contract shared by the document bridge, the registry, the preview composer and the UI.
 *
 * This module is pure — no DOM, no React, no document writes. Effect instances are deliberately small: only the
 * parameters that differ from a registered default are written (see params.ts), every instance carries its own `id`
 * so the same effect can be mounted more than once, and keyframes are typed here for a later milestone but never
 * read or written yet.
 */
import type { AdjustKey, InnerShadow, PlacedStroke, Shadow } from '../clip-look.ts';

/** A value a parameter can take. Nested structures are not supported by the document format. */
export type EffectParamValue = number | string | boolean;

/** Parameters one control writes together, such as a wheel's hue and strength. */
export type EffectParamPatch = Record<string, EffectParamValue>;

/** How a parameter is presented and validated. `file` is a path-less import (a LUT's `.cube`), stored as a string. */
export type ParamKind = 'number' | 'percent' | 'angle' | 'color' | 'enum' | 'boolean' | 'file' | 'hue-pad' | 'curve';

/** The schema of one parameter of an effect. `label` is an i18n key, not display text. */
export type ParamSpec = {
  key: string;
  label: string;
  kind: ParamKind;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  default: EffectParamValue;
  /** Whether a keyframe may be written on this parameter (numbers and percents; false disables the diamond). */
  animatable?: boolean;
  /** `color` only: an extra deterministic check when browser CSS accepts more than the effect can render. */
  validateColor?: (value: string) => boolean;
  /** `curve` only: reject a point string the curve renderer cannot read. */
  validateCurve?: (value: string) => boolean;
  /** `file` only: the file types the picker accepts (e.g. `.cube`). */
  accept?: string;
  /** `hue-pad` only: the strength parameter written together with this hue. */
  amountKey?: string;
  options?: ReadonlyArray<{ value: string; label: string }>;
};

/** A cubic-bezier's four control points, the way CSS spells an easing curve. */
export type EaseCurve = readonly [number, number, number, number];

/**
 * One point of a parameter's animation. `ease` is the named curve; `curve` (E-15) an arbitrary one, which wins when both
 * are written. A point carried over from before E-15 has only `ease`, and reads exactly as it always did.
 */
export type Keyframe = {
  t: number;
  value: EffectParamValue;
  /** `hold` keeps the value until the next point; the named curves shape the segment as CSS does. */
  ease?: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'hold';
  curve?: EaseCurve;
};

/** Keyframes by parameter key (E-13). */
export type KeyframeMap = Record<string, Keyframe[]>;

/** One mounted effect. `params` holds only non-default values; `id` is unique among all instances of a chain. */
export type EffectInstance = {
  id: string;
  effectId: string;
  params: Record<string, EffectParamValue>;
  enabled: boolean;
  keyframes?: KeyframeMap;
  /**
   * Parameters whose animation switch is off (plan M1-4): their frames stay in `keyframes` and stop driving the value.
   * Absent means every parameter's animation is on.
   */
  keyframesOff?: string[];
  label?: string;
};

/** An ordered, independently toggleable list of effects on one clip. Fixed effects are not stored here. */
export type EffectChain = { effects: EffectInstance[] };

/**
 * One effect of a saved preset: the effect id, whether it was on, and only the parameters that differed from the
 * registered default (the same diff the document keeps). Instance ids are per clip and are deliberately not stored.
 */
export type EffectPresetEntry = {
  effectId: string;
  enabled: boolean;
  params: Record<string, EffectParamValue>;
};

/**
 * A project-wide effect preset (E-11). `version` is the schema version of this object, not of the effects: parameters
 * are diffs, so when a default changes an absent parameter follows the new default and an explicit one stays.
 */
export type EffectPreset = { id: string; name: string; effects: EffectPresetEntry[] };

/** The project's presets, saved with the film (a root field, not a clip field). */
export type EffectPresets = { version: number; items: EffectPreset[] };

/** The kinds of medium an effect can apply to, as the inspector calls them. */
export type MediaKind = 'video' | 'image' | 'audio' | 'mg';

/** A filter function the composer inserts verbatim, in a controlled position (e.g. an SVG sharpen). */
export type FxFilterPart = { name: string; args: string };

/**
 * A structured preview instruction. Adapters never return a CSS string: the composer alone decides where each
 * channel goes, so no effect can overwrite the grade or the mask stroke.
 */
export type FxStep =
  | { kind: 'adjust'; key: AdjustKey; value: number }
  | { kind: 'shadow'; shadow: Shadow }
  | { kind: 'innerShadow'; shadow: InnerShadow }
  | { kind: 'stroke'; stroke: PlacedStroke }
  | { kind: 'filterPart'; part: FxFilterPart }
  /* E-16: edges darkened inward — the composer turns it into one inset box-shadow, the export into `vignette`. */
  | { kind: 'vignette'; amount: number };

/** What an effect may read while producing preview steps. */
export type PreviewContext = {
  clip: Readonly<{ src: string; style?: string; box?: unknown; speed?: number; volume?: number; overrides?: unknown[] }>;
  declared: (prop: string) => string | undefined;
};

/** A preview adapter. `supported: false` means the composer skips the effect without failing. */
export type PreviewAdapter = {
  supported: boolean;
  toPreview: (inst: EffectInstance, ctx: PreviewContext) => FxStep[] | null;
  /**
   * Reserved, and read by nothing today: no adapter implements it and no caller asks. Whether an instance's look comes
   * from the material rather than from the chain is answered by the clip's own `src` / `overrides`, never by a preview
   * adapter — so this hook is not the place that question will be settled.
   */
  hasSourceEffect?: (inst: EffectInstance, ctx: PreviewContext) => boolean;
};

/**
 * One backend step. `filter` is the ffmpeg expression this step is (E-10); `note` is the reason an instance has no step
 * — an i18n key, so the export log and the UI say the same thing.
 */
export type ExportStep = {
  effectId: string;
  op: string;
  params: Record<string, unknown>;
  filter?: string;
  note?: string;
};

/** An export adapter. `baked: 'css'` marks an effect the renderer carries as CSS rather than a filter step. */
export type ExportAdapter = {
  supported: boolean;
  baked?: 'css';
  toExport: (inst: EffectInstance) => ExportStep | null;
};

/**
 * Effect catalogue groups. `keying` and `ai` are reserved for later milestones; M5-6 adds the three family buckets
 * `distort`, `stylize` and `temporal`, so a later batch has a home before it has an effect.
 */
export type EffectCategory =
  | 'color' | 'motion' | 'adjust' | 'blur-sharpen' | 'distort' | 'perspective' | 'stylize'
  | 'keying' | 'generate' | 'temporal' | 'audio' | 'ai';

/** The single metadata record used by the add menu, cards, badge and preview composer. */
export type EffectDef = {
  id: string;
  category: EffectCategory;
  /** i18n key. */
  title: string;
  description?: string;
  /** lucide icon name. */
  icon?: string;
  params: readonly ParamSpec[];
  /** Fixed effects are derived from existing clip fields: not addable, not removable, not sortable. */
  fixed?: boolean;
  preview: PreviewAdapter;
  export: ExportAdapter;
  appliesTo?: ReadonlyArray<MediaKind>;
};

/** Ids of the effects that mirror existing clip fields rather than living in `fx.effects`. */
export const FIXED_IDS = {
  motion: 'fixed.motion',
  opacity: 'fixed.opacity',
  speed: 'fixed.speed',
  volume: 'fixed.volume',
  /** E-09: left and right levels, dB on the card, linear gain in the document. */
  channelVolume: 'fixed.channelVolume',
  /** E-09: stereo balance or equal-power pan. */
  panner: 'fixed.panner',
} as const;

export type FixedId = (typeof FIXED_IDS)[keyof typeof FIXED_IDS];

/** Id of the inline SVG filter used to preview sharpening (no new dependency). */
export const FX_SHARPEN_ID = 'openfilm-fx-sharpen';

/** E-16: the inline SVG filters that preview a directional blur and a mosaic (ffmpeg runs `dblur`/`pixelize`). */
export const FX_DIRBLUR_ID = 'openfilm-fx-directional';
export const FX_MOSAIC_ID = 'openfilm-fx-mosaic';

/** The document-level FX actions the state bridge will expose in the next milestone. */
export type FxActions = {
  getChain: (loc: string) => EffectChain;
  commitChain: (loc: string, chain: EffectChain, label: string) => void;
  addEffect: (loc: string, effectId: string) => void;
  /** The same add, at a position in the chain (the catalogue's insertion line); `id` lets the caller expand that card. */
  addEffectAt: (loc: string, effectId: string, index: number, id?: string) => void;
  removeEffect: (loc: string, instId: string) => void;
  toggleEffect: (loc: string, instId: string) => void;
  resetEffect: (loc: string, instIds?: string[]) => void;
  reorderEffects: (loc: string, from: number, to: number) => void;
  setParam: (loc: string, instId: string, key: string, value: EffectParamValue) => void;
  /** Preview bypass: never writes the document or the undo stack. */
  previewFx: (loc: string, chain: EffectChain | null, at?: number) => void;
  /** E-11: the project's presets (a film root field). All four writes are edits, so each is one undo step. */
  getPresets: () => EffectPresets;
  savePreset: (loc: string, name: string) => void;
  applyPreset: (loc: string, presetId: string) => void;
  deletePreset: (presetId: string) => void;
  renamePreset: (presetId: string, name: string) => void;
};
