/**
 * M4-3: the rules that keep a layer where it belongs — pinned to another layer, pinned to the clip's time.
 *
 * **Pinned to a layer.** A layer that names the layer it is pinned to keeps its relation to it: the edges it names
 * follow when that layer moves or is made bigger, the edges it does not name stay where they are. The parent may be
 * a layer of the same scene (a card with a caption on it) — the parent moves, the child follows.
 *
 * **Pinned to the clip's time.** A layer that is pinned to the clip's time keeps its own place in the **source**:
 * when the clip is trimmed at its head, the layer moves with the source, not with the clip's start.
 *
 * **No loops, no drift.** A layer may only be pinned to a layer that is not pinned back to it: a cycle is reported,
 * not followed (a cycle would ask each layer to follow the other forever). And the answer does not drift: resolving
 * the same change twice gives the same boxes.
 *
 * Pure: no DOM, no React.
 */
import type { GraphicResponsive, PinEdge } from './scene.ts';
import type { LayerBox } from './align.ts';

/** One layer that can be pinned to another. */
export interface ResponsiveLayer {
  /** The layer's own address in the scene. */
  id: string;
  /** Where the layer is now, in stage px. */
  box: LayerBox;
  /** The layer's own rules. */
  responsive?: GraphicResponsive;
}

/** What a layer's box was, and what it is now. */
export interface ResponsiveChange {
  /** The box before the change. */
  before: LayerBox;
  /** The box after the change. */
  after: LayerBox;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** The edges of a box, as the numbers a pin is measured by. */
const edgesOf = (box: LayerBox) => ({
  left: box.x,
  right: box.x + box.w,
  centerX: box.x + box.w / 2,
  top: box.y,
  bottom: box.y + box.h,
  centerY: box.y + box.h / 2,
});

/**
 * The layers in the order they can be resolved: a layer comes after the layer it is pinned to.
 *
 * **A cycle is reported, not followed.** A layer pinned to a layer that is pinned back to it would ask each to follow
 * the other forever; the layers in such a cycle keep the boxes they have, and the cycle is named.
 */
export function pinOrder(layers: readonly ResponsiveLayer[]): { order: string[]; cycles: string[][] } {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const parentOf = (id: string): string | null => {
    const parent = byId.get(id)?.responsive?.pinToLayerId;
    return parent && byId.has(parent) ? parent : null;
  };
  const order: string[] = [];
  const done = new Set<string>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];
  const walk = (id: string) => {
    if (done.has(id)) return;
    if (onStack.has(id)) {
      const at = stack.indexOf(id);
      if (at >= 0) cycles.push(stack.slice(at));
      return;
    }
    stack.push(id);
    onStack.add(id);
    const parent = parentOf(id);
    if (parent) walk(parent);
    stack.pop();
    onStack.delete(id);
    done.add(id);
    order.push(id);
  };
  for (const layer of layers) walk(layer.id);
  return { order, cycles };
}

/**
 * The boxes of the layers after a change: the layers that moved have their new box, and the layers pinned to them
 * follow.
 *
 * A layer pinned on **both** sides of an axis is stretched with the layer it is pinned to (its edges stay put); a
 * layer pinned on one side only moves with it; a layer pinned on neither side of that axis stays where it is.
 *
 * **A cycle is reported, not followed**: the layers in it keep the boxes they have (a change to one of them is still
 * that change, and nothing else), so nobody is moved twice and nothing drifts.
 */
export function resolveResponsive(
  layers: readonly ResponsiveLayer[],
  changes: Readonly<Record<string, ResponsiveChange>>,
): Record<string, LayerBox> {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const boxes: Record<string, LayerBox> = {};
  for (const layer of layers) boxes[layer.id] = { ...layer.box };
  for (const [id, change] of Object.entries(changes)) {
    if (byId.has(id)) boxes[id] = { ...change.after };
  }
  const { order, cycles } = pinOrder(layers);
  /* a cycle is **reported, not followed**: the layers in it keep the boxes they have, so nobody is moved twice */
  const inCycle = new Set(cycles.flat());
  for (const id of order) {
    if (inCycle.has(id)) continue;
    const layer = byId.get(id);
    const rules = layer?.responsive;
    const parentId = rules?.pinToLayerId;
    if (!layer || !rules || !parentId || !rules.pinEdges.length) continue;
    const parent = byId.get(parentId);
    if (!parent) continue;
    const parentBefore = changes[parentId]?.before ?? parent.box;
    const parentAfter = boxes[parentId];
    if (!parentAfter) continue;
    const before = edgesOf(parentBefore);
    const after = edgesOf(parentAfter);
    const edges = rules.pinEdges;
    const box = { ...boxes[id]! };
    const pins = (side: 'left' | 'right') => edges.includes(side);
    const pinnedX = pins('left') || pins('right') || edges.includes('center');
    if (pinnedX) {
      if (pins('left') && pins('right')) {
        /* both edges are pinned: the layer is stretched with the one it is pinned to */
        const gapLeft = box.x - before.left;
        const gapRight = before.right - (box.x + box.w);
        box.x = round(after.left + gapLeft);
        box.w = round(after.right - gapRight - box.x);
      } else if (pins('left')) {
        box.x = round(box.x + (after.left - before.left));
      } else if (pins('right')) {
        box.x = round(box.x + (after.right - before.right));
      } else {
        box.x = round(box.x + (after.centerX - before.centerX));
      }
    }
    const pinnedY = edges.includes('top') || edges.includes('bottom') || edges.includes('center');
    if (pinnedY) {
      if (edges.includes('top') && edges.includes('bottom')) {
        const gapTop = box.y - before.top;
        const gapBottom = before.bottom - (box.y + box.h);
        box.y = round(after.top + gapTop);
        box.h = round(after.bottom - gapBottom - box.y);
      } else if (edges.includes('top')) {
        box.y = round(box.y + (after.top - before.top));
      } else if (edges.includes('bottom')) {
        box.y = round(box.y + (after.bottom - before.bottom));
      } else {
        box.y = round(box.y + (after.centerY - before.centerY));
      }
    }
    boxes[id] = box;
  }
  return boxes;
}

/**
 * What a trim of the clip's head does to the layers pinned to the clip's time.
 *
 * **The layer keeps its own place in the source.** `headShiftMs` is how much the clip's in-point moved (later is
 * positive); a layer that sat at the clip's own second 2 sits at 1.5 s of the clip's own time once the head has
 * moved 0.5 s later — the source did not move, the clip's start did.
 *
 * A layer that is not pinned to the clip's time is not in the answer: it keeps its own place in the clip.
 */
export function clipTrimShift(
  layers: readonly ResponsiveLayer[],
  headShiftMs: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Number.isFinite(headShiftMs) || !headShiftMs) return out;
  for (const layer of layers) {
    if (!layer.responsive?.pinToClipTime) continue;
    const at = layer.responsive.clipTimeMs ?? 0;
    out[layer.id] = round(at - headShiftMs);
  }
  return out;
}

/** The edges a layer may be pinned by. */
export const PIN_EDGES: readonly PinEdge[] = ['top', 'right', 'bottom', 'left', 'center'];
