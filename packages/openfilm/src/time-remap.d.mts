export interface TimeRemapHandle { dx: number; dy: number }
export interface TimeRemapKeyframe {
  id: string;
  outTime: number;
  srcTime: number;
  inHandle: TimeRemapHandle;
  outHandle: TimeRemapHandle;
  inType: 'linear' | 'bezier';
  outType: 'linear' | 'bezier';
}
export interface ClipTimeRemap {
  clipId: string;
  enable: boolean;
  interpMode: 'nearest' | 'blend' | 'optical';
  reverse: boolean;
  audioFollow: boolean;
  keyframes: TimeRemapKeyframe[];
}
export interface TimeRemapPointsClipboard {
  version: 1;
  sourceLength: number;
  keyframes: TimeRemapKeyframe[];
}
export interface TimeRemapClipboard extends ClipTimeRemap {
  version: 1;
  sourceLength: number;
}
export interface TimeRemapPastePointsOptions {
  atOutTime?: number;
}

export declare function makeTimeRemap(sourceLength: number, speed?: number): ClipTimeRemap;
export declare function normalizeTimeRemap(value: unknown, sourceLength: number): ClipTimeRemap;
export declare function sampleTimeRemap(value: unknown, outTime: number, sourceLength: number): { srcTime: number; speedPercent: number };
export declare function timeRemapDuration(value: unknown, sourceLength?: number): number;
export declare function timeRemapSourceRange(
  value: unknown,
  outFrom: number,
  outTo: number,
  sourceLength: number,
): { from: number; to: number } | null;
export declare function timeRemapAtSource(value: unknown, sourceTime: number, sourceLength: number): number;
export declare function cropTimeRemap(value: unknown, outFrom: number, outTo: number, sourceLength: number): ClipTimeRemap | null;
export interface TimeRemapAudioSegment {
  /** Source-local seconds; reversed sections have from > to. */
  from: number;
  to: number;
  /** Film-local output seconds from the beginning of this (possibly cropped) section list. */
  at: number;
  length: number;
  /** Signed source seconds per output second; zero holds the source sample at `from`. */
  speed: number;
}
export interface TimeRemapAudioOptions {
  offset?: number;
  duration?: number;
  /** Maximum source-time approximation error in seconds. Defaults to 0.001. */
  sourceTolerance?: number;
}
export declare const TIME_REMAP_AUDIO_SOURCE_EPSILON: number;
export declare function timeRemapAudioSegments(value: unknown, sourceLength: number, options?: TimeRemapAudioOptions): TimeRemapAudioSegment[];
export declare function addTimeRemapPoint(value: unknown, outTime: number, sourceLength: number): ClipTimeRemap;
export declare function moveTimeRemapPoint(value: unknown, index: number, patch: Partial<Pick<TimeRemapKeyframe, 'outTime' | 'srcTime'>>, sourceLength: number): ClipTimeRemap;
export declare function moveTimeRemapHandle(value: unknown, index: number, side: 'in' | 'out', offset: TimeRemapHandle, sourceLength: number): ClipTimeRemap;
export declare function removeTimeRemapPoints(value: unknown, ids: readonly string[], sourceLength: number): ClipTimeRemap;
export declare function copyTimeRemapPoints(value: unknown, ids: readonly string[], sourceLength: number): TimeRemapPointsClipboard | null;
export declare function pasteTimeRemapPoints(
  value: unknown,
  payload: unknown,
  sourceLength: number,
  options?: TimeRemapPastePointsOptions,
): { remap: ClipTimeRemap; addedIds: string[] };
export declare function copyTimeRemap(value: unknown, sourceLength: number): TimeRemapClipboard | null;
export declare function pasteTimeRemap(value: unknown, payload: unknown, sourceLength: number): ClipTimeRemap;
export declare function resetTimeRemapSegment(value: unknown, index: number, sourceLength: number): ClipTimeRemap;
export declare function resetTimeRemap(value: unknown, sourceLength: number): ClipTimeRemap;
export interface ReverseTimeRemapOptions {
  speed?: number;
  clipId?: string;
  audioFollow?: boolean;
  interpMode?: 'nearest' | 'blend' | 'optical';
}
/** The same curve read backwards: source seconds mirrored in the window it uses, its length on the film unchanged. */
export declare function reverseTimeRemap(value: unknown, sourceLength: number): ClipTimeRemap;
/** A clip played end to start at its own speed: the mapping a Reverse switch writes on a clip that had none. */
export declare function makeReverseTimeRemap(sourceLength: number, options?: ReverseTimeRemapOptions): ClipTimeRemap;
