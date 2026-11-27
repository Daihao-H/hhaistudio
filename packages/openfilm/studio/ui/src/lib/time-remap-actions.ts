import { pasteTimeRemap } from '../../../../src/time-remap.mjs';
import { deserializeTimeRemapClipboard } from './time-remap-clipboard.ts';
import { timeRemapBlockEligibility } from './time-remap-overlay.ts';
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
