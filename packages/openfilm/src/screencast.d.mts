export type ZoomSegment = { fromMs: number; toMs: number; x: number; y: number; zoom: number };
export type ClickPoint = { ms: number; x: number; y: number; style: number };
export type SpotlightSegment = { fromMs: number; toMs: number; x: number; y: number };
export type ScreencastPlan = {
  source: { width: number; height: number };
  region: { x: number; y: number };
  durationMs: number;
  fps: number;
  zoom: ZoomSegment[];
  clicks: ClickPoint[];
  spotlight: SpotlightSegment[];
};
export type ZoomKey = { t: number; v: number; ease?: string };
export type TranslateKey = { t: number; v: [number, number]; ease?: string };

export const ZOOM_MIN: number;
export const ZOOM_MAX: number;

export function readScreencast(json: unknown): ScreencastPlan | null;
/** `speed` is the clip's own rate (source ms per film ms, as film.html's `speed`): the moves are retimed onto its clock. */
export function zoomKeys(
  plan: ScreencastPlan,
  frame: { width: number; height: number },
  where?: { offsetS?: number; lengthS?: number; speed?: number },
): { translate: TranslateKey[]; scale: ZoomKey[] };
export function zoomWrite(
  clip: { id: string; style?: string },
  plan: ScreencastPlan,
  frame: { width: number; height: number },
  where: { offsetS?: number; lengthS?: number; speed?: number } | undefined,
  write: (clip: { id: string; style?: string }, motion: unknown) => { style: string; keyframes: Record<string, string | null> },
): { style: string; keyframes: Record<string, string | null> } | null;
