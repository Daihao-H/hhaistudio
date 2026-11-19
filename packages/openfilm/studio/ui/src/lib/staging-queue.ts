/**
 * The drops a person makes while an agent is writing film.html.
 *
 * Dropping a clip on the timeline is a write of film.html, and while the agent writes it the write has to wait: applying
 * it now would race the agent's own write and lose one of the two. So the drop is kept here — what was dropped, where,
 * and when — without touching film.html, and the queue is applied in order once the turn ends. Nothing else is stored:
 * the clip element is made again at apply time, from the file as it is then and the film as it is then.
 *
 * A copy from outside the project (a `bring`) and a library Saved item (`saved`) are not queued: their success path
 * writes files of its own, which is more than a timeline drop. Only a project file is, and only while it is still one.
 */
import { assetClipElement, type AssetDropTarget, type StageSize } from './asset-timeline.ts';
import type { ResourceDragItem } from './resource-drag.ts';
import type { TimelineTrack } from './timeline-layout.ts';
import type { Op } from '../api';

/** One drop waiting for the agent's turn to end. */
export interface StagedItem {
  id: string;
  /** The project file the clip is made from (`assets/…`), never a path outside it. */
  path: string;
  name: string;
  kind: ResourceDragItem['kind'];
  durationMs?: number;
  inMs?: number;
  outMs?: number;
  endless?: boolean;
  reflows?: boolean;
  w?: number;
  h?: number;
  /** The film.html track it was dropped on; null when it opens one at `insertTrackAt`. */
  docTrack: number | null;
  insertTrackAt: number | null;
  atMs: number;
  addedAt: number;
}

/** Why a queued drop cannot be applied (null: it can). */
export type StageProblem = 'external' | 'not-clip' | 'missing-media' | 'missing-track' | 'locked-track' | 'bad-time';

/** Keep a drop for later, or say at once that it cannot be one (its reason, before it joins the queue). */
export function stageDrop(
  file: ResourceDragItem,
  target: AssetDropTarget,
  atMs: number,
  tracks: readonly TimelineTrack[],
  known: (path: string) => boolean,
  now = Date.now(),
): { item: StagedItem } | { problem: 'external' | 'not-clip' | 'missing-media' } {
  if (file.bring || file.saved) return { problem: 'external' };
  if (!assetClipElement(file)) return { problem: 'not-clip' };
  if (!known(file.path)) return { problem: 'missing-media' };
  const track = target.lane ? tracks.find((tr) => tr.lane === target.lane) : undefined;
  const docTrack = track && track.docIndex != null ? track.docIndex : null;
  return {
    item: {
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      path: file.path,
      name: file.name,
      kind: file.kind,
      ...(file.durationMs != null ? { durationMs: file.durationMs } : {}),
      ...(file.inMs != null ? { inMs: file.inMs } : {}),
      ...(file.outMs != null ? { outMs: file.outMs } : {}),
      ...(file.endless != null ? { endless: file.endless } : {}),
      ...(file.reflows != null ? { reflows: file.reflows } : {}),
      ...(file.w != null ? { w: file.w } : {}),
      ...(file.h != null ? { h: file.h } : {}),
      docTrack,
      insertTrackAt: docTrack == null ? target.insertTrackAt : null,
      atMs: Math.max(0, Math.round(atMs)),
      addedAt: now,
    },
  };
}

/** The dry run before the queue is written: each item's reason, or null when it would go in as it was dropped. */
export function checkStaged(
  items: readonly StagedItem[],
  { known, tracks }: { known: (path: string) => boolean; tracks: readonly TimelineTrack[] },
): Array<{ item: StagedItem; problem: StageProblem | null }> {
  return items.map((item) => ({ item, problem: problemOf(item, known, tracks) }));
}

function problemOf(item: StagedItem, known: (path: string) => boolean, tracks: readonly TimelineTrack[]): StageProblem | null {
  if (!known(item.path)) return 'missing-media';
  if (!Number.isFinite(item.atMs) || item.atMs < 0) return 'bad-time';
  if (item.docTrack != null) {
    const track = tracks.find((tr) => tr.docIndex === item.docTrack);
    if (!track) return 'missing-track';
    if (track.locked) return 'locked-track';
    return null;
  }
  if (item.insertTrackAt != null && item.insertTrackAt > tracks.length) return 'missing-track';
  return null;
}

/** The whole queue as one edit's ops, so applying it is one write of film.html and one rev. */
export function stagedOps(items: readonly StagedItem[], stage: StageSize | null | undefined): Op[] {
  const ops: Op[] = [];
  for (const item of items) {
    const clip = assetClipElement(item, stage);
    if (!clip) continue;
    const track = item.docTrack ?? (item.insertTrackAt != null ? { insert: item.insertTrackAt } : null);
    ops.push({
      op: 'insert',
      clip: clip as { src: string },
      at: item.atMs / 1000,
      ...(track != null ? { track } : {}),
    });
  }
  return ops;
}
