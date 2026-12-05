/** The FL Studio-style brush: one remembered source file, placed as a run of full-source clips. */
import { filmSrcIsLibrary } from './film.ts';
import type { ResourceDragItem } from './resource-drag.ts';
import { MIN_BLOCK_MS } from './timeline-drag.ts';
import type { TimelineBlock } from './timeline-layout.ts';

/** A timeline clip as a brush source: its project file and full effective range, never its last trim or effects. */
export function brushResourceOf(block: TimelineBlock): ResourceDragItem | null {
  if (!block.src || block.cue || filmSrcIsLibrary(block.src)) return null;
  const kind = block.kind === 'mg' ? 'mg' : block.kind === 'video' ? 'video' : block.kind === 'caption' ? null : 'audio';
  if (!kind) return null;
  const durationMs = block.sourceDurMs ?? Math.max(MIN_BLOCK_MS, block.endMs - block.startMs);
  return {
    path: block.src,
    name: block.title || block.src.slice(block.src.lastIndexOf('/') + 1),
    kind,
    durationMs: Math.max(MIN_BLOCK_MS, Math.round(durationMs)),
  };
}

/** The contiguous run a brush stroke covers. Left drags return the leftmost time; the caller locks direction. */
export function brushStroke(startMs: number, currentMs: number, durationMs: number): { atMs: number; count: number } {
  const duration = Math.max(MIN_BLOCK_MS, Math.round(durationMs));
  const delta = currentMs - startMs;
  if (!Number.isFinite(delta) || delta === 0) return { atMs: startMs, count: 1 };
  const count = Math.max(1, Math.min(256, Math.floor(Math.abs(delta) / duration) + 1));
  return { atMs: delta < 0 ? startMs - (count - 1) * duration : startMs, count };
}
