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
import type { EffectChain, MediaKind } from './model.ts';

/** One clip's effect patch: CSS properties to set (or clear, with null) on its element at render time. */
export type FxCssPatch = {
  clipId: string;
  /** Property → value; a null value means "remove this property". */
  set: Record<string, string | null>;
};

/**
 * The properties an effect chain writes, as a patch against the clip's committed style.
 * `kind` follows the inspector's media kind ('video' | 'audio' | 'page') so preview adapters that branch on media read
 * the same context they do in the editor.
 */
export function fxPatchOf(
  clip: { id?: string; fx?: unknown; style?: string; src?: string; sound?: boolean },
  kind: MediaKind,
  read?: (prop: string) => string | undefined,
): FxCssPatch | null {
  const id = clip.id;
  if (!id) return null;
  const chain: EffectChain = chainOf(clip);
  if (!chain.effects.length) return null;
  const css = typeof clip.style === 'string' ? clip.style : '';
  const declared = (prop: string): string | undefined =>
    read?.(prop) ?? declarations(css).find(([k]) => k === prop)?.[1];
  const patch = composeFxCss(chain, {
    css,
    read: declared,
    kind,
    clip: { src: clip.src ?? '', style: css },
  });
  if (!patch.changed || !patch.css) return null;

  /* composeFxCss returns the whole preview style; keep only what differs from the committed style. That is exactly the
     effect's contribution, so the renderer can set these on top of whatever film.html (and any later look edit) says. */
  const before = new Map(declarations(css));
  const set: Record<string, string | null> = {};
  for (const [prop, value] of declarations(patch.css)) {
    if (before.get(prop) !== value) set[prop] = value;
  }
  for (const prop of before.keys()) {
    if (!declarations(patch.css).some(([k]) => k === prop)) set[prop] = null;
  }
  if (!Object.keys(set).length) return null;
  return { clipId: id, set };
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
 */
export function fxCssForFilm(
  film: { tracks: readonly { clips: readonly Record<string, unknown>[] }[] },
): FxCssPatch[] {
  const out: FxCssPatch[] = [];
  for (const track of film.tracks ?? []) {
    for (const row of track.clips ?? []) {
      const clip = row as { id?: string; fx?: unknown; style?: string; src?: string; sound?: boolean };
      const patch = fxPatchOf(clip, clipMediaKind(clip));
      if (patch) out.push(patch);
    }
  }
  return out;
}
