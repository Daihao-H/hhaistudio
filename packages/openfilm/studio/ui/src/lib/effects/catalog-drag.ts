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
 */
export const FX_EFFECT_DRAG_TYPE = 'application/x-hhaistudio-effect';

/** The payload: which effect, and where it came from (a badge or preset source may join `catalog` later). */
export interface EffectDragPayload {
  effectId: string;
  source: 'catalog';
}

/**
 * Where an effect can be let go. A point in a chain inserts at that index (`addEffectAt`); a clip appends to the end of
 * that clip's chain (`addEffect`). Both re-check `canAddEffectTo` before writing.
 */
export type EffectDropTarget =
  | { kind: 'chain-slot'; loc: string; index: number }
  | { kind: 'clip'; loc: string };

/** The payload of the drag in progress, or null. */
let liveEffectDrag: EffectDragPayload | null = null;

/** The drag in progress; what a `dragover` handler may read while the browser hides the data transfer's own. */
export function peekEffectDrag(): EffectDragPayload | null {
  return liveEffectDrag;
}

/** Forget the drag in progress (after a drop, or on `dragend`). */
export function clearEffectDrag(): void {
  liveEffectDrag = null;
}

/** Serialise a payload for the data transfer. */
export function encodeEffectDrag(payload: EffectDragPayload): string {
  return JSON.stringify({ effectId: payload.effectId, source: payload.source });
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
