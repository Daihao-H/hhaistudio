/**
 * The match frame: the source's own time and frame at the film's own time — "which frame of the footage is this?",
 * the question a source monitor answers and the programme's own clock cannot.
 *
 * The programme's clock is the film's (its playhead, counted at the project's rate, lib/timecode). The source's clock
 * is the file's own: a clip shows a part of it (`inMs`, its in point) at a rate of its own (`speed`, or a curve), so
 * the source second at a programme second is read through the very mapping the preview and the export use
 * (lib/curve-timing's `curveSourceMs`, which is film-doc's `sourceAt` under a speed curve or a time remap).
 *
 * Pure: the panel shows what this says, and the timeline's own blocks are what it reads.
 */
import { curveSourceMs } from './curve-timing.ts';
import { frameAt } from './timecode.ts';
import type { ClipTimeRemap } from '../../../../src/time-remap.mjs';

/** A clip as the timeline lays it out: where it is on the film, and where it is in its own file. */
export interface MatchBlock {
  /** The clip's id in film.html, when it has one. */
  clipId?: string;
  /** The file it plays. */
  src?: string;
  /** Where it starts on the film (ms). */
  startMs: number;
  /** Where it ends on the film (ms). */
  endMs: number;
  /** The source millisecond it starts at (its in point). */
  inMs?: number;
  /** Source ms per film ms (the clip's `speed`); absent = 1. */
  speed?: number;
  /** Piecewise-linear source-local playback rates. */
  speedCurve?: readonly { at: number; speed: number }[];
  /** Output-to-source timing map, local to this clip's source trim. */
  timeRemap?: ClipTimeRemap;
  /** The source trim's out point (ms). */
  trimTo?: number;
  /** The source's own length (ms). */
  sourceDurMs?: number;
}

/** What the film shows at a moment, and the frame of the footage it shows. */
export interface MatchFrame {
  /** The clip the playhead is on. */
  clipId?: string;
  /** The programme's own time (ms). */
  programMs: number;
  /** The source's own time (ms) at that moment. */
  sourceMs: number;
  /** The programme's frame, counted at the project's rate. */
  programFrame: number;
  /** The source's frame, counted at the footage's own rate (or the project's, when it is not known). */
  sourceFrame: number;
  /** The rate the source's frames were counted at. */
  sourceFps: number;
  /** The footage's own rate is not known: its frames are counted at the project's rate. */
  assumedSourceFps: boolean;
}

/**
 * The clip under the playhead: the first of the given blocks that is on screen at that moment. The blocks are given
 * topmost first (the timeline's own order), so a clip drawn over another one is the one that is seen.
 */
export function clipAtProgramTime(blocks: readonly MatchBlock[], programMs: number): MatchBlock | null {
  for (const block of blocks) {
    if (!Number.isFinite(programMs) || !Number.isFinite(block.startMs) || !Number.isFinite(block.endMs)) continue;
    if (block.endMs <= block.startMs) continue;
    if (programMs < block.startMs || programMs >= block.endMs) continue;
    return block;
  }
  return null;
}

/**
 * The source's own millisecond at a programme millisecond. A clip with a speed curve or a time remap is read through
 * the mapping the preview and the export use; an ordinary clip is read through its rate and its in point.
 */
export function sourceMsOfBlock(block: MatchBlock, programMs: number): number {
  const curved = curveSourceMs(block, programMs);
  if (curved != null && Number.isFinite(curved)) return curved;
  const from = Number.isFinite(block.inMs) ? block.inMs! : 0;
  const speed = block.speed != null && Number.isFinite(block.speed) && block.speed > 0 ? block.speed : 1;
  return from + (programMs - block.startMs) * speed;
}

/**
 * The match frame at a programme moment: the source's own time and frame there, or null when no clip is on screen.
 *
 * `sourceFps` is the footage's own rate when it is known; without it the source's frames are counted at the project's
 * rate, and the answer says so (`assumedSourceFps`) — the caller shows that assumption.
 */
export function matchFrameAt(
  blocks: readonly MatchBlock[],
  programMs: number,
  opts: { fps: number; sourceFps?: number | null },
): MatchFrame | null {
  const block = clipAtProgramTime(blocks, programMs);
  if (!block) return null;
  const fps = Number.isFinite(opts.fps) && opts.fps > 0 ? opts.fps : 30;
  const known = opts.sourceFps != null && Number.isFinite(opts.sourceFps) && opts.sourceFps > 0;
  const sourceFps = known ? opts.sourceFps! : fps;
  const sourceMs = sourceMsOfBlock(block, programMs);
  return {
    ...(block.clipId ? { clipId: block.clipId } : {}),
    programMs,
    sourceMs,
    programFrame: frameAt(programMs, fps),
    sourceFrame: frameAt(sourceMs, sourceFps),
    sourceFps,
    assumedSourceFps: !known,
  };
}
