/**
 * A placement plan (placement.ts) as film.html takes it, and as the timeline draws it before the write.
 *
 * The plan speaks in clips and tracks in the timeline's own model; the file knows a clip's position by `at`, its trim
 * by `time`/`start`/`end`, and a track by its index or `{ insert }`. This module is the one place that translates one
 * to the other, so the preview and the write cannot disagree:
 *   · a pushed clip is a `move`; a clip cut in two is one `split`, the tail's own push folded into the right half
 *     (film.html mints the new id, so nothing may name it afterwards);
 *   · an overwritten clip is a `remove`, or a `props` trim, or a `punch` written as a `split` that leaves both ends;
 *   · a new track the plan opened is written as `{ insert: index }` at the index the caller chose (newTrackSide), not
 *     the plan's own placeholder index;
 *   · a still keeps its own length: a cut writes film seconds, a film clip its source seconds.
 *
 * Pure: no DOM, no document; the input model is read only.
 */
import type { Op, PropValue } from '../../api.ts';
import type { EditClip, EditModel } from '../timeline-edit.ts';
import type { PlacementClip, PlacementOp, PlacementPlan, PlacementRole, PlacementSpan } from './placement.ts';

/** What a placement will do, for the timeline's band: where, how, and how much it pushes or replaces. */
export interface PlacementPreview {
  mode: PlacementPlan['mode'];
  role: PlacementRole;
  /** The track it lands on; null when it opens one. */
  track: number | null;
  /** The film.html index a new track opens at; null when it lands on a track there is. */
  newTrackAt: number | null;
  startMs: number;
  endMs: number;
  /** Clips pushed on (insert) / taken out or cut short (overwrite): how many. */
  pushes: number;
  replaces: number;
  /** A bare same-track overlap the runtime will fade (D2): the clip stays on the track. */
  crossfade: boolean;
  /** The requested track is locked: the drop is refused before anything is written. */
  locked: boolean;
}

/** How many clips an operation list changes: a split (or punch) and the tail's push that follows it are one clip. */
function touched(ops: readonly PlacementOp[]): number {
  let count = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (op.kind === 'split' || op.kind === 'punch' || op.kind === 'merge') {
      count += 1;
      continue;
    }
    const previous = ops[i - 1];
    if (op.kind === 'move' && previous && (previous.kind === 'split' || previous.kind === 'punch') && previous.rightId === op.clip.id) {
      continue;
    }
    count += 1;
  }
  return count;
}

export function placementPreview(plan: PlacementPlan, newTrackAt: number | null = null): PlacementPreview {
  return {
    mode: plan.mode,
    role: plan.role,
    track: newTrackAt == null && typeof plan.track === 'number' ? plan.track : null,
    newTrackAt,
    startMs: plan.startMs,
    endMs: plan.startMs + plan.durationMs,
    pushes: touched(plan.pushes),
    replaces: touched(plan.replaces),
    crossfade: Boolean(plan.crossfade),
    locked: false,
  };
}

const sec = (ms: number): number => Math.round(ms) / 1000;

/** The source millisecond a clip shows after `offsetMs` of its own playback; a still does not advance. */
const sourceAt = (clip: PlacementClip, offsetMs: number): number =>
  (clip.still ? clip.inMs ?? 0 : (clip.inMs ?? 0) + offsetMs * (clip.speed ?? 1));

/** The left half of a cut: it keeps its head and ends at `cutMs`. Source end for a film clip, length for a still. */
function cutLeft(clip: PlacementClip, cutMs: number): Record<string, PropValue> {
  return { end: sec(clip.still ? cutMs - clip.startMs : sourceAt(clip, cutMs - clip.startMs)) };
}

/** The right half of a cut: from `cutMs`, at `atMs` on the film, its source in point advanced. */
function cutRight(clip: PlacementClip, cutMs: number, atMs: number, rightInMs?: number): Record<string, PropValue> {
  const fields: Record<string, PropValue> = { at: sec(atMs), ...(clip.still ? { end: sec(clip.endMs - cutMs) } : {}) };
  if (!clip.still) fields.start = sec(rightInMs ?? sourceAt(clip, cutMs - clip.startMs));
  return fields;
}

/** A trim as the file's clip fields: only what changed, so a head trim does not rewrite a source end it kept. */
function trimFields(clip: PlacementClip, to: PlacementSpan): Record<string, number> {
  const fields: Record<string, number> = {};
  if (Math.abs(to.startMs - clip.startMs) >= 0.5) fields.at = sec(to.startMs);
  if (clip.still) {
    fields.end = sec(to.endMs - to.startMs);
    return fields;
  }
  const inMs = to.inMs ?? clip.inMs ?? 0;
  if (to.inMs !== undefined && Math.abs(to.inMs - (clip.inMs ?? 0)) >= 0.5) fields.start = sec(to.inMs);
  const endMs = inMs + (to.endMs - to.startMs) * (clip.speed ?? 1);
  const wasEndMs = (clip.inMs ?? 0) + (clip.endMs - clip.startMs) * (clip.speed ?? 1);
  if (Math.abs(endMs - wasEndMs) >= 0.5) fields.end = sec(endMs);
  return fields;
}

/** The clip as the edit's model has it, for the source arithmetic of a cut or a trim. */
function clipOf(model: EditModel, id: string): EditClip | undefined {
  for (const track of model) {
    const found = track.clips.find((clip) => clip.id === id);
    if (found) return found;
  }
  return undefined;
}

/** Whether the plan cuts a clip whose own timing is a curve or a remap the scalar plan does not model (see media-place). */
export function cutsCurvedClip(model: EditModel, plan: PlacementPlan): boolean {
  return plan.ops.some((op) => {
    if (op.kind !== 'split' && op.kind !== 'punch') return false;
    const clip = clipOf(model, op.clip.id);
    return Boolean(clip && (clip.speedCurve?.length || clip.timeRemap?.enable));
  });
}

/**
 * The operations film.html takes for `plan`. `element` is the incoming clip (its src, time and every field);
 * `newTrackAt` is the film.html index a new track opens at, when the plan opens one.
 */
export function placementOps(
  plan: PlacementPlan,
  element: Record<string, unknown>,
  newTrackAt: number | null = null,
): Op[] {
  const createdAt = newTrackAt;
  const plannedTrack = typeof plan.track === 'number' ? plan.track : plan.track.insert;
  const destOf = (track: number): number | { insert: number } =>
    createdAt != null && track === plannedTrack ? { insert: createdAt } : track;
  const out: Op[] = [];
  for (let i = 0; i < plan.ops.length; i += 1) {
    const op = plan.ops[i]!;
    switch (op.kind) {
      case 'insert':
        out.push({ op: 'insert', clip: element as never, at: sec(op.clip.startMs), track: destOf(op.clip.track) });
        break;
      case 'move': {
        const dest = destOf(op.to.track);
        out.push({
          op: 'move',
          clip: op.clip.id,
          at: sec(op.to.startMs),
          ...(typeof dest === 'number' && dest !== op.clip.track ? { track: dest } : {}),
        });
        break;
      }
      case 'remove':
        out.push({ op: 'remove', clip: op.clip.id });
        break;
      case 'trim': {
        const fields = trimFields(op.clip, op.to);
        const edits = Object.entries(fields).map(([prop, value]) => ({ clip: op.clip.id, prop, value }));
        if (edits.length) out.push({ op: 'props', edits });
        break;
      }
      case 'split': {
        /* the tail's push is the next operation, under the id the plan minted: film.html mints its own, so fold it in */
        const next = plan.ops[i + 1];
        const pushedMs = next?.kind === 'move' && next.clip.id === op.rightId ? next.to.startMs : null;
        if (pushedMs != null) i += 1;
        out.push({
          op: 'split',
          clip: op.clip.id,
          left: cutLeft(op.clip, op.atMs),
          right: cutRight(op.clip, op.atMs, pushedMs ?? op.atMs, op.rightInMs),
        });
        break;
      }
      case 'punch': {
        out.push({
          op: 'split',
          clip: op.clip.id,
          left: cutLeft(op.clip, op.cutStartMs),
          right: cutRight(op.clip, op.cutEndMs, op.cutEndMs, op.rightInMs),
        });
        break;
      }
      case 'merge':
        throw new Error('a merge undoes a split; a placement never makes one');
    }
  }
  return out;
}
