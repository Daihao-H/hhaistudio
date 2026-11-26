/**
 * E-10b — CSS baking: the bridge from a committed effect chain to the pixels an export draws.
 *
 * Why a bridge at all: the renderer draws a film by letting Chromium paint each clip's DOM (`window.film.frame(t)`),
 * so the reliable way to get an effect into a frame is the *same* CSS the editor previews — one source of truth, no
 * second, subtly-different implementation in core. This module turns that CSS into a compact, serialisable patch that
 * the renderer applies with `el.style.setProperty` (the same channel Studio's own look preview uses).
 *
 * What is carried: only the properties an effect actually changed (`filter`, `box-shadow`, stroke properties). A
 * clip's own `style` (box, position, grade) is NOT carried — it is already in film.html and stays the renderer's own.
 * That separation is what keeps a later edit of the clip's look from being frozen into an exported patch.
 */
import { composeFxCss } from './preview-css.ts';
import { declarations } from '../../../../../src/film-doc.mjs';
import { chainOf } from './serialize.ts';
import { animatableKeyframeEntries, chainAt, chainHasKeyframes, curveOf, isLinearCurve, keyframeTimesOf, localTimeOf, sourceTimeOf } from './keyframes.ts';
import type { EffectChain, MediaKind } from './model.ts';

/** One clip's effect patch: CSS properties to set (or clear, with null) on its element at render time. */
export type FxCssPatch = {
  clipId: string;
  /** Property → value; a null value means "remove this property". */
  set: Record<string, string | null>;
};

type FxClip = {
  id?: string; fx?: unknown; style?: string; src?: string; sound?: boolean; kind?: string;
  at?: number; time?: readonly number[]; speed?: number; speedCurve?: readonly { at: number; speed: number }[];
};

/**
 * The properties a chain writes, as a patch against the clip's committed style.
 * `kind` follows the inspector's media kind ('video' | 'audio' | 'page') so preview adapters that branch on media read
 * the same context they do in the editor. With a source second `at`, keyframed parameters are read there first — the
 * per-frame bake a video export asks for; without one the chain is the committed still.
 */
function patchOfChain(
  clip: FxClip,
  kind: MediaKind,
  chain: EffectChain,
  read?: (prop: string) => string | undefined,
  at?: number,
): FxCssPatch | null {
  const id = clip.id;
  if (!id) return null;
  if (!chain.effects.length) return null;
  const css = typeof clip.style === 'string' ? clip.style : '';
  const declared = (prop: string): string | undefined =>
    read?.(prop) ?? declarations(css).find(([k]) => k === prop)?.[1];
  const shown = typeof at === 'number' && Number.isFinite(at) ? chainAt(chain, at) : chain;
  const patch = composeFxCss(shown, {
    css,
    read: declared,
    kind,
    clip: { src: clip.src ?? '', style: css },
  });
  if (!patch.changed || !patch.css) return null;

  /* composeFxCss returns the whole preview style; keep only what differs from the committed style. That is exactly the
     effect's contribution, so the renderer can set these on top of whatever film.html (and any later look edit) says. */
  const before = new Map(declarations(css));
  const after = declarations(patch.css);
  const set: Record<string, string | null> = {};
  for (const [prop, value] of after) {
    if (before.get(prop) !== value) set[prop] = value;
  }
  for (const prop of before.keys()) {
    if (!after.some(([k]) => k === prop)) set[prop] = null;
  }
  if (!Object.keys(set).length) return null;
  return { clipId: id, set };
}

/**
 * The patch of a clip's chain at source second `at` (E-13), or of the committed chain when no second is given. The
 * one-shot bakes (a still, a poster) take the first form; a video that bakes every frame passes the frame's second.
 */
export function fxPatchOf(
  clip: FxClip, kind: MediaKind, read?: (prop: string) => string | undefined, at?: number,
): FxCssPatch | null {
  return patchOfChain(clip, kind, chainOf(clip), read, at);
}

/** The media kind a film clip is drawn as, from the same source fields the editor uses (film.ts:filmClipKind). */
export function clipMediaKind(clip: { src?: string; sound?: boolean; kind?: string }): MediaKind {
  if (clip.kind === 'sound' || clip.sound) return 'audio';
  if (clip.kind === 'page') return 'mg';
  if (clip.kind === 'still') return 'image';
  if (clip.kind) return 'video';
  const src = clip.src ?? '';
  if (/\.html?($|[?#])/i.test(src)) return 'mg';
  if (/\.(png|jpe?g|gif|webp|svg|avif|bmp)($|[?#])/i.test(src)) return 'image';
  if (/\.(mp3|wav|m4a|aac|ogg|flac|opus)($|[?#])/i.test(src)) return 'audio';
  return 'video';
}

/**
 * A whole film's effect patches, one per clip that has an enabled, visible effect. Clips with no chain, an all-disabled
 * chain, or an effect that produces no visual change are left out — an export without effects carries no payload at all.
 *
 * Without a film second, clips whose chain has keyframes are left out too: their properties come from
 * `fxAnimationsForFilm`, and a static `!important` patch would pin them to one instant. With one (a per-frame bake), a
 * keyframed clip is included at that second instead, read on its own source clock.
 */
export function fxCssForFilm(
  film: { tracks: readonly { clips: readonly Record<string, unknown>[] }[] },
  atFilm?: number,
): FxCssPatch[] {
  const timed = typeof atFilm === 'number' && Number.isFinite(atFilm);
  const out: FxCssPatch[] = [];
  for (const track of film.tracks ?? []) {
    for (const row of track.clips ?? []) {
      const clip = row as FxClip;
      const animated = chainHasKeyframes(chainOf(clip));
      if (animated && !timed) continue;
      const patch = animated
        ? patchOfChain(clip, clipMediaKind(clip), chainOf(clip), undefined, sourceTimeOf(clip, atFilm!))
        : fxPatchOf(clip, clipMediaKind(clip));
      if (patch) out.push(patch);
    }
  }
  return out;
}

/** One instant of a clip's animated effects: `offset` is 0–1 of the clip's on-film length, `set` the properties then. */
export type FxAnimationStop = { offset: number; set: Record<string, string> };

/**
 * E-13: a clip's keyframed effects as an animation the renderer can hand to `el.animate(...)`. The stops are the
 * keyframe seconds (plus a few samples inside eased segments, so the animation's linear interpolation follows the same
 * easing the preview evaluates); the duration is the clip-local second of the last one, in seconds.
 */
export type FxAnimation = { clipId: string; duration: number; stops: FxAnimationStop[] };

/** Samples per eased segment: the preview's curve is sampled here, so a linear animation between stops matches it. */
const SAMPLES_PER_SEGMENT = 8;
/** A ceiling on stops: past this a clip keeps its keyframe instants only, which is what a long curve would lose anyway. */
const MAX_STOPS = 320;

/** The source seconds an animation needs stops at: every keyframe, plus samples across eased segments. */
function animationTimes(chain: EffectChain): number[] {
  const times = keyframeTimesOf(chain);
  let room = MAX_STOPS - times.length;
  if (room <= 0) return times;
  const extra = new Set<number>();
  for (const inst of chain.effects) {
    if (!inst.enabled || !inst.keyframes) continue;
    for (const [, points] of animatableKeyframeEntries(inst)) {
      const sorted = [...points].sort((a, b) => a.t - b.t);
      for (let i = 0; i < sorted.length - 1 && room > 0; i += 1) {
        const a = sorted[i]!;
        const b = sorted[i + 1]!;
        /* a named ease or a hand-shaped curve (E-15): both are sampled, a straight segment needs no stops between */
        if (isLinearCurve(curveOf(a))) continue;
        for (let s = 1; s < SAMPLES_PER_SEGMENT && room > 0; s += 1) {
          const t = a.t + ((b.t - a.t) * s) / SAMPLES_PER_SEGMENT;
          if (times.includes(t) || extra.has(t)) continue;
          extra.add(t);
          room -= 1;
        }
      }
    }
  }
  return [...times, ...extra].sort((a, b) => a - b);
}

/** What a property reads when no effect writes it: the value a keyframe needs to let go of it for a moment. */
const NEUTRAL: Record<string, string> = {
  filter: 'none',
  'box-shadow': 'none',
  outline: 'none',
  'outline-offset': '0px',
};

/**
 * Every stop carries every animated property, so a property can appear or disappear along the animation. Where a stop
 * has no value, the clip's own declaration is what the renderer would show there; with none, the property's neutral
 * value. A property with no value anywhere is not animated at all.
 */
function filledStops(
  raw: readonly { offset: number; set: Record<string, string | null> }[],
  declared: (prop: string) => string | undefined,
): FxAnimationStop[] {
  const props = new Set<string>();
  for (const stop of raw) {
    for (const [prop, value] of Object.entries(stop.set)) if (value != null) props.add(prop);
  }
  if (!props.size) return [];
  const out = raw.map((stop) => ({ offset: stop.offset, set: {} as Record<string, string> }));
  for (const prop of props) {
    const rest = declared(prop) ?? NEUTRAL[prop] ?? raw.find((stop) => stop.set[prop] != null)?.set[prop];
    if (rest == null) continue;
    for (let i = 0; i < raw.length; i += 1) out[i]!.set[prop] = raw[i]!.set[prop] ?? rest;
  }
  /* two stops at the same offset would jump; the later one wins, as a keyframe read at that second does */
  const stops: FxAnimationStop[] = [];
  for (const stop of out) {
    const before = stops[stops.length - 1];
    if (before && Math.abs(before.offset - stop.offset) < 1e-6) stops[stops.length - 1] = stop;
    else stops.push(stop);
  }
  return stops;
}

/** A film's keyframed effect animations, one per clip whose chain has keyframes (E-13). */
export function fxAnimationsForFilm(
  film: { tracks: readonly { clips: readonly Record<string, unknown>[] }[] },
): FxAnimation[] {
  const out: FxAnimation[] = [];
  for (const track of film.tracks ?? []) {
    for (const row of track.clips ?? []) {
      const clip = row as FxClip;
      if (!clip.id) continue;
      const chain = chainOf(clip);
      if (!chainHasKeyframes(chain)) continue;
      const times = animationTimes(chain);
      if (!times.length) continue;
      const kind = clipMediaKind(clip);
      const css = typeof clip.style === 'string' ? clip.style : '';
      const raw = times.map((t) => ({
        offset: localTimeOf(clip, t),
        set: patchOfChain(clip, kind, chainAt(chain, t))?.set ?? {},
      }));
      const duration = Math.max(1e-3, ...raw.map((stop) => stop.offset));
      const stops = filledStops(raw.map((stop) => ({
        offset: Math.round(Math.max(0, Math.min(1, stop.offset / duration)) * 1e4) / 1e4,
        set: stop.set,
      })), (prop) => declarations(css).find(([key]) => key === prop)?.[1]);
      if (!stops.length) continue;
      out.push({ clipId: clip.id, duration, stops });
    }
  }
  return out;
}
