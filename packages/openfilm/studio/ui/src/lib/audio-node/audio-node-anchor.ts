/**
 * Where the floating toolbar goes for a clip, as a pure function of the clip's box, the viewport and the
 * toolbar's own size — so the rules can be checked without a browser (SPEC §2.2, §5).
 *
 * Above the clip and centred on it by default; below it when there is not enough room above; never past the
 * viewport's edge, and when it had to be moved sideways the little arrow is left out rather than pointing at
 * the wrong place. A clip too narrow to aim at is not chased: the toolbar stays centred where it can fit.
 */

/** The parts of a DOMRect the placement needs. */
export interface AnchorBox {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
}

export interface ToolbarPlacement {
  /** Fixed-position left and top, in viewport pixels. */
  left: number;
  top: number;
  placement: 'top' | 'bottom';
  /** Where the arrow points, in pixels from the toolbar's left edge; null when there is none. */
  arrowX: number | null;
}

/** The gap between the toolbar and the clip (SPEC §2.2). */
export const TOOLBAR_GAP = 8;
/** The room kept free at the viewport's sides. */
export const TOOLBAR_SAFE = 12;
/** The room a toolbar needs above the clip before it is flipped below: its own height and a margin. */
export const TOOLBAR_TOP_MARGIN = 16;
/** A clip narrower than this is not aimed at: the toolbar is centred and the arrow hidden (SPEC §5). */
export const NARROW_CLIP = 24;

export function boxOf(rect: Pick<DOMRect, 'top' | 'left' | 'width' | 'height' | 'bottom' | 'right'>): AnchorBox {
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height, bottom: rect.bottom, right: rect.right };
}

/**
 * The toolbar's position for a clip.
 *
 * `viewport` is what the toolbar must stay inside — the window by default. `size` is the toolbar's measured
 * width and height.
 */
export function toolbarPlacement(
  anchor: AnchorBox, viewport: { width: number; height: number }, size: { width: number; height: number },
): ToolbarPlacement {
  const room = viewport.width - TOOLBAR_SAFE * 2;
  /* a toolbar wider than the room it has is not placed at all: it would not fit in either */
  const width = Math.min(size.width, Math.max(0, room));
  const centre = anchor.left + anchor.width / 2;
  const wanted = centre - width / 2;
  const lowest = Math.max(TOOLBAR_SAFE, viewport.width - TOOLBAR_SAFE - width);
  const left = Math.min(Math.max(wanted, TOOLBAR_SAFE), lowest);

  const fitsAbove = anchor.top - TOOLBAR_GAP - size.height >= TOOLBAR_TOP_MARGIN;
  const placement = fitsAbove ? 'top' : 'bottom';
  const top = fitsAbove ? anchor.top - TOOLBAR_GAP - size.height : anchor.bottom + TOOLBAR_GAP;

  /* the arrow aims at the clip only when the toolbar really is centred on it, and only for a clip wide enough */
  const centred = Math.abs(left - wanted) < 0.5;
  const arrowX = centred && anchor.width >= NARROW_CLIP && width === size.width ? centre - left : null;

  return { left, top, placement, arrowX };
}

/** Whether the clip is still worth showing a toolbar for: any part of it is inside the area it scrolls in. */
export function anchorInView(anchor: AnchorBox, view: AnchorBox): boolean {
  return anchor.bottom > view.top && anchor.top < view.bottom && anchor.right > view.left && anchor.left < view.right;
}

/**
 * Whether the toolbar folds its last three buttons away (SPEC §5: 窗口宽度不足 → 折叠为"前 4 项 + ⋯ 收纳后 3 项").
 * The fold is decided by the room there is, not by the window's width alone, so a toolbar beside a wide side
 * panel folds when the panel takes the room.
 */
export function toolbarFolds(available: number, fullWidth: number): boolean {
  return available < fullWidth;
}
