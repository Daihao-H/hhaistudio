/**
 * The top bar's screen recorder, as words and as problems (components/ScreenRecordButton): how long a recording has run,
 * which sentence says why the button cannot be used, and whether a failure is the system refusing the screen (which the
 * person can allow, so the words say where) or anything else (which goes through as the recorder said it).
 */
import type { HostRecordRegion, HostScreenRecordReason } from './host';

/**
 * Why the button cannot be used: no app behind the page, the system refusing it, the app not answering at all (a page
 * the app did not make, or a recorder that did not come up), or the app saying so itself.
 */
export type ScreenRecordWhy = HostScreenRecordReason | 'no-host' | 'denied' | 'no-answer';

/** The smallest side an area may have, in the recorder's pixels (below this a recording is a smear of colour). */
export const RECORD_REGION_MIN = 16;
/** The largest side: 8K, beyond any screen this app runs on (apps/desktop/src/record-options.mjs refuses more). */
export const RECORD_REGION_MAX = 8192;

/** The sizes people ask for by name: 1080p, 1440p, 720p. */
export const RECORD_SIZE_PRESETS: ReadonlyArray<{ w: number; h: number }> = [
  { w: 1920, h: 1080 },
  { w: 2560, h: 1440 },
  { w: 1280, h: 720 },
];

/** Why a region typed in by hand cannot be used: not a number, too small, too large, or off the screen. */
export type RegionProblem = 'number' | 'small' | 'large' | 'outside';

/** A region typed in by hand, or why it cannot be one. */
export type RegionParsed = { ok: true; region: HostRecordRegion } | { ok: false; code: RegionProblem };

/**
 * A region typed in by hand (the panel's four boxes), in the recorder's pixels.
 *
 * This is the way that needs no picture of the screen: a drag on a screenshot is the quick way to choose an area,
 * but `desktopCapturer` can come back empty (a second screen it cannot picture, a picture it could not take), and
 * then "record 1920 × 1080 at 0, 0" has to be sayable some other way. Sides are held to the same limits the app's
 * edge enforces, and a screen that is known (`screen`, in the recorder's pixels) must hold the whole area.
 *
 * Blank is not zero: an empty box is `'number'` — the panel asks for it to be filled rather than recording at 0.
 */
export function parseRegionInput(
  input: { x: string; y: string; w: string; h: string },
  screen: ShotGeometry | null = null,
): RegionParsed {
  /** @param {string} text */
  const whole = (text: string) => {
    const said = String(text ?? '').trim();
    if (!said) return null;
    const value = Number(said);
    return Number.isFinite(value) ? Math.round(value) : null;
  };
  const x = whole(input.x);
  const y = whole(input.y);
  const w = whole(input.w);
  const h = whole(input.h);
  if (x === null || y === null || w === null || h === null) return { ok: false, code: 'number' };
  if (w < RECORD_REGION_MIN || h < RECORD_REGION_MIN) return { ok: false, code: 'small' };
  if (w > RECORD_REGION_MAX || h > RECORD_REGION_MAX) return { ok: false, code: 'large' };
  if (screen) {
    const inside = x >= screen.left && y >= screen.top
      && x + w <= screen.left + screen.width && y + h <= screen.top + screen.height;
    if (!inside) return { ok: false, code: 'outside' };
  }
  return { ok: true, region: { x, y, w, h } };
}

/**
 * A size (1920 × 1080, or the screen's own half) placed in the middle of the screen, kept inside it: a preset larger
 * than the screen records the whole screen rather than an area that starts off it. Without a known screen the size is
 * taken as it is from the desktop's top-left corner — the app's edge checks it against the real desktop anyway.
 */
export function centredRegion(size: { w: number; h: number }, screen: ShotGeometry | null): HostRecordRegion | null {
  const wanted = { w: Math.round(size.w), h: Math.round(size.h) };
  if (!(wanted.w >= RECORD_REGION_MIN) || !(wanted.h >= RECORD_REGION_MIN)) return null;
  if (!screen) {
    if (wanted.w > RECORD_REGION_MAX || wanted.h > RECORD_REGION_MAX) return null;
    return { x: 0, y: 0, w: wanted.w, h: wanted.h };
  }
  const w = Math.min(wanted.w, screen.width, RECORD_REGION_MAX);
  const h = Math.min(wanted.h, screen.height, RECORD_REGION_MAX);
  if (w < RECORD_REGION_MIN || h < RECORD_REGION_MIN) return null;
  return {
    x: Math.round(screen.left + (screen.width - w) / 2),
    y: Math.round(screen.top + (screen.height - h) / 2),
    w,
    h,
  };
}

/** Half the screen's width and height, in the middle of it: the "just the middle of my screen" size. */
export function halfScreenRegion(screen: ShotGeometry | null): HostRecordRegion | null {
  if (!screen) return null;
  return centredRegion({ w: Math.floor(screen.width / 2), h: Math.floor(screen.height / 2) }, screen);
}

/** One whole screen's picture: where the screen starts in the recorder's pixels, and the picture's own size. */
export interface ShotGeometry { left: number; top: number; width: number; height: number }

/**
 * The area under a drag on a screen's picture, in the recorder's own pixels.
 *
 * The picture is `shot.width` wide in pixels and is shown `shown.width` wide, so a drag measured on the screen is
 * scaled by that ratio (the two axes are scaled separately: a picture keeps its proportions, but this must not
 * depend on it). The drag may go in any direction. An area partly off the picture is cut to it, and one smaller than
 * `RECORD_REGION_MIN` on either side gives null — the panel says to drag a larger one rather than recording a smear.
 */
export function regionFromShot(
  shot: ShotGeometry,
  selection: { x: number; y: number; w: number; h: number },
  shown: { width: number; height: number },
): HostRecordRegion | null {
  if (!(shown.width > 0) || !(shown.height > 0)) return null;
  if (![shot.left, shot.top, shot.width, shot.height].every(Number.isFinite)) return null;
  if (!(shot.width > 0) || !(shot.height > 0)) return null;
  const scaleX = shot.width / shown.width;
  const scaleY = shot.height / shown.height;
  const left = Math.max(0, Math.min(selection.x, selection.x + selection.w));
  const top = Math.max(0, Math.min(selection.y, selection.y + selection.h));
  const right = Math.min(shown.width, Math.max(selection.x, selection.x + selection.w));
  const bottom = Math.min(shown.height, Math.max(selection.y, selection.y + selection.h));
  if (!(right > left) || !(bottom > top)) return null;
  let x = shot.left + Math.round(left * scaleX);
  let y = shot.top + Math.round(top * scaleY);
  let w = Math.round((right - left) * scaleX);
  let h = Math.round((bottom - top) * scaleY);
  /* never past the screen's own edge, whatever the picture's rounding did */
  x = Math.max(shot.left, Math.min(x, shot.left + shot.width - RECORD_REGION_MIN));
  y = Math.max(shot.top, Math.min(y, shot.top + shot.height - RECORD_REGION_MIN));
  w = Math.max(0, Math.min(w, shot.left + shot.width - x));
  h = Math.max(0, Math.min(h, shot.top + shot.height - y));
  if (w < RECORD_REGION_MIN || h < RECORD_REGION_MIN) return null;
  return { x, y, w, h };
}

/** The time a recording has run, as `m:ss` (the top bar's counter). */
export function elapsedLabel(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Where the recorder's panel goes, and how tall it may be before it scrolls, in the page's own pixels. */
export interface PanelPlacement { left: number; top: number; width: number; maxHeight: number }

/** The size the panel is drawn at, before it is narrowed to fit a small window. */
export const PANEL_WIDTH = 320;
/** The gap between the button and the panel, and the smallest margin at any window edge. */
const PANEL_GAP = 6;
const PANEL_MARGIN = 8;

/**
 * Where the recorder's panel goes: under its button, or above it when there is no room below (the title bar is at the
 * top, but a short window, a zoomed page or a top bar pushed down all move the button), and always whole inside the
 * window — a panel that lands below the bottom edge draws nothing the person can click, which reads as a button that
 * does nothing. `panel` is what the panel measured; `height` may be larger than the window, in which case the panel
 * is capped so that its own scrolling starts at the top of it (its first row is the one that must be reachable).
 */
export function panelPlacement(
  anchor: { left: number; top: number; right: number; bottom: number },
  viewport: { width: number; height: number },
  panel: { width: number; height: number },
): PanelPlacement {
  const width = Math.max(160, Math.min(panel.width, viewport.width - PANEL_MARGIN * 2));
  const room = Math.max(80, viewport.height - PANEL_MARGIN * 2);
  const height = Math.min(panel.height, room);
  const below = anchor.bottom + PANEL_GAP;
  const above = anchor.top - PANEL_GAP - height;
  /* below when it fits; above when it does not and the room above is a real one; otherwise as high as it may go */
  const top = below + height <= viewport.height - PANEL_MARGIN
    ? below
    : above >= PANEL_MARGIN
      ? above
      : Math.max(PANEL_MARGIN, viewport.height - PANEL_MARGIN - height);
  /* its right edge under the button's, as a menu does, kept inside the window */
  const left = Math.max(PANEL_MARGIN, Math.min(anchor.right - width, viewport.width - PANEL_MARGIN - width));
  /* how tall it may grow **from where it was put**: the room under the button and the window's own height are two
     different limits, and using only the second lets a panel that starts low grow past the bottom edge */
  const maxHeight = Math.max(80, Math.min(room, viewport.height - top - PANEL_MARGIN));
  return { left, top, width, maxHeight };
}


/**
 * The sentence saying why the button is unavailable. `no-host`: a browser, where the app's recorder is not there;
 * `platform`: the recorder is a Windows program; `missing`: this build has no recorder; `denied`: the system refused
 * the screen, and the person is told where to allow it; `no-answer`: the app has the recorder but did not answer the
 * question — the page is not one of its windows, or the recorder did not come up.
 */
export function screenRecordWhyKey(why: ScreenRecordWhy): string {
  if (why === 'no-host') return 'screenRecord.whyNoHost';
  if (why === 'platform') return 'screenRecord.whyPlatform';
  if (why === 'denied') return 'screenRecord.denied';
  if (why === 'no-answer') return 'screenRecord.whyNoAnswer';
  return 'screenRecord.whyMissing';
}

/** Whether a failure is the system refusing the screen (its words, since the worker is another program). */
export function screenRecordProblemOf(error: string | null | undefined): 'denied' | 'failed' {
  return /permission|denied|access is denied|not (?:permitted|authorized|allowed)|screen recording|tcc|capture device|privacy/i
    .test(String(error ?? ''))
    ? 'denied'
    : 'failed';
}
