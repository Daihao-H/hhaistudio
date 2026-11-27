/**
 * A change to one layer inside a page, kept as the clip's film.html `overrides`.
 *
 * film.html takes the whole array (a key is replaced whole), so each change works out the next array from the
 * current one: merge into this layer's entry or append one; an entry that is back to nothing (no offset, no scale,
 * no turn, no style, no text, no lock, no src, no anim) is removed — an override that does nothing would tell an
 * agent reading the film that someone changed this.
 */

import type { FilmOverride } from '@/lib/film';

/** The animation channels an override may carry. */
export const OVERRIDE_ANIM_CHANNELS = ['opacity', 'translate', 'scale', 'rotate'] as const;
export type OverrideAnimChannel = (typeof OVERRIDE_ANIM_CHANNELS)[number];
export type OverrideAnimEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
/** `[seconds, value]`: one number for opacity / rotate, a triple for translate / scale. */
export type OverrideAnimKey = [number, number | number[]];
export type OverrideAnimChannelData = {
  keys: OverrideAnimKey[];
  easing?: OverrideAnimEasing;
};
/** `anim` in the contract P1A gave the UI: one optional entry per channel. */
export type OverrideAnim = Partial<Record<OverrideAnimChannel, OverrideAnimChannelData>>;

/** `FilmOverride` extended with the two fields P1A adds to the data layer. */
type EditableOverride = FilmOverride & {
  src?: string;
  anim?: OverrideAnim;
  attrs?: Record<string, string | null>;
};

export type OverrideGeometry = Pick<FilmOverride, 't' | 's' | 'r'> & {
  /** Style keys merged in; `null` removes a key. */
  style?: Record<string, string | number | null>;
  /** Lock / unlock (`false` unlocks). */
  lock?: boolean;
  /** Replacement text; `null` goes back to the page's own. */
  text?: string | null;
  /** Image source; `null` goes back to the page's own. */
  src?: string | null;
  /** Keyframes by channel; `null` goes back to the page's own. */
  anim?: OverrideAnim | null;
  /** Attributes written onto the layer; `null` keeps a tombstone that removes the attribute from the page. */
  attrs?: Record<string, string | null>;
};

/** Which layer: the CSS selector in the page and which match (none = every match). */
export interface OverrideTarget {
  at: string;
  n?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Keep only what the contract allows: known channels, finite times, sorted keys, and a known easing. An empty or
 * malformed anim is nothing at all, so the entry can be dropped. Exported for the field tests.
 */
export function normalizeAnim(anim: OverrideAnim | null | undefined): OverrideAnim | undefined {
  if (!anim || typeof anim !== 'object') return undefined;
  const out: OverrideAnim = {};
  for (const channel of OVERRIDE_ANIM_CHANNELS) {
    const data = anim[channel];
    if (!data || !Array.isArray(data.keys)) continue;
    const keys = data.keys
      .filter((k): k is OverrideAnimKey => Array.isArray(k) && Number.isFinite(k[0]) && (typeof k[1] === 'number' || Array.isArray(k[1])))
      .map((k) => [k[0], k[1]] as OverrideAnimKey)
      .sort((a, b) => a[0] - b[0]);
    /* film-doc accepts 2 to 64 keys per channel: a lone key is not a animation */
    if (keys.length < 2) continue;
    const easing = data.easing === 'linear' || data.easing === 'easeIn' || data.easing === 'easeOut' || data.easing === 'easeInOut'
      ? data.easing
      : undefined;
    out[channel] = { keys: keys.slice(0, 64), ...(easing ? { easing } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

function tidy(o: EditableOverride): FilmOverride | null {
  const t = o.t && (round2(o.t[0]) !== 0 || round2(o.t[1]) !== 0)
    ? [round2(o.t[0]), round2(o.t[1])] as [number, number]
    : undefined;
  const [sx, sy] = Array.isArray(o.s) ? o.s : [o.s ?? 1, o.s ?? 1];
  const r3 = (n: number) => Math.round(n * 10000) / 10000;
  /* both axes alike collapse to one number; both 1 is no scale */
  const s = Math.abs(sx - 1) <= 0.0005 && Math.abs(sy - 1) <= 0.0005
    ? undefined
    : r3(sx) === r3(sy) ? r3(sx) : [r3(sx), r3(sy)] as [number, number];
  const r = o.r != null && round2(o.r) !== 0 ? round2(o.r) : undefined;
  const style = o.style && Object.keys(o.style).length ? o.style : undefined;
  const lock = o.lock === true;
  const text = typeof o.text === 'string' ? o.text : undefined;
  const src = typeof o.src === 'string' && o.src ? o.src : undefined;
  const anim = normalizeAnim(o.anim);
  const attrs = o.attrs && Object.keys(o.attrs).length ? o.attrs : undefined;
  if (!t && s == null && r == null && !style && !lock && text == null && src == null && !anim && !attrs) return null;
  const result: EditableOverride = {
    at: o.at,
    ...(o.n != null ? { n: o.n } : {}),
    ...(t ? { t } : {}),
    ...(s != null ? { s } : {}),
    ...(r != null ? { r } : {}),
    ...(style ? { style } : {}),
    ...(lock ? { lock: true as const } : {}),
    ...(text != null ? { text } : {}),
    ...(src != null ? { src } : {}),
    ...(anim ? { anim } : {}),
    ...(attrs ? { attrs } : {}),
  };
  return result;
}

/** Style merges rather than replaces: changing a color must not drop the size overridden last time. `null` deletes. */
function mergeStyle(
  prev: FilmOverride['style'],
  patch: OverrideGeometry['style'],
): FilmOverride['style'] {
  if (patch === undefined) return prev;
  const out: Record<string, string | number> = { ...(prev ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value == null || value === '') delete out[key];
    else out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Attributes merge like style: changing one must not drop the others. A `null` is kept as a tombstone — the runtime
 * removes that attribute from the page, and dropping the key here would bring it back.
 */
function mergeAttrs(
  prev: EditableOverride['attrs'],
  patch: OverrideGeometry['attrs'],
): EditableOverride['attrs'] {
  if (patch === undefined) return prev;
  const out: Record<string, string | null> = { ...(prev ?? {}) };
  for (const [key, value] of Object.entries(patch)) out[key] = value;
  return Object.keys(out).length ? out : undefined;
}

const sameTarget = (o: FilmOverride, target: OverrideTarget) => (o.n ?? null) === (target.n ?? null)
  && o.at === target.at;

/** This layer's entry now (null when it has none). */
export function overrideOf(all: readonly FilmOverride[] | undefined, target: OverrideTarget): FilmOverride | null {
  return all?.find((o) => sameTarget(o, target)) ?? null;
}

/**
 * The next `overrides`. `patch` is what this layer becomes (keys not given are kept); `null` removes its entry
 * (reset). Returns null when the clip has no entry left: the caller deletes the key.
 */
export function nextOverrides(
  all: readonly FilmOverride[] | undefined,
  target: OverrideTarget,
  patch: OverrideGeometry | null,
): FilmOverride[] | null {
  const rest = (all ?? []).filter((o) => !sameTarget(o, target));
  if (patch) {
    const prev = overrideOf(all, target) as EditableOverride | null;
    const { style: stylePatch, lock: lockPatch, text: textPatch, src: srcPatch, anim: animPatch, attrs: attrsPatch, ...geometry } = patch;
    const merged = tidy({
      ...(prev ?? {}),
      ...(lockPatch === undefined ? {} : lockPatch ? { lock: true } : { lock: undefined }),
      ...(textPatch === undefined ? {} : { text: textPatch ?? undefined }),
      ...(srcPatch === undefined ? {} : { src: srcPatch ?? undefined }),
      ...(animPatch === undefined ? {} : { anim: animPatch ?? undefined }),
      at: target.at,
      ...(target.n != null ? { n: target.n } : {}),
      ...geometry,
      style: mergeStyle(prev?.style, stylePatch),
      attrs: mergeAttrs(prev?.attrs, attrsPatch),
    } as EditableOverride);
    if (merged) {
      const at = (all ?? []).findIndex((o) => sameTarget(o, target));
      if (at >= 0) rest.splice(Math.min(at, rest.length), 0, merged);
      else rest.push(merged);
    }
  }
  return rest.length ? rest : null;
}
