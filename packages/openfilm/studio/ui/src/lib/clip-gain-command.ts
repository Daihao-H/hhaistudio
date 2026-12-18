/**
 * AI-00: one editing command, shared by every entry — "lower the selected clips by 3 dB".
 *
 * The command works on a clip's own material gain (film.html's `volume`, or its `volumeCurve` when it has one):
 * never on a track, the mix bus, the master output, fades or any other field. It takes the project id, the baseline
 * film revision, stable clip ids, a delta and its unit; every entry (clip menu, keyboard, command palette) calls
 * this same planner, so they cannot drift in validation, unit conversion or field precision.
 *
 * Precision and limits are the project's own: linear volume is rounded to the thousandth and capped to 0–500%
 * (`lib/loudness` `dbToVolume`, `volumeAfterDb`), curve points stay inside −60…+12 dB on the 0.1 dB steps the curve
 * editor writes (`lib/volume-curve-overlay`). A muted clip (volume 0) stays muted. A clip with a volume curve is
 * never changed silently: the caller first asks the user whether to shift the whole curve or adjust only the static
 * base, and the original curve is always kept either way.
 *
 * Pure: no React, no DOM, no network. The caller writes the returned ops in one edit (one undo step).
 */
import { hasVolume, volumeAfterDb, volumeOf } from './clip-volume.ts';
import { dbToVolume, volumeToDb } from './loudness.ts';
import type { Op } from '../api';

export const GAIN_COMMAND_ID = 'clip.gain.lower3db';
export const GAIN_COMMAND_DELTA_DB = -3;
export const GAIN_COMMAND_UNIT = 'dB' as const;

export type GainSource = 'menu' | 'shortcut' | 'palette';
export type GainCurveMode = 'shift' | 'base';
export type GainCurvePoint = { at: number; gainDb: number; interp?: 'hold' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' };

/** A selected clip as the command sees it, built from the timeline block and its track. */
export interface GainTarget {
  /** Stable clip id in film.html. */
  clipId: string;
  /** Timeline block kind (video, mg, voice, sfx, music). */
  kind: string;
  ownAudio?: boolean;
  volume?: number;
  volumeCurve?: readonly GainCurvePoint[];
  /** On a locked track: the whole group is refused. */
  locked?: boolean;
}

/** What every entry passes to the one command. */
export interface LowerGainInput {
  projectId: string;
  baseRev: string | null;
  clipIds: readonly string[];
  deltaDb: number;
  unit: 'dB';
  source: GainSource;
  /** Required for a clip that already carries a volume curve: shift the curve, or change the static base only. */
  curveMode?: GainCurveMode;
}

export type GainRefusalReason =
  | 'invalid-input'
  | 'no-selection'
  | 'stale-revision'
  | 'missing-clip'
  | 'not-editable'
  | 'locked'
  | 'curve-choice'
  | 'no-change';

export interface GainChange {
  clipId: string;
  prop: 'volume' | 'volumeCurve';
  /** Unit of the raw before/after values: a linear ratio for `volume`, dB points for `volumeCurve`. */
  valueUnit: 'ratio' | 'dB';
  before: number | GainCurvePoint[];
  after: number | GainCurvePoint[];
  /** The clip's gain in dB before/after (for a curve, the first point's gain). */
  beforeDb: number;
  afterDb: number;
}

export interface GainPlan {
  ok: true;
  ops: Op[];
  /** Ops that put the edited fields back as they were (the undo of this one edit). */
  undoOps: Op[];
  changes: GainChange[];
  /** Clips in the selection that were valid but needed no write (silent stays silent, or already at the limit). */
  unchanged: { clipId: string; reason: 'silent' | 'no-change' }[];
}

export interface GainRefusal {
  ok: false;
  reason: GainRefusalReason;
  clipIds?: string[];
}

export type GainPlanResult = GainPlan | GainRefusal;

/** A curve shifted by `deltaDb`, points kept in order, gain rounded to 0.1 dB and clamped to −60…+12 dB. */
export function shiftCurve(curve: readonly GainCurvePoint[], deltaDb: number): GainCurvePoint[] {
  return curve.map((point) => {
    const gainDb = Math.min(12, Math.max(-60, Math.round((point.gainDb + deltaDb) * 10) / 10));
    return { at: point.at, gainDb, ...(point.interp && point.interp !== 'linear' ? { interp: point.interp } : {}) };
  });
}

const sameCurve = (a: readonly GainCurvePoint[], b: readonly GainCurvePoint[]): boolean =>
  a.length === b.length && a.every((p, i) => p.at === b[i]!.at && p.gainDb === b[i]!.gainDb && (p.interp ?? 'linear') === (b[i]!.interp ?? 'linear'));

/**
 * Plan the command. `targets` is the selection (by stable clip id); `currentRev` is the film revision the caller
 * holds. The whole selection is validated before any write: if one clip is on a locked track, is not a clip with a
 * gain, or is gone, the group is refused with that reason rather than partly written.
 */
export function planLowerGain(input: LowerGainInput, targets: readonly GainTarget[], currentRev: string | null): GainPlanResult {
  if (typeof input.projectId !== 'string' || !input.projectId || input.unit !== 'dB'
      || !Number.isFinite(input.deltaDb) || input.deltaDb === 0) {
    return { ok: false, reason: 'invalid-input' };
  }
  if (!input.clipIds.length) return { ok: false, reason: 'no-selection' };
  if (typeof input.baseRev !== 'string' || !input.baseRev || (currentRev != null && input.baseRev !== currentRev)) {
    return { ok: false, reason: 'stale-revision' };
  }
  const byId = new Map(targets.map((target) => [target.clipId, target]));
  const ids = [...new Set(input.clipIds)];
  if (ids.some((id) => !id)) return { ok: false, reason: 'missing-clip' };
  /* validate the whole group first: no partial write */
  for (const id of ids) {
    const target = byId.get(id);
    if (!target) return { ok: false, reason: 'missing-clip', clipIds: [id] };
    if (!hasVolume({ kind: target.kind, ownAudio: target.ownAudio })) return { ok: false, reason: 'not-editable', clipIds: [id] };
    if (target.locked) return { ok: false, reason: 'locked', clipIds: [id] };
  }
  const curved = ids.filter((id) => {
    const curve = byId.get(id)!.volumeCurve;
    return Array.isArray(curve) && curve.length > 0;
  });
  if (curved.length && !input.curveMode) return { ok: false, reason: 'curve-choice', clipIds: curved };

  const edits: { clip: string; prop: 'volume' | 'volumeCurve'; value: number | GainCurvePoint[] }[] = [];
  const undoEdits: { clip: string; prop: 'volume' | 'volumeCurve'; value: number | GainCurvePoint[] | null }[] = [];
  const changes: GainChange[] = [];
  const unchanged: GainPlan['unchanged'] = [];
  for (const id of ids) {
    const target = byId.get(id)!;
    const curve = target.volumeCurve && target.volumeCurve.length ? target.volumeCurve : null;
    if (curve) {
      if (input.curveMode === 'shift') {
        const before = curve.map((point) => ({ ...point }));
        const after = shiftCurve(curve, input.deltaDb);
        if (sameCurve(before, after)) { unchanged.push({ clipId: id, reason: 'no-change' }); continue; }
        edits.push({ clip: id, prop: 'volumeCurve', value: after });
        undoEdits.push({ clip: id, prop: 'volumeCurve', value: before });
        changes.push({ clipId: id, prop: 'volumeCurve', valueUnit: 'dB', before, after, beforeDb: before[0]!.gainDb, afterDb: after[0]!.gainDb });
      } else {
        /* adjust the static base only; the curve (which overrides the base while it is present) is left untouched */
        const before = volumeOf({ kind: target.kind, volume: target.volume });
        const after = volumeAfterDb(before, input.deltaDb);
        if (after === before) { unchanged.push({ clipId: id, reason: before === 0 ? 'silent' : 'no-change' }); continue; }
        edits.push({ clip: id, prop: 'volume', value: after });
        undoEdits.push({ clip: id, prop: 'volume', value: target.volume === undefined ? null : target.volume });
        changes.push({ clipId: id, prop: 'volume', valueUnit: 'ratio', before, after, beforeDb: volumeToDb(before), afterDb: volumeToDb(after) });
      }
      continue;
    }
    const before = volumeOf({ kind: target.kind, volume: target.volume });
    const after = volumeAfterDb(before, input.deltaDb);
    if (after === before) { unchanged.push({ clipId: id, reason: before === 0 ? 'silent' : 'no-change' }); continue; }
    edits.push({ clip: id, prop: 'volume', value: after });
    undoEdits.push({ clip: id, prop: 'volume', value: target.volume === undefined ? null : target.volume });
    changes.push({ clipId: id, prop: 'volume', valueUnit: 'ratio', before, after, beforeDb: volumeToDb(before), afterDb: volumeToDb(after) });
  }
  if (!edits.length) return { ok: false, reason: 'no-change' };
  const ops = [{ op: 'props', edits }] as Op[];
  const undoOps = [{ op: 'props', edits: undoEdits }] as Op[];
  return { ok: true, ops, undoOps, changes, unchanged };
}

/** Whether a linear volume is within the project's own range (0–500%). */
export const inVolumeRange = (volume: number): boolean => volume >= 0 && volume <= 5;

/** The linear gain for `deltaDb` applied to `beforeLinear`: exposed for tests and labels. */
export const gainAfter = (beforeLinear: number, deltaDb: number): number => dbToVolume(volumeToDb(beforeLinear) + deltaDb);
