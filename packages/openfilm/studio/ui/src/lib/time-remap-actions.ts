import { makeReverseTimeRemap, pasteTimeRemap, reverseTimeRemap, type ClipTimeRemap } from '../../../../src/time-remap.mjs';
import type { Op } from '@/api';
import { deserializeTimeRemapClipboard } from './time-remap-clipboard.ts';
import { timeRemapBlockEligibility, timeRemapSourceLength } from './time-remap-overlay.ts';
import { planTimeRemap, type EditModel, type EditPlan } from './timeline-edit.ts';
import type { TimelineBlock } from './timeline-layout.ts';

/** A remap graph owns its copy/paste keys; the timeline must not also copy the whole clip. */
export function timeRemapKeyboardBypassed(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null;
  return Boolean(element?.closest?.('[data-time-remap-graph], [data-time-remap-overlay]'));
}

/** Endpoints cannot be pasted, so a playhead outside (or exactly on) the clip is not a useful anchor. */
export function timeRemapPasteOutTime(playheadMs: number, block: Pick<TimelineBlock, 'startMs' | 'endMs'>): number | undefined {
  if (!Number.isFinite(playheadMs) || !(playheadMs > block.startMs) || !(playheadMs < block.endMs)) return undefined;
  return (playheadMs - block.startMs) / 1000;
}

/** The Timeline's Paste Attributes → Time Remap path, using the ordinary remap planner and its undo operations. */
export function timeRemapAttributesPlan(
  model: EditModel,
  block: TimelineBlock,
  payload: unknown,
  opts: { ripple: boolean; linkage?: boolean; magnet?: boolean },
): EditPlan | null {
  if (!block.clipId || !payload) return null;
  let clean;
  try { clean = deserializeTimeRemapClipboard(JSON.stringify(payload)); } catch { return null; }
  if (!clean) return null;
  const eligibility = timeRemapBlockEligibility(block, false);
  if (!eligibility.ok) return null;
  const next = pasteTimeRemap(block.timeRemap, clean, eligibility.sourceLength);
  const plan = planTimeRemap(model, block.clipId, next, opts);
  return plan.ops.length ? plan : null;
}

/* ── Reverse (播放 ▶◀ 倒放) ─────────────────────────────────────────────────────
   A clip turned around is the clip's own time remap read backwards (`reverseTimeRemap`), not a second way to hold one:
   the picture, the sound, the preview's frame table and the export all follow `timeRemap` already, so a clip reversed
   here draws backwards everywhere without a proxy file and without a byte on the disk. */

/** Why a clip cannot be turned around. */
export type ReverseRefusal = 'locked' | 'kind' | 'music' | 'static' | 'decode' | 'speed' | 'curve';

/** A clip turned around both runs backwards inside and ends before it starts; `reverse` alone is the model's own flag. */
function playsBackwards(remap: ClipTimeRemap): boolean {
  const first = remap.keyframes[0];
  const last = remap.keyframes.at(-1);
  return remap.reverse === true && Boolean(first && last && first.srcTime > last.srcTime);
}

/**
 * Whether a clip is playing backwards now: its mapping both runs backwards somewhere and ends before it starts, which
 * is what a clip turned around looks like. `reverse` alone is the model's "a run inside it goes backwards" — a shaped
 * curve may carry it either way, so the ends are what the switch is read from.
 */
export function reversedNow(block: Pick<TimelineBlock, 'timeRemap'>): boolean {
  return Boolean(block.timeRemap && playsBackwards(block.timeRemap));
}

/** A two-point straight mapping over the whole source: what Reverse writes when the clip had none. */
function straightSpan(remap: ClipTimeRemap, sourceLength: number): boolean {
  if (remap.keyframes.length !== 2) return false;
  const [first, end] = remap.keyframes;
  const cover = Math.abs(end!.srcTime - first!.srcTime);
  return first!.outTime === 0
    && Math.abs(end!.outTime - cover) < 0.002
    && Math.abs(cover - sourceLength) < 0.002
    && [first!, end!].every((point) => point.inHandle.dy === 0 && point.outHandle.dy === 0);
}

/**
 * What the clip's Reverse switch writes next, or null for "nothing on the clip, plain forward".
 *
 * A mapping that already reverses keeps its shape and is turned back; one written by Reverse over the whole source (two
 * points, no handles) goes away, so a clip reversed and turned back is the clip it was, free to take a speed curve again.
 */
export function reverseNextRemap(
  current: ClipTimeRemap | null | undefined,
  sourceLength: number,
  clipId: string,
): ClipTimeRemap | null {
  if (!current) return makeReverseTimeRemap(sourceLength, { clipId, audioFollow: true });
  if (playsBackwards(current) && straightSpan(current, sourceLength)) return null;
  return { ...reverseTimeRemap(current, sourceLength), clipId };
}

/**
 * The Timeline's Reverse entry: the undo operation that turns one clip around, or the reason it cannot be.
 *
 * One write of `timeRemap` and nothing else: a reversed mapping is exactly as long as the source it plays, so no clip
 * on the film moves and no linked clip is touched.
 */
export function reverseClipOps(
  block: TimelineBlock,
  locked: boolean,
): { ok: true; ops: Op[]; reversed: boolean; next: ClipTimeRemap | null } | { ok: false; reason: ReverseRefusal } {
  if (locked) return { ok: false, reason: 'locked' };
  if (!block.clipId || !block.loc) return { ok: false, reason: 'decode' };
  if (block.anchor?.musicEdit) return { ok: false, reason: 'music' };
  if (!(block.kind === 'video' || block.kind === 'voice' || block.kind === 'music' || block.kind === 'sfx')) {
    return { ok: false, reason: 'kind' };
  }
  if (block.anchor?.still || !block.anchor) return { ok: false, reason: 'static' };
  const sourceLength = timeRemapSourceLength(block);
  if (!(sourceLength > 0)) return { ok: false, reason: 'decode' };
  /* no mapping yet: a reversed one is only honest at the clip's own speed — a curve or a rate would be overwritten */
  if (!block.timeRemap) {
    if (block.speedCurve?.length) return { ok: false, reason: 'curve' };
    if (block.speed != null && Math.abs(block.speed - 1) > 0.0005) return { ok: false, reason: 'speed' };
  }
  const next = reverseNextRemap(block.timeRemap, sourceLength, block.clipId);
  const edits = [{ clip: block.clipId, prop: 'timeRemap', value: next }];
  /* `reversed` is the clip after the write: whether the menu's switch is on once this lands */
  return { ok: true, ops: [{ op: 'props', edits } as Op], reversed: Boolean(next && playsBackwards(next)), next };
}

/** Why a clip cannot be turned around, as the interface says it (the keys exist in all five languages). */
export const REVERSE_REFUSAL_HINT: Record<Exclude<ReverseRefusal, 'locked' | 'decode'>, string> = {
  kind: 'timeline.reverseKind',
  music: 'timeline.reverseMusic',
  static: 'timeline.reverseStatic',
  speed: 'timeline.reverseSpeed',
  curve: 'timeline.reverseCurve',
};
