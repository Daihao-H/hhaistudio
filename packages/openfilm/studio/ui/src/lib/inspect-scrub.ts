/**
 * How the inspector's number fields move: a drag on the number (sideways or up and down), a wheel turn, the + / −
 * buttons, ↑↓, and — with Alt — a press that puts the value back to its default.
 *
 * The wheel only turns over a field that has the keyboard focus (an unfocused field leaves the panel's scrolling
 * alone). ↑↓ and the buttons only work on a field already in hand. A left drag needs no modifier since 2026-12-23:
 * it used to need Alt, which made the number look read-only whenever the person forgot the key.
 *
 * The step is the field's own; Shift is ten times coarser — the same rule as the arrow keys. Alt is ten times finer,
 * so a coarse field can still be nudged by one.
 */

const PX_PER_STEP = 6;

export function snapToStep(value: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(value)) return value;
  const ticks = Math.round(value / step);
  const decimals = step >= 1 ? 2 : Math.min(4, (String(step).split('.')[1] ?? '00').length);
  return Number((ticks * step).toFixed(decimals));
}

export function scrubFromDrag(
  start: number,
  dx: number,
  step: number,
  mods?: { shift?: boolean; alt?: boolean },
): number {
  const stride = mods?.shift ? step * 10 : mods?.alt ? step / 10 : step;
  const unit = stride > 0 ? stride : step;
  return snapToStep(start + (dx / PX_PER_STEP) * unit, unit);
}

/**
 * A drag's travel, as the steps it means: right and up raise the value, left and down lower it. Either axis alone is
 * enough (the person asked for 上下左右 both), and one diagonal move does not count twice.
 */
export function dragTravel(dx: number, dy: number): number {
  return dx - dy;
}

/** The same, straight to a value: `scrubFromDrag` on the travel of a two-axis drag. */
export function scrubFromMove(
  start: number,
  dx: number,
  dy: number,
  step: number,
  mods?: { shift?: boolean; alt?: boolean },
): number {
  return scrubFromDrag(start, dragTravel(dx, dy), step, mods);
}

/**
 * Whether a press on a field begins a drag: the left button, with or without Alt. Alt no longer gates the drag — it
 * only makes it finer while the press travels, and puts the default back when the press ends without travelling.
 */
export function pressDrags(e: { button: number; altKey?: boolean }): boolean {
  return e.button === 0;
}

/** Whether a press that ended without travelling is the Alt-shortcut for "back to the default it started with". */
export function pressResets(e: { altKey?: boolean }): boolean {
  return Boolean(e.altKey);
}


/** A wheel event's travel in pixels, however the platform counted it (a line is 16px, a page 400px). */
export function wheelPixels(e: { deltaY: number; deltaMode?: number }): number {
  const mode = e.deltaMode ?? 0;
  return mode === 1 ? e.deltaY * 16 : mode === 2 ? e.deltaY * 400 : e.deltaY;
}

/**
 * What a wheel turn over a number field moves it by — or `null`: the turn is not the field's, so it must not be
 * prevented either, and the panel under it scrolls as usual. Only a field with the keyboard focus takes the wheel.
 */
export function wheelAdjust(focused: boolean, dy: number, step: number, mods?: { shift?: boolean }): number | null {
  if (!focused || !dy) return null;
  return (dy < 0 ? 1 : -1) * step * (mods?.shift ? 10 : 1);
}

/** A press of + or −: the value one step on (a field over several things moves each by itself, see `bump`). */
export function bumpValue(value: number | undefined, by: number): number {
  return (value ?? 0) + by;
}
