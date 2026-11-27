import type { ClipTimeRemap } from './time-remap.d.mts';

export type RemapFrameMode = 'nearest' | 'blend' | 'optical';

/** One decoded source frame in source-file coordinates. */
export interface RemapSourceFrame {
  /** Decoded source-frame ordinal. */
  frame: number;
  /** FFprobe best_effort_timestamp_time in seconds; negative source-file PTS are accepted. */
  time: number;
  /** FFprobe duration in seconds; must be positive and finite. */
  duration: number;
}

export interface RemapFrameTableMetadata {
  /** Optional decoded-table validity flag. `false` permits nearest sampling but disables interpolation. */
  valid?: boolean;
  /** Optional positive finite nominal FPS. Actual frame PTS remain authoritative. */
  nominalFps?: number;
}

/** A readonly decoded-frame array carrying optional metadata properties. */
export type RemapFrameTable = readonly RemapSourceFrame[] & RemapFrameTableMetadata;

/** The planner accepts this wrapper form, not a bare ClipTimeRemap. */
export interface RemapFrameSpan {
  /** Contextual clip-local output time in seconds; valid plans use `outFrame / fps` instead. */
  outTime: number;
  /** Clip-local source duration in seconds. */
  sourceLength: number;
  remap: ClipTimeRemap | null;
}

export interface PlanRemapFrameOptions {
  /** Added to clip-local `y` only for source-file frame-table lookup. Defaults to zero. */
  sourceOffset?: number;
  /** Caller-supplied capability decision; the planner never probes FFmpeg, CUDA, or other runtimes. */
  opticalAvailable?: boolean;
}

export type RemapFrameFallbackReason =
  | 'invalid-fps'
  | 'invalid-out-frame'
  | 'invalid-output-clock'
  | 'invalid-source-length'
  | 'invalid-frame-table'
  | 'no-valid-frames'
  | 'invalid-source-offset'
  | 'remap-disabled'
  | 'invalid-metadata'
  | 'insufficient-neighbors'
  | 'nonmonotonic-mapping'
  | 'frozen-mapping'
  | 'optical-unavailable';

export interface RemapFramePlan {
  /** Clamped clip-local source time in seconds; never includes `sourceOffset`. */
  y: number;
  nearest: RemapSourceFrame | null;
  /** Previous actual frame around offset-adjusted `y`; equals `next` at an exact frame or held tail. */
  prev: RemapSourceFrame | null;
  /** Next actual frame around offset-adjusted `y`; equals `prev` at an exact frame or held tail. */
  next: RemapSourceFrame | null;
  /** Fraction from `prev.time` to `next.time`, in [0, 1]; zero for collapsed neighbors. */
  mix: number;
  /** True when the mapping is frozen or the selected frame(s) and blend fraction do not change over this frame. */
  hold: boolean;
  /** Local source progression over this output-frame interval; either forward or reverse monotonicity qualifies. */
  monotonic: boolean;
  requestedMode: RemapFrameMode;
  effectiveMode: RemapFrameMode;
  /** Stable validation or interpolation-fallback code, or null when no fallback was needed. */
  fallbackReason: RemapFrameFallbackReason | null;
  /** Sanitized lookup offset in seconds. */
  sourceOffset: number;
}

/**
 * Pure shared preview/export frame sampler. Invalid input produces a deterministic nearest-frame plan (or null
 * frames when none are valid), never a throw or non-finite numeric result.
 */
export declare function planRemapFrame(
  span: RemapFrameSpan,
  outFrame: number,
  fps: number,
  frameTable: RemapFrameTable,
  options?: PlanRemapFrameOptions,
): RemapFramePlan;
