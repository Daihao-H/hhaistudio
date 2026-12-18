export type ZoomSegment = { fromMs: number; toMs: number; x: number; y: number; zoom: number };
export type ClickPoint = { ms: number; x: number; y: number; style: number };
export type SpotlightSegment = { fromMs: number; toMs: number; x: number; y: number };
export type CursorPoint = { ms: number; x: number; y: number };
/** 录屏的画框参数：内边距与圆角是短边的比例，阴影是 0…1，光标是倍率。 */
export type ScreencastFrame = { padding: number; corner: number; shadow: number; cursor: number; halo: boolean; ripple: boolean };
export type ScreencastPlan = {
  source: { width: number; height: number };
  region: { x: number; y: number };
  durationMs: number;
  fps: number;
  zoom: ZoomSegment[];
  clicks: ClickPoint[];
  spotlight: SpotlightSegment[];
  cursor: CursorPoint[];
  frame: ScreencastFrame;
  /** 录制的「运动模糊」开关（`motionBlurEnabled`，缺省开）。 */
  motionBlur: boolean;
};
export type ZoomKey = { t: number; v: number; ease?: string };
export type TranslateKey = { t: number; v: [number, number]; ease?: string };
export type ZoomState = { scale: number; tx: number; ty: number; zoom: number };

export const ZOOM_MIN: number;
export const ZOOM_MAX: number;
export const FRAME_DEFAULTS: ScreencastFrame;

export function readScreencast(json: unknown): ScreencastPlan | null;
/** `speed` is the clip's own rate (source ms per film ms, as film.html's `speed`): the moves are retimed onto its clock.
 *  `base` is the frame's resting scale (below 1 when the recording keeps a padded frame). */
export function zoomKeys(
  plan: ScreencastPlan,
  frame: { width: number; height: number },
  where?: { offsetS?: number; lengthS?: number; speed?: number; base?: number },
): { translate: TranslateKey[]; scale: ZoomKey[] };
/** The camera at one moment: the same curve `zoomKeys` writes, so an overlay drawn from it lands where the film is. */
export function zoomStateAt(
  segments: ZoomSegment[],
  ms: number,
  size: { width: number; height: number },
  base?: number,
): ZoomState;
export function easeInOut(u: number): number;
/** 运动模糊的键：与镜头同一段坡度，推到位最糊、停住就清楚。 */
export function blurKeys(
  plan: ScreencastPlan,
  where?: { offsetS?: number; lengthS?: number; speed?: number },
): { t: number; v: number; ease?: string }[];
export function zoomWrite(
  clip: { id: string; style?: string },
  plan: ScreencastPlan,
  frame: { width: number; height: number },
  where: { offsetS?: number; lengthS?: number; speed?: number; base?: number } | undefined,
  write: (clip: { id: string; style?: string }, motion: unknown) => { style: string; keyframes: Record<string, string | null> },
): { style: string; keyframes: Record<string, string | null> } | null;
