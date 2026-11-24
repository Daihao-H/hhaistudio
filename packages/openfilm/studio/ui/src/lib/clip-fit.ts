/**
 * A video's or still's fit in the canvas, as the inspector's 适应 / 填充 / 拉伸 (object-fit contain / cover / fill).
 *
 * A clip's picture is placed by its `box` (film-doc pictureRect), so a fit is not only a CSS value: picking another
 * mode moves the box too, at the zoom the clip had and about the center it had.
 *
 * - `contain`: the box is the picture's own rect, fitted whole in the canvas (as asset-timeline lands a dropped file);
 * - `cover` / `fill`: the box is the canvas (at that zoom), and CSS makes the picture cover or stretch it — cropping
 *   and stretching a picture inside its box is what `object-fit` is for, and bars or spill would otherwise be part of
 *   the box that fades, crops and masks are measured on.
 *
 * Imported media lands fitted whole, where contain already is its box; picking 填充 then really zooms in until the
 * canvas is covered, and 拉伸 stretches it, instead of leaving the picture as it was.
 *
 * A clip without a box is drawn as the canvas, its picture `object-fit`-ed inside it: the picture's rect is then the
 * mode's own at zoom 1, centered — CSS's contain, cover or fill of the whole canvas.
 */
import type { FilmBox } from './film.ts';

export type FitMode = 'contain' | 'cover' | 'fill';
export type FitSize = { w: number; h: number };

/** The mode a film.html `object-fit` says; anything else (none, CSS's fill on an <img>) is contain, the default. */
export function fitModeOf(value: string | null | undefined): FitMode {
  return value === 'cover' || value === 'fill' ? value : 'contain';
}

/**
 * The rect a clip of a picture `own` px takes on `stage` in `mode`, at zoom 1: `contain` the picture whole, as large
 * as fits; `cover` and `fill` the stage itself (the picture covered or stretched within it by CSS). Null when a size is
 * unknown.
 */
export function fitRectOf(own: FitSize | null | undefined, stage: FitSize, mode: FitMode): FitSize | null {
  if (!(own && own.w > 0 && own.h > 0 && stage.w > 0 && stage.h > 0)) return null;
  if (mode !== 'contain') return { w: stage.w, h: stage.h };
  const k = Math.min(stage.w / own.w, stage.h / own.h);
  return { w: own.w * k, h: own.h * k };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * How big the picture shows in a box `w` × `h` drawn of `own` px in `mode`: whole inside it (`contain`, CSS fitting
 * it), or the box itself (`cover`, `fill`). This is what a zoom is measured on: a box made the canvas with `contain`
 * still shows the picture fitted, not enlarged (after the section's reset, say).
 */
function seenOf(w: number, h: number, own: FitSize, mode: FitMode): FitSize {
  if (mode !== 'contain') return { w, h };
  const k = Math.min(w / own.w, h / own.h);
  return { w: own.w * k, h: own.h * k };
}

/**
 * The box a video or still takes when its fit changes `from` → `to`, from the box it has now (`null`: it has none,
 * and is drawn as the canvas): the new mode's rect at the clip's zoom (how much larger than fitted whole it shows),
 * centered where its box is, its angle kept. Null when the picture's size is not known (the CSS alone then fits it,
 * as before).
 */
export function fitBoxFor(
  own: FitSize | null | undefined,
  stage: FitSize,
  box: FilmBox | null | undefined,
  from: FitMode,
  to: FitMode,
): FilmBox | null {
  const naturalFrom = fitRectOf(own, stage, from);
  const naturalTo = fitRectOf(own, stage, to);
  if (!naturalFrom || !naturalTo || !own) return null;
  /* its box, or without one the canvas with the picture fitted in it by CSS; the box's missing side follows the
     picture's shape, as pictureRect reads it */
  const ratio = own.w / own.h;
  const w0 = box ? box.w ?? (box.h != null ? box.h * ratio : own.w) : naturalFrom.w;
  const h0 = box ? box.h ?? w0 / ratio : naturalFrom.h;
  const cx = box ? (box.x ?? 0) + w0 / 2 : stage.w / 2;
  const cy = box ? (box.y ?? 0) + h0 / 2 : stage.h / 2;
  const seen = seenOf(w0, h0, own, from);
  /* the zoom is the picture's size over what `contain` fits it to; a `cover` or `fill` box that is the canvas (the
     shape those modes make) is measured on the canvas instead, so picking them at zoom 1 is exactly the canvas. A box
     of the picture's own shape under cover or fill (picked before the box moved, or made by hand) is fitted within it
     as contain is: it stays at the zoom it shows. */
  const shaped = Math.abs(w0 / h0 - stage.w / stage.h) < 0.01;
  const base = from === 'contain' || shaped ? naturalFrom : fitRectOf(own, stage, 'contain')!;
  const zoom = clamp(seen.w / base.w, 0.02, 20);
  const w = Math.max(1, Math.round(naturalTo.w * zoom));
  const h = Math.max(1, Math.round(naturalTo.h * zoom));
  /* whole px; an edge within 2 px of the canvas's meets it, so a zoom of 1 is the canvas exactly and rounding never
     leaves a hairline of black (as canvas-fit's fitToCanvas keeps it) */
  const snap = (v: number, edge: number) => (Math.abs(v - edge) <= 2 ? edge : v);
  const x = snap(Math.round(cx - w / 2), 0);
  const y = snap(Math.round(cy - h / 2), 0);
  const out: FilmBox = { x, y, w: snap(x + w, stage.w) - x, h: snap(y + h, stage.h) - y };
  if (box?.r) out.r = box.r;
  return out;
}

/** Whether a box is the whole canvas, unturned: a video or still without a box is drawn there. */
export function boxIsCanvas(box: FilmBox | null | undefined, stage: FitSize): boolean {
  return Boolean(box) && !box!.r && box!.x === 0 && box!.y === 0 && box!.w === stage.w && box!.h === stage.h;
}

/** The box to write in film.html for a fit: none when it is where a clip without one lands (the whole canvas). */
export function writtenFitBox(box: FilmBox | null, stage: FitSize): FilmBox | null {
  return box && !boxIsCanvas(box, stage) ? box : null;
}
