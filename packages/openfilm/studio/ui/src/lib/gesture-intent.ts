/**
 * Which gesture a press on the timeline is — the one place the rules are written, before anything acts on them.
 *
 * Shift opens the clip disc now, and ⌘/Ctrl keeps the old add-or-take-away as the escape hatch. What separates the
 * gestures is not the modifier but **what the press landed on** and **whether it turned into a drag**:
 *
 *   · a clip's body, ⇧, released without moving  → the clip disc (T-04)
 *   · a clip's body, ⇧, moved                    → the ordinary move drag (copy / swap modifiers and all)
 *   · a clip's body, ⌘/Ctrl (with or without ⇧)  → add or take away from the selection (the old ⇧-click)
 *   · empty track space, Ctrl                     → an SFX/range marquee, and Ctrl+click its free search
 *   · empty track space, Shift+L                  → the same SFX/range marquee (an alternate chord)
 *   · empty track space, ⇧ or ⌘                   → add to the selection with a marquee (unchanged)
 *   · empty track space, no modifier              → drag boxes a selection; a click seeks
 *   · a handle (trim / speed / fade / volume)     → that handle, with or without modifiers (unchanged)
 *   · a curve control point or the curve overlay  → the curve (unchanged: the overlay stops these presses itself)
 *
 * Pure on purpose: the timeline draws no test, so the rules that decide between the gestures must be readable and
 * testable without a browser. The DOM adapter is `clipHitOf` below — it takes what `closest()` found, never an event.
 *
 * Two invariants the caller must keep (T-01 audit, `:3759`):
 *   1. an intent that acts on the press itself (`disc`, `select-toggle`) must `return` before `drag.start`, or a
 *      zero-pixel drag collapses the selection (Timeline `:3783` collapseIfClick);
 *   2. ⇧ is decided before ⌘/Ctrl, so Ctrl+⇧ on a clip is the disc — and on a locked row it falls to the old
 *      toggle, which is what still lets a person select there.
 */

import type { TimelineTool } from './timeline/tools.ts';

/**
 * The tool a timeline press is read under. `TimelineTool` is the one truth (lib/timeline/tools); `split` stays as the
 * old spelling of `razor` for callers that still use it. This file imports no JSX.
 */
export type GestureMode = TimelineTool | 'split';

/** Which hit domain a press is in. The preview picture is `stage`; the timeline proper is `timeline`. */
export type GestureDomain = 'timeline' | 'stage';

/**
 * What the press landed on, as a fact — not what it should do.
 *
 * `clip-body` is the clip's own rectangle **minus** everything that handles its own presses: the handles and the curve
 * overlay stop propagation in their own `onPointerDown`, so the clip's handler only ever sees the body.
 */
export type GestureHit =
  | 'clip-body'
  | 'clip-trim'
  | 'clip-speed'
  | 'clip-fade'
  | 'clip-volume'
  | 'curve-point'
  | 'curve-body'
  | 'playhead'
  | 'ruler'
  | 'lane-empty'
  | 'head'
  | 'stage-surface'
  | 'stage-layer'
  | 'outside';

export interface GestureMods {
  /** The platform's "reference" key: ⌘ on a Mac, Ctrl elsewhere (Timeline's `referKeyHeld`). */
  mod: boolean;
  shift: boolean;
  alt: boolean;
  /** Literal Ctrl and ⌘: the SFX marquee reads Ctrl itself (Ctrl, not ⌘, boxes a sound range on both platforms). */
  ctrl: boolean;
  meta: boolean;
}

export interface GestureInput {
  domain: GestureDomain;
  hit: GestureHit;
  mods: GestureMods;
  button: 0 | 1 | 2;
  mode: GestureMode;
  /**
   * The pressed clip and its track can be changed: not on a locked track, and the editor can write (onEditOps /
   * onEditBlocks). False keeps the old ⌘/Ctrl-click behaviour — add or take away from the selection, no disc.
   */
  clipEditable: boolean;
  /** The host offers the SFX marquee (Timeline's `onSfxMarquee`). */
  sfxMarquee: boolean;
  /** Shift+L is being held (Timeline tracks it across the mouse press). */
  sfxKey?: boolean;
  /** Past the drag threshold already (`DRAG_THRESHOLD_PX`). Always false for a press. */
  moved: boolean;
  /** The pressed clip is in the selection now (the old ⌘/Ctrl-click toggled it off). */
  inSelection: boolean;
}

/**
 * What the press is.
 *
 * `sfx-marquee` covers both Ctrl gestures on empty space: a drag boxes a span, a click without dragging asks for the
 * free search (`startMarquee`'s own `sfxMode` branch). `marquee` is the plain drag's selection box, `add-marquee` is
 * the ⇧/⌘ additive box, and `scrub` is a click-to-seek. Keeping one intent per input shape lets the caller hand the
 * press straight to the existing code instead of re-deriving it.
 */
export type GestureIntent =
  | 'none'
  | 'disc'
  | 'select-toggle'
  | 'select-add'
  | 'drag-move'
  | 'drag-copy-move'
  | 'trim'
  | 'speed-trim'
  | 'fade'
  | 'volume'
  | 'curve-drag'
  | 'curve-insert'
  | 'curve-select'
  | 'sfx-marquee'
  | 'add-marquee'
  | 'marquee'
  | 'range'
  | 'refer-range'
  | 'scrub'
  | 'playhead-grab'
  | 'pan'
  | 'stage-region'
  | 'stage-select';

/** The clip-disc opens only on a press that never became a drag. */
export function discOpens(intent: GestureIntent, moved: boolean): boolean {
  return intent === 'disc' && !moved;
}

/** Empty track space: Ctrl searches sound (drag or click), ⇧/⌘ adds, and a plain drag boxes a selection. */
export function emptySpaceIntent(mods: GestureMods, sfxMarquee: boolean, sfxKey = false): GestureIntent {
  /* the SFX box reads literal Ctrl, and only with neither ⇧ nor ⌘ (Timeline `:2115`, unchanged) */
  if (sfxMarquee && mods.ctrl && !mods.shift && !mods.meta) return 'sfx-marquee';
  /* Shift+L is an alternate chord for the same box, for whoever finds Ctrl awkward */
  if (sfxKey && sfxMarquee && !mods.ctrl && !mods.meta && !mods.alt) return 'sfx-marquee';
  if (mods.shift || mods.meta) return 'add-marquee';
  return 'marquee';
}

/**
 * The intent of a press, decided at once.
 *
 * Order: the answer a hit domain owns comes first (a handle is a handle with any modifier held), the clip body second,
 * empty space last. `mode: 'split'` keeps its own press (Timeline `:3776` cuts on it) — the disc must stay out of it.
 */
export function gestureOnPress(input: GestureInput): GestureIntent {
  const { hit, mods, mode, domain } = input;
  /* the middle button pans (a hand over a map); the right button is left to the menus and the long-press brushes */
  if (input.button === 1) return 'pan';
  if (input.button === 2) return 'none';
  if (hit === 'outside') return 'none';
  if (domain === 'stage') return stageIntent(hit, mods);

  switch (hit) {
    /* The curve owns its presses, modifier or not: the overlay adds a point on ⌘/Ctrl-click and stops the event. */
    case 'curve-point':
      return 'curve-drag';
    case 'curve-body':
      return mods.mod ? 'curve-insert' : 'curve-select';
    case 'clip-trim':
      return 'trim';
    case 'clip-speed':
      return 'speed-trim';
    case 'clip-fade':
      return 'fade';
    case 'clip-volume':
      return 'volume';
    case 'playhead':
      return 'playhead-grab';
    case 'ruler':
      if (mods.mod) return 'refer-range';
      return mods.shift ? 'range' : 'scrub';
    case 'head':
      return 'none';
    case 'lane-empty':
      return emptySpaceIntent(mods, input.sfxMarquee, input.sfxKey);
    case 'clip-body':
      return clipBodyIntent(input, mode, mods);
    default:
      return 'none';
  }
}

function stageIntent(hit: GestureHit, mods: GestureMods): GestureIntent {
  if (hit === 'outside') return 'none';
  /* ⌘/Ctrl on the picture has always boxed a region to point at in the chat; the screenshot marquee rides on it. */
  if (mods.mod) return 'stage-region';
  return 'stage-select';
}

function clipBodyIntent(input: GestureInput, mode: GestureMode, mods: GestureMods): GestureIntent {
  /* every tool other than select owns its press; none of them may fall through to the select tool's move drag */
  if (mode !== 'select') return 'none';
  /* locked track or nothing to write with: the old add/take-away, so selecting still works on a locked row */
  if (!input.clipEditable) return 'select-toggle';
  /* ⇧ is the disc now, and it is decided before ⌘/Ctrl, so Ctrl+⇧ is the disc too; ⌘/Ctrl alone keeps the old
     add/take-away — the escape hatch for a selection now that the disc took ⇧-click */
  if (mods.shift) return 'disc';
  if (mods.mod) return 'select-toggle';
  return 'drag-move';
}

/**
 * The intent after the pointer has moved.
 *
 * A disc is a click: once the press drags, the disc is not what was meant and the move drag (already started beside it)
 * is. Everything else keeps what the press decided — the marquee, the handles and the curves all measure their own
 * threshold inside their own handlers.
 */
export function gestureOnMove(intent: GestureIntent, moved: boolean, _mods: GestureMods): GestureIntent {
  if (!moved) return intent;
  if (intent === 'disc') return 'drag-move';
  return intent;
}

/**
 * The hit a press on a clip is, from what `closest()` found — the order is the priority the audit fixed: a control
 * point beats a handle beats the body. Kept DOM-free so it is testable in node; the component passes booleans.
 */
export function clipHitOf(found: {
  remapPoint?: boolean;
  curveOverlay?: boolean;
  trim?: boolean;
  speedHandle?: boolean;
  fadeHandle?: boolean;
  volumeLine?: boolean;
  clip?: boolean;
}): GestureHit {
  if (found.remapPoint) return 'curve-point';
  if (found.curveOverlay) return 'curve-body';
  if (found.trim) return 'clip-trim';
  if (found.speedHandle) return 'clip-speed';
  if (found.fadeHandle) return 'clip-fade';
  if (found.volumeLine) return 'clip-volume';
  if (found.clip) return 'clip-body';
  return 'outside';
}

/** The modifiers of an event, in this module's words. `mac` decides which key is `mod` (Timeline's `MAC`). */
export function gestureModsOf(
  e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean },
  mac: boolean,
): GestureMods {
  return {
    mod: mac ? e.metaKey : e.ctrlKey,
    shift: e.shiftKey,
    alt: e.altKey,
    ctrl: e.ctrlKey,
    meta: e.metaKey,
  };
}
