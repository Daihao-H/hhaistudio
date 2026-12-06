/**
 * An effect dragged out of the catalogue, while it is being dragged.
 *
 * The payload travels under a MIME type of our own rather than `text/plain`, so a drop target can tell "add this
 * effect" apart from text dragged in from elsewhere; `text/plain` carries the bare effect id as well, so dropping into
 * another app still means something.
 *
 * While a drag passes over a target the browser hides the data (protected mode: types only), yet the target needs to
 * know which effect is coming in order to highlight or refuse. So the payload being dragged is also kept here
 * (`peekEffectDrag`), exactly as `lib/resource-drag.ts` does for project files; the drop itself still reads the data
 * (`readEffectDrag`, which falls back to the live payload for browsers that hand out nothing).
 *
 * Catalogue card: on `dragstart` call `setEffectDragData(e.dataTransfer, { effectId, source: 'catalog' })`, on
 * `dragend` call `clearEffectDrag()`.
 *
 * A **transition** card (M2-6) travels under its own MIME type and payload (`TransitionDragPayload`), because a
 * transition is not added to a clip's chain: it is placed at a cut. The two drags are exclusive — starting one forgets
 * the other — and `dropTargetAccepts` says which target takes which card, so no drop can put a transition in a chain.
 */
import { CUT_TRANSITION_KINDS, transitionEntryIdOf } from './catalog.ts';
import type { TransitionKind } from '../transitions.ts';

export const FX_EFFECT_DRAG_TYPE = 'application/x-hhaistudio-effect';
/**
 * The MIME type a **transition** card travels under (M2-6). A transition is not added to a clip's chain: it is placed
 * at a cut, so it carries its own payload and its own type — a drop target can tell the two apart before it reads
 * anything, and an effect can never be mistaken for a transition.
 */
export const FX_TRANSITION_DRAG_TYPE = 'application/x-hhaistudio-transition';

/** The payload: which effect, and where it came from (a badge or preset source may join `catalog` later). */
export interface EffectDragPayload {
  effectId: string;
  source: 'catalog';
}

/** The payload of a transition card: the kind to place at the cut, and where the drag started. */
export interface TransitionDragPayload {
  /** The card's id (`transition.dissolve`), the same id favorites, recents and bins store. */
  transitionId: string;
  /** The model's kind (`lib/transitions`' `TransitionKind`). */
  kind: TransitionKind;
  source: 'catalog';
}

/**
 * Where a thing can be let go. A point in a chain inserts at that index (`addEffectAt`); a clip appends to the end of
 * that clip's chain (`addEffect`); an edit point puts a transition on that cut (`onTransition`, M2-3's write path).
 */
export type EffectDropTarget =
  | { kind: 'chain-slot'; loc: string; index: number }
  | { kind: 'clip'; loc: string }
  | { kind: 'edit-point'; loc: string; atMs: number };

/**
 * Either kind of card, once it is in flight: what the target rules below are written against. `card` is the
 * discriminator (a transition's own payload already has a `kind`: the transition kind).
 */
export type CatalogDragPayload =
  | ({ card: 'effect' } & EffectDragPayload)
  | ({ card: 'transition' } & TransitionDragPayload);

/**
 * Whether this target takes this card. An effect goes on a clip or into its chain and nowhere near a cut; a transition
 * goes on a cut and nowhere else. Written once so the panel, the chain's insertion lines and the timeline all agree.
 */
export function dropTargetAccepts(payload: CatalogDragPayload, target: EffectDropTarget): boolean {
  return payload.card === 'transition' ? target.kind === 'edit-point' : target.kind !== 'edit-point';
}

/**
 * Why a target refuses a card, as the i18n key of the line the target shows (the chain's red note, the timeline's
 * forbidden chip). Null when the target takes it.
 */
export function dropRefusalKeyOf(payload: CatalogDragPayload, target: EffectDropTarget): string | null {
  if (dropTargetAccepts(payload, target)) return null;
  return payload.card === 'transition' ? 'effects.catalog.drop.clipOnly' : 'effects.catalog.drop.editPointOnly';
}

/** The payload of the drag in progress, or null. */
let liveEffectDrag: EffectDragPayload | null = null;

/** The transition payload of the drag in progress, or null. One drag at a time: starting one forgets the other. */
let liveTransitionDrag: TransitionDragPayload | null = null;

/** The drag in progress; what a `dragover` handler may read while the browser hides the data transfer's own. */
export function peekEffectDrag(): EffectDragPayload | null {
  return liveEffectDrag;
}

/** The transition drag in progress, for a `dragover` handler that may not read the data. */
export function peekTransitionDrag(): TransitionDragPayload | null {
  return liveTransitionDrag;
}

/** Forget the drag in progress (after a drop, or on `dragend`). */
export function clearEffectDrag(): void {
  liveEffectDrag = null;
}

/** Forget the transition drag in progress. */
export function clearTransitionDrag(): void {
  liveTransitionDrag = null;
}

/** Forget whichever card is in flight: a card's `dragend` runs once and does not know what it was. */
export function clearCatalogDrag(): void {
  liveEffectDrag = null;
  liveTransitionDrag = null;
}

/** Serialise a payload for the data transfer. */
export function encodeEffectDrag(payload: EffectDragPayload): string {
  return JSON.stringify({ effectId: payload.effectId, source: payload.source });
}

/** Serialise a transition payload for the data transfer. */
export function encodeTransitionDrag(payload: TransitionDragPayload): string {
  return JSON.stringify({ transitionId: payload.transitionId, kind: payload.kind, source: payload.source });
}

/**
 * Read a payload back. Anything that is not our own JSON with a non-empty effect id and a known source is rejected with
 * null — a foreign drag must never be mistaken for an effect.
 */
export function decodeEffectDrag(raw: string | null | undefined): EffectDragPayload | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { effectId, source } = parsed as { effectId?: unknown; source?: unknown };
  if (typeof effectId !== 'string' || effectId.trim().length === 0) return null;
  if (source !== 'catalog') return null;
  return { effectId, source };
}

/**
 * Put a payload on the data transfer and remember it as the drag in progress. A payload without a usable id is ignored
 * (nothing is remembered, nothing is written), so a broken card cannot start a drag that lands nowhere.
 */
export function setEffectDragData(data: Pick<DataTransfer, 'setData'>, payload: EffectDragPayload): void {
  if (!payload || typeof payload.effectId !== 'string' || payload.effectId.trim().length === 0) return;
  const item: EffectDragPayload = { effectId: payload.effectId, source: payload.source };
  /* one drag at a time: a transition left over from a previous drag must not answer this one */
  liveTransitionDrag = null;
  liveEffectDrag = item;
  data.setData(FX_EFFECT_DRAG_TYPE, encodeEffectDrag(item));
  data.setData('text/plain', item.effectId);
}

/**
 * Read the payload of a drop: our MIME type first, then the live payload kept for `dragover`-style reads. Null when the
 * drag is not an effect at all.
 */
export function readEffectDrag(data: Pick<DataTransfer, 'getData'>): EffectDragPayload | null {
  let raw: string | null = null;
  try {
    raw = data.getData(FX_EFFECT_DRAG_TYPE);
  } catch {
    raw = null;
  }
  return decodeEffectDrag(raw) ?? peekEffectDrag();
}

/** Whether a drag passing over a target carries an effect (`types` is readable while the data itself is not). */
export function acceptsEffectDrag(data: Pick<DataTransfer, 'types'> | null | undefined): boolean {
  if (!data || !data.types) return false;
  const types = Array.from(data.types as readonly string[]);
  return types.includes(FX_EFFECT_DRAG_TYPE);
}

/**
 * Read a transition payload back. Anything that is not our own JSON with a known kind and a matching card id is
 * rejected with null: a transition card whose id and kind disagree would put a transition nobody asked for on a cut.
 */
export function decodeTransitionDrag(raw: string | null | undefined): TransitionDragPayload | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { transitionId, kind, source } = parsed as { transitionId?: unknown; kind?: unknown; source?: unknown };
  if (source !== 'catalog') return null;
  if (typeof kind !== 'string' || !(CUT_TRANSITION_KINDS as readonly string[]).includes(kind)) return null;
  if (typeof transitionId !== 'string' || transitionId.trim().length === 0) return null;
  /* the id and the kind have to agree: `transition.dissolve` may not carry `kind: 'dip-black'` */
  if (transitionId !== transitionEntryIdOf(kind as TransitionKind)) return null;
  return { transitionId, kind: kind as TransitionKind, source };
}

/**
 * Put a transition payload on the data transfer and remember it as the drag in progress. A card whose id and kind
 * disagree is ignored, as a broken effect payload is.
 */
export function setTransitionDragData(data: Pick<DataTransfer, 'setData'>, payload: TransitionDragPayload): void {
  if (!payload) return;
  const item: TransitionDragPayload | null = decodeTransitionDrag(encodeTransitionDrag(payload));
  if (!item) return;
  liveEffectDrag = null;
  liveTransitionDrag = item;
  data.setData(FX_TRANSITION_DRAG_TYPE, encodeTransitionDrag(item));
  data.setData('text/plain', item.transitionId);
}

/**
 * Read the payload of a drop of a transition: our MIME type first, then the live payload kept for `dragover`-style
 * reads. Null when the drag is not a transition at all.
 */
export function readTransitionDrag(data: Pick<DataTransfer, 'getData'>): TransitionDragPayload | null {
  let raw: string | null = null;
  try {
    raw = data.getData(FX_TRANSITION_DRAG_TYPE);
  } catch {
    raw = null;
  }
  return decodeTransitionDrag(raw) ?? peekTransitionDrag();
}

/** Whether a drag passing over a target carries a transition. */
export function acceptsTransitionDrag(data: Pick<DataTransfer, 'types'> | null | undefined): boolean {
  if (!data || !data.types) return false;
  const types = Array.from(data.types as readonly string[]);
  return types.includes(FX_TRANSITION_DRAG_TYPE);
}

/**
 * The card in flight, whichever it is: what a target that takes both (the timeline's clips and its cuts) reads to
 * decide, before it reads the data itself.
 */
export function peekCatalogDrag(): CatalogDragPayload | null {
  if (liveTransitionDrag) return { card: 'transition', ...liveTransitionDrag };
  if (liveEffectDrag) return { card: 'effect', ...liveEffectDrag };
  return null;
}
