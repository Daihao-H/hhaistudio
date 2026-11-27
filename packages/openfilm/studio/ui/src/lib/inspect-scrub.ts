/**
 * How the inspector's number fields move: a sideways drag of the mark, a wheel turn, the + / − buttons.
 *
 * Two of the three are gated, so that passing over a field cannot change a film by accident:
 * a drag moves a value only while Alt is held (a plain press is the browser's: focus, caret, selecting text), and the
 * wheel only over a field that has the keyboard focus (an unfocused field leaves the panel's scrolling alone).
 * ↑↓ and the buttons have no gate — they only work on a field already in hand.
 *
 * The step is the field's own; Shift is ten times coarser — the same rule as the arrow keys.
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
 * Whether a press on a field's mark begins a sideways drag: only the left button with Alt held. Without it the press
 * is left to the browser — the field takes the focus and selects what is in it, and a drag selects text as usual.
 */
export function pressDrags(e: { button: number; altKey: boolean }): boolean {
  return e.button === 0 && e.altKey;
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
