/**
 * M4-2: layers aligned and distributed — to the frame, to the selection, to the object in hand.
 *
 * **What is aligned to what.** Three references, and the person picks one:
 *   - the **frame**: the stage the layers are drawn on;
 *   - the **selection**: the box around everything that is selected;
 *   - the **primary object**: the one that is in hand — the layer the panel shows.
 *
 * **The primary object rule**: the primary object is the one the panel is in hand, and the caller says which that
 * is. When nobody says, the **first** of the selected layers is the primary — the scene's own order is the order
 * things are drawn in, so the first is the one at the back. The rule is here, in one place, so the panel, the
 * context menu and an agent all pick the same one.
 *
 * **Distributing**: the even spacing between the layers, the first and the last staying where they are. Three
 * layers or more: with two there is nothing to space out.
 *
 * The result is a set of **operations**, not a picture: the layers of a page clip live in that clip's `overrides`,
 * and the app's undo works on operations (one write, one undo step).
 *
 * Pure: no DOM, no React.
 */
import type { Op } from '../../api.ts';
import { nextOverrides } from '../film-overrides.ts';
import type { FilmOverride } from '../film.ts';
import type { GraphicTarget } from './scene.ts';

/** A layer's box on the stage, in stage px. */
export interface LayerBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One layer to align: where it is on the stage, and where it stands now. */
export interface AlignItem {
  /** The layer's own address in the scene. */
  id: string;
  /** Where the layer is on the stage right now, in stage px. */
  box: LayerBox;
  /** Where the layer is written to, in the page (the `t` of its override). */
  target?: GraphicTarget;
  /** The layer's own offset in the page, when it has one. */
  offset?: [number, number];
}

/** The edges and the middles a layer can be aligned by. */
export type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

/** Every edge a layer can be aligned by. */
export const ALIGN_EDGES: readonly AlignEdge[] = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'];

/** What the alignment is measured against. */
export type AlignReference = 'frame' | 'selection' | 'primary';

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The box around everything selected: where the selection starts and how big it is.
 * Null when nothing is selected (there is no box to align to).
 */
export function boundsOf(items: readonly AlignItem[]): LayerBox | null {
  if (!items.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const item of items) {
    const { x, y, w, h } = item.box;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + w);
    y1 = Math.max(y1, y + h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The primary object: the one that is in hand.
 *
 * **The rule**: the caller names the layer it is in hand; when nobody names one, the **first** of the selected
 * layers is the primary (the scene's order is the order things are drawn in, so the first is the one at the back).
 */
export function primaryOf(items: readonly AlignItem[], primaryId?: string): AlignItem | null {
  if (!items.length) return null;
  if (primaryId != null) {
    const named = items.find((item) => item.id === primaryId);
    if (named) return named;
  }
  return items[0]!;
}

/** The box an alignment is measured against. */
export function referenceBox(
  items: readonly AlignItem[],
  reference: AlignReference,
  frame: LayerBox,
  primaryId?: string,
): LayerBox | null {
  if (reference === 'frame') return frame;
  if (reference === 'selection') return boundsOf(items);
  const primary = primaryOf(items, primaryId);
  return primary ? primary.box : null;
}

/** Where an edge of a box is, along one axis. */
const edgeOf = (box: LayerBox, edge: AlignEdge): number => {
  switch (edge) {
    case 'left': return box.x;
    case 'hcenter': return box.x + box.w / 2;
    case 'right': return box.x + box.w;
    case 'top': return box.y;
    case 'vcenter': return box.y + box.h / 2;
    default: return box.y + box.h;
  }
};

/** The axis an edge moves a layer along. */
const axisOf = (edge: AlignEdge): 'x' | 'y' => (edge === 'left' || edge === 'hcenter' || edge === 'right' ? 'x' : 'y');

/**
 * The layers' new offsets, aligned by that edge to that reference.
 *
 * A layer moves by as much as its box moves: the offset written to the page is the layer's own place in it, so the
 * two move together. Nothing is written for a layer that does not move.
 */
export function alignItems(
  items: readonly AlignItem[],
  edge: AlignEdge,
  reference: AlignReference,
  frame: LayerBox,
  primaryId?: string,
): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  const box = referenceBox(items, reference, frame, primaryId);
  if (!box) return out;
  const axis = axisOf(edge);
  for (const item of items) {
    const from = edgeOf(item.box, edge);
    const to = edgeOf(box, edge);
    const delta = to - from;
    if (!delta) continue;
    const offset = item.offset ?? [0, 0];
    out[item.id] = axis === 'x'
      ? [round(offset[0] + delta), offset[1]]
      : [offset[0], round(offset[1] + delta)];
  }
  return out;
}

/**
 * The layers' new offsets, spread evenly along one axis: the same gap between each and the next, the first and the
 * last staying where they are.
 *
 * Fewer than three layers: nothing to space out, so nothing moves.
 */
export function distributeItems(
  items: readonly AlignItem[],
  axis: 'x' | 'y',
): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  if (items.length < 3) return out;
  const size = (item: AlignItem) => (axis === 'x' ? item.box.w : item.box.h);
  const at = (item: AlignItem) => (axis === 'x' ? item.box.x : item.box.y);
  const sorted = [...items].sort((a, b) => at(a) - at(b));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const span = at(last) + size(last) - at(first);
  const used = sorted.reduce((sum, item) => sum + size(item), 0);
  const gap = (span - used) / (sorted.length - 1);
  let cursor = at(first);
  for (const item of sorted) {
    const delta = cursor - at(item);
    cursor += size(item) + gap;
    if (!delta) continue;
    const offset = item.offset ?? [0, 0];
    out[item.id] = axis === 'x'
      ? [round(offset[0] + delta), offset[1]]
      : [offset[0], round(offset[1] + delta)];
  }
  return out;
}

/** What an alignment or a distribution asks for. */
export interface AlignRequest {
  /** The film.html clip the layers live in. */
  clip: string;
  /**
   * That clip's `overrides` now.
   *
   * **It is not optional**: the whole change is written as one `overrides` property of the clip, so the list that is
   * there now is what the change is made on — a list that is not known cannot be changed without losing the parts of
   * it that are not about these layers.
   */
  overrides: readonly FilmOverride[];
  /** The layers to move. */
  items: readonly AlignItem[];
  /** The edge to align by. */
  edge?: AlignEdge;
  /** The axis to spread along. */
  axis?: 'x' | 'y';
  /** What the alignment is measured against. */
  reference?: AlignReference;
  /** The stage the layers are drawn on. */
  frame: LayerBox;
  /** The layer that is in hand (the primary object). */
  primaryId?: string;
}

/**
 * The operations that align or spread the layers — one write, one undo step.
 *
 * The layers of a page clip live in that clip's `overrides`, so the whole change is one property of one clip: the
 * app's undo puts the old list back by itself, and the change is one step in the history.
 */
export function alignOps(request: AlignRequest): Op[] {
  const offsets = request.axis
    ? distributeItems(request.items, request.axis)
    : alignItems(request.items, request.edge ?? 'left', request.reference ?? 'selection', request.frame, request.primaryId);
  if (!Object.keys(offsets).length) return [];
  /* the list the change is made on has to be there: without it the write would drop every other patch of the clip */
  if (!Array.isArray(request.overrides)) return [];
  let overrides: readonly FilmOverride[] = request.overrides;
  for (const item of request.items) {
    const offset = offsets[item.id];
    if (!offset) continue;
    const target = item.target ?? { at: item.id };
    const next = nextOverrides(overrides, target, { t: offset });
    overrides = next ?? [];
  }
  return [{ op: 'props', edits: [{ clip: request.clip, prop: 'overrides', value: overrides as unknown as Record<string, unknown> }] }];
}
