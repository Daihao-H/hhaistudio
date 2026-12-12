/**
 * Insert and overwrite placement, as a pure plan (plan §6, decisions D1/D2).
 *
 * Rules this module keeps:
 *   · insert only pushes clips on the target track that start at or after the insert point; a clip the point falls
 *     inside is cut there and its tail moves on with them. Other tracks do not move;
 *   · overwrite only removes or trims what the incoming range covers. A clip spanning the whole range is cut into a
 *     head and a tail (`punch`); nothing after the range moves (D1: cut, never ripple);
 *   · a locked target fails the whole request; a target of the other family is passed over for the role's own track;
 *   · a video with sound places picture and audio separately (`planCoupledPlacement`); if either side fails, neither
 *     is applied;
 *   · a bare drop (`planDrop`) never cuts: it lands on the track it was dropped on and lies over what is there (a stack,
 *     which the runtime crossfades when it is a bare overlap), the landing moving right only as far as the stack
 *     having to stay within `CROSSFADE_MAX_MS` needs; a batch landing (`stack: false`) opens a track beside instead.
 *
 * Everything is plain data: the input arrays are never changed. `applyPlacement` turns a plan into the next clip
 * list, and `invertPlacementOps` turns its operations into the undo, so a caller can test the round trip without a
 * document or a UI.
 */
import { clampCrossfadeMs } from '../../../../../src/film-doc.mjs';
import { CROSSFADE_MIN_MS, stackShiftMs } from '../crossfade-place.ts';
import { snapToFrame } from '../timecode.ts';

/** Clips closer than this are touching: times round to the millisecond. */
export const TOUCH_MS = 1;

export type PlacementMode = 'insert' | 'overwrite';
export type PlacementRole = 'video' | 'audio';

export interface PlacementTrack {
  index: number;
  role: PlacementRole;
  locked?: boolean;
}

export interface PlacementClip {
  id: string;
  track: number;
  startMs: number;
  endMs: number;
  /** The source in point; advanced when a head is trimmed or a tail moves. */
  inMs?: number;
  /** Source ms per film ms. The document's `timeRemap` is mapped in M2; here the scalar keeps source points honest. */
  speed?: number;
  still?: boolean;
}

/** A time range on a track, with the source in point it starts at when an edit moves a head. */
export type PlacementSpan = { track: number; startMs: number; endMs: number; inMs?: number };

/**
 * One reversible edit. `clip` is the clip as it was before the operation (`split`/`punch`/`merge` carry the
 * original), so `invertPlacementOps` can restore it exactly.
 */
export type PlacementOp =
  | { kind: 'insert'; clip: PlacementClip }
  | { kind: 'remove'; clip: PlacementClip }
  | { kind: 'trim'; clip: PlacementClip; to: PlacementSpan }
  | { kind: 'move'; clip: PlacementClip; to: PlacementSpan }
  | { kind: 'split'; clip: PlacementClip; leftId: string; rightId: string; atMs: number; rightInMs?: number }
  | {
      kind: 'punch';
      clip: PlacementClip;
      leftId: string;
      rightId: string;
      cutStartMs: number;
      cutEndMs: number;
      rightInMs?: number;
    }
  | { kind: 'merge'; clip: PlacementClip; leftId: string; rightId: string };

export interface TransitionRef {
  leftClipId: string;
  rightClipId: string;
  durationMs: number;
  type: 'crossfade';
}

export interface PlacementPlan {
  mode: PlacementMode | 'place';
  role: PlacementRole;
  /** A track in the model, or a new one opened beside it. */
  track: number | { insert: number };
  startMs: number;
  durationMs: number;
  /** The incoming clip, already on its track. */
  insert: PlacementClip;
  /** Every edit the plan makes, in order, ending with the insert. */
  ops: PlacementOp[];
  /** Insert: the moves and cuts that made room. */
  pushes: PlacementOp[];
  /** Overwrite: the removes, trims and punches. */
  replaces: PlacementOp[];
  createdTrack?: { insert: number };
  crossfade?: TransitionRef;
}

export type PlacementFailure = { ok: false; reason: 'locked' | 'invalid' | 'not-found' };
export type PlacementResult = { ok: true; plan: PlacementPlan } | PlacementFailure;

export interface PlacementRequest {
  tracks: readonly PlacementTrack[];
  clips: readonly PlacementClip[];
  mode: PlacementMode;
  role: PlacementRole;
  atMs: number;
  durationMs: number;
  /** The targeted track, or null/absent for the role's default. */
  targetTrack?: number | null;
  fps?: number;
  /** D2: an automatic crossfade is on unless the caller turns it off (it only says whether the preview names one). */
  allowAutoCrossfade?: boolean;
}

/** A video that carries its own sound: picture and audio placed with one mode, atomically. */
export interface CoupledPlacementRequest {
  tracks: readonly PlacementTrack[];
  clips: readonly PlacementClip[];
  mode: PlacementMode;
  atMs: number;
  durationMs: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoTrack?: number | null;
  audioTrack?: number | null;
  fps?: number;
  allowAutoCrossfade?: boolean;
}

export type CoupledPlacementResult =
  | { ok: true; video: PlacementPlan | null; audio: PlacementPlan | null; ops: PlacementOp[] }
  | PlacementFailure;

const snap = (ms: number, fps?: number): number => (fps && fps > 0 ? snapToFrame(ms, fps) : Math.round(ms));

function invalid(): PlacementFailure {
  return { ok: false, reason: 'invalid' };
}

function validate(request: PlacementRequest): PlacementFailure | null {
  if (!Number.isFinite(request.atMs) || request.atMs < 0) return invalid();
  if (!Number.isFinite(request.durationMs) || request.durationMs <= 0) return invalid();
  if (request.role !== 'video' && request.role !== 'audio') return invalid();
  const indices = new Set<number>();
  for (const track of request.tracks) {
    if (!Number.isFinite(track.index) || indices.has(track.index)) return invalid();
    if (track.role !== 'video' && track.role !== 'audio') return invalid();
    indices.add(track.index);
  }
  const ids = new Set<string>();
  for (const clip of request.clips) {
    if (!clip.id || ids.has(clip.id)) return invalid();
    if (!Number.isFinite(clip.startMs) || !Number.isFinite(clip.endMs) || clip.endMs <= clip.startMs) return invalid();
    ids.add(clip.id);
  }
  if (request.targetTrack != null && !indices.has(request.targetTrack)) {
    return { ok: false, reason: 'not-found' };
  }
  return null;
}

const spanOf = (clip: PlacementClip): PlacementSpan => ({
  track: clip.track,
  startMs: clip.startMs,
  endMs: clip.endMs,
});

/** The source millisecond a clip shows after `offsetMs` of its own playback; a still does not advance. */
function sourceAt(clip: PlacementClip, offsetMs: number): number {
  if (clip.still) return clip.inMs ?? 0;
  return (clip.inMs ?? 0) + offsetMs * (clip.speed ?? 1);
}

const nextTrackIndex = (tracks: readonly PlacementTrack[]): { insert: number } => ({
  insert: tracks.length ? Math.max(...tracks.map((track) => track.index)) + 1 : 0,
});

/** A new lane that cannot collide with an existing one; the caller maps it to the document's own placement. */
function openTrack(tracks: readonly PlacementTrack[]): { insert: number } {
  return nextTrackIndex(tracks);
}

function isFree(clips: readonly PlacementClip[], track: number, atMs: number, durationMs: number): boolean {
  const endMs = atMs + durationMs;
  return !clips.some(
    (clip) => clip.track === track && clip.startMs < endMs - TOUCH_MS && clip.endMs > atMs + TOUCH_MS,
  );
}

type TrackChoice = { track: number | { insert: number } } | { reason: 'locked' | 'not-found' };

function chooseTrack(
  request: PlacementRequest,
  atMs: number,
  durationMs: number,
  mode: PlacementMode | 'place',
): TrackChoice {
  /* `place` chooses like `insert`; the drop rule itself decides between a crossfade and a new lane */
  const effectiveMode: PlacementMode = mode === 'place' ? 'insert' : mode;
  const explicit = request.targetTrack ?? null;
  if (explicit != null) {
    const target = request.tracks.find((track) => track.index === explicit);
    if (!target) return { reason: 'not-found' };
    if (target.role === request.role) {
      if (target.locked) return { reason: 'locked' };
      return { track: target.index };
    }
  }
  const roleTracks = request.tracks.filter((track) => track.role === request.role);
  if (!roleTracks.length) return { track: openTrack(request.tracks) };
  const unlocked = roleTracks.filter((track) => !track.locked);
  if (!unlocked.length) return { reason: 'locked' };
  const byIndex = [...unlocked].sort((a, b) => a.index - b.index);
  if (request.role === 'video') {
    /* picture prefers the lowest lane (V1); insert may push it, overwrite needs room */
    const lowest = byIndex[byIndex.length - 1]!;
    if (effectiveMode === 'insert') return { track: lowest.index };
    const free = [...byIndex].reverse().find((track) => isFree(request.clips, track.index, atMs, durationMs));
    return { track: free ? free.index : openTrack(request.tracks) };
  }
  if (effectiveMode === 'insert') return { track: byIndex[0]!.index };
  const free = byIndex.find((track) => isFree(request.clips, track.index, atMs, durationMs));
  return { track: free ? free.index : openTrack(request.tracks) };
}

function pieceId(base: string, used: ReadonlySet<string>, suffix: string): string {
  const candidate = `${base}~${suffix}`;
  if (!used.has(candidate)) return candidate;
  let n = 2;
  while (used.has(`${candidate}${n}`)) n += 1;
  return `${candidate}${n}`;
}

function insertOps(
  clips: readonly PlacementClip[],
  track: number,
  atMs: number,
  durationMs: number,
  used: ReadonlySet<string>,
): PlacementOp[] {
  const ops: PlacementOp[] = [];
  const onTrack = clips
    .filter((clip) => clip.track === track)
    .sort((a, b) => a.startMs - b.startMs);
  for (const clip of onTrack) {
    if (clip.endMs <= atMs) continue;
    if (clip.startMs >= atMs) {
      ops.push({
        kind: 'move',
        clip: { ...clip },
        to: { track, startMs: clip.startMs + durationMs, endMs: clip.endMs + durationMs },
      });
      continue;
    }
    /* the insert point falls inside: the head stays, the tail moves on with everything after it */
    const leftId = pieceId(clip.id, used, 'a');
    const rightId = pieceId(clip.id, used, 'b');
    ops.push({ kind: 'split', clip: { ...clip }, leftId, rightId, atMs, rightInMs: sourceAt(clip, atMs - clip.startMs) });
    ops.push({
      kind: 'move',
      clip: { ...clip, id: rightId, startMs: atMs, endMs: clip.endMs },
      to: { track, startMs: atMs + durationMs, endMs: clip.endMs + durationMs },
    });
  }
  return ops;
}

function overwriteOps(
  clips: readonly PlacementClip[],
  track: number,
  atMs: number,
  durationMs: number,
  used: ReadonlySet<string>,
): PlacementOp[] {
  const endMs = atMs + durationMs;
  const ops: PlacementOp[] = [];
  const onTrack = clips
    .filter((clip) => clip.track === track)
    .sort((a, b) => a.startMs - b.startMs);
  for (const clip of onTrack) {
    const start = clip.startMs;
    const end = clip.endMs;
    if (end <= atMs || start >= endMs) continue;
    if (start >= atMs && end <= endMs) {
      ops.push({ kind: 'remove', clip: { ...clip } });
      continue;
    }
    if (start < atMs && end > endMs) {
      ops.push({
        kind: 'punch',
        clip: { ...clip },
        leftId: pieceId(clip.id, used, 'a'),
        rightId: pieceId(clip.id, used, 'b'),
        cutStartMs: atMs,
        cutEndMs: endMs,
        rightInMs: sourceAt(clip, endMs - start),
      });
      continue;
    }
    if (start < atMs) {
      ops.push({
        kind: 'trim',
        clip: { ...clip },
        to: { track, startMs: start, endMs: atMs, inMs: clip.inMs ?? 0 },
      });
      continue;
    }
    ops.push({
      kind: 'trim',
      clip: { ...clip },
      to: { track, startMs: endMs, endMs: end, inMs: sourceAt(clip, endMs - start) },
    });
  }
  return ops;
}

function planOf(
  request: PlacementRequest,
  mode: PlacementMode | 'place',
  track: number | { insert: number },
  atMs: number,
  durationMs: number,
  edits: PlacementOp[],
  extra: { crossfade?: TransitionRef } = {},
): PlacementPlan {
  const used = new Set(request.clips.map((clip) => clip.id));
  const trackIndex = typeof track === 'number' ? track : track.insert;
  const insert: PlacementClip = {
    id: pieceId(`new-${trackIndex}-${atMs}`, used, '1'),
    track: trackIndex,
    startMs: atMs,
    endMs: atMs + durationMs,
  };
  const insertOp: PlacementOp = { kind: 'insert', clip: insert };
  const ops = [...edits, insertOp];
  return {
    mode,
    role: request.role,
    track,
    startMs: atMs,
    durationMs,
    insert,
    ops,
    pushes: mode === 'insert' ? edits : [],
    replaces: mode === 'overwrite' ? edits : [],
    ...(typeof track === 'number' ? {} : { createdTrack: track }),
    ...(extra.crossfade ? { crossfade: extra.crossfade } : {}),
  };
}

export function planPlacement(request: PlacementRequest): PlacementResult {
  const failure = validate(request);
  if (failure) return failure;
  const atMs = snap(request.atMs, request.fps);
  const durationMs = Math.max(1, snap(request.durationMs, request.fps));
  const chosen = chooseTrack(request, atMs, durationMs, request.mode);
  if ('reason' in chosen) return { ok: false, reason: chosen.reason };
  const used = new Set(request.clips.map((clip) => clip.id));
  const edits =
    typeof chosen.track === 'number'
      ? request.mode === 'insert'
        ? insertOps(request.clips, chosen.track, atMs, durationMs, used)
        : overwriteOps(request.clips, chosen.track, atMs, durationMs, used)
      : [];
  return { ok: true, plan: planOf(request, request.mode, chosen.track, atMs, durationMs, edits) };
}

/**
 * The default drop rule: nothing is cut. The clip lands on the track it was dropped on, over what is there when that
 * time is taken — a stack on one track, which the runtime crossfades when it is a bare overlap. The landing moves right
 * only as far as the stack being longer than `CROSSFADE_MAX_MS` needs: no track is opened, nothing is lost, and the drop
 * is never refused. `stack: false` is the batch landing (a brush, a run of files, a template): it keeps the old rule,
 * a track beside when the time is taken.
 */
export function planDrop(
  request: Omit<PlacementRequest, 'mode'> & { mode?: 'place'; stack?: boolean },
): PlacementResult {
  const failure = validate({ ...request, mode: 'insert' });
  if (failure) return failure;
  let atMs = snap(request.atMs, request.fps);
  const durationMs = Math.max(1, snap(request.durationMs, request.fps));
  const chosen = chooseTrack({ ...request, mode: 'insert' }, atMs, durationMs, 'place');
  if ('reason' in chosen) return { ok: false, reason: chosen.reason };
  const stacking = request.stack !== false;
  if (stacking && typeof chosen.track === 'number') {
    atMs += stackShiftMs(request.clips.filter((clip) => clip.track === chosen.track), atMs, atMs + durationMs);
  }
  const plan = planOf(
    { ...request, mode: 'insert' },
    'place',
    chosen.track,
    atMs,
    durationMs,
    [],
  );
  if (typeof chosen.track !== 'number') return { ok: true, plan };
  const track = chosen.track;
  const endMs = atMs + durationMs;
  const overlapping = request.clips.filter(
    (clip) =>
      clip.track === track &&
      clip.startMs < endMs - TOUCH_MS &&
      clip.endMs > atMs + TOUCH_MS,
  );
  if (!overlapping.length) return { ok: true, plan };
  /* the stack stays: the preview says what the runtime will fade (the overlap itself), unless the switch is off */
  if (stacking) {
    if (request.allowAutoCrossfade !== false) {
      /* the transition named is the longest overlap there is (a clip over two fades into both; the band only needs one) */
      const other = overlapping.reduce((best, clip) =>
        Math.min(endMs, clip.endMs) - Math.max(atMs, clip.startMs) > Math.min(endMs, best.endMs) - Math.max(atMs, best.startMs) ? clip : best);
      const overlapMs = clampCrossfadeMs(Math.min(endMs, other.endMs) - Math.max(atMs, other.startMs));
      if (overlapMs >= CROSSFADE_MIN_MS) {
        const incomingFirst = atMs <= other.startMs;
        plan.crossfade = {
          leftClipId: incomingFirst ? plan.insert.id : other.id,
          rightClipId: incomingFirst ? other.id : plan.insert.id,
          durationMs: overlapMs,
          type: 'crossfade',
        };
      }
    }
    return { ok: true, plan };
  }
  return {
    ok: true,
    plan: planOf({ ...request, mode: 'insert' }, 'place', openTrack(request.tracks), atMs, durationMs, []),
  };
}

/**
 * A video file with its own sound: the picture and the audio are placed with the same mode and time, each on its
 * own track. A failure on either side fails both — the caller has not applied anything yet.
 */
export function planCoupledPlacement(request: CoupledPlacementRequest): CoupledPlacementResult {
  if (!request.hasVideo && !request.hasAudio) return invalid();
  const video = request.hasVideo
    ? planPlacement({
        tracks: request.tracks,
        clips: request.clips,
        mode: request.mode,
        role: 'video',
        atMs: request.atMs,
        durationMs: request.durationMs,
        targetTrack: request.videoTrack ?? null,
        fps: request.fps,
        allowAutoCrossfade: request.allowAutoCrossfade,
      })
    : null;
  if (video && !video.ok) return video;
  const afterVideo = video ? applyPlacement(request.clips, video.plan.ops) : request.clips;
  const audio = request.hasAudio
    ? planPlacement({
        tracks: request.tracks,
        clips: afterVideo,
        mode: request.mode,
        role: 'audio',
        atMs: request.atMs,
        durationMs: request.durationMs,
        targetTrack: request.audioTrack ?? null,
        fps: request.fps,
        allowAutoCrossfade: request.allowAutoCrossfade,
      })
    : null;
  if (audio && !audio.ok) return audio;
  return {
    ok: true,
    video: video ? video.plan : null,
    audio: audio ? audio.plan : null,
    ops: [...(video ? video.plan.ops : []), ...(audio ? audio.plan.ops : [])],
  };
}

/** The next clip list; the input is not changed. */
export function applyPlacement(
  clips: readonly PlacementClip[],
  ops: readonly PlacementOp[],
): PlacementClip[] {
  let out = clips.map((clip) => ({ ...clip }));
  for (const op of ops) {
    switch (op.kind) {
      case 'insert':
        out = [...out, { ...op.clip }];
        break;
      case 'remove':
        out = out.filter((clip) => clip.id !== op.clip.id);
        break;
      case 'trim':
        out = out.map((clip) => {
          if (clip.id !== op.clip.id) return clip;
          const next: PlacementClip = { ...clip, startMs: op.to.startMs, endMs: op.to.endMs };
          if (op.to.inMs === undefined) delete next.inMs;
          else next.inMs = op.to.inMs;
          return next;
        });
        break;
      case 'move':
        out = out.map((clip) =>
          clip.id === op.clip.id
            ? { ...clip, track: op.to.track, startMs: op.to.startMs, endMs: op.to.endMs }
            : clip,
        );
        break;
      case 'split': {
        const index = out.findIndex((clip) => clip.id === op.clip.id);
        if (index < 0) break;
        const original = out[index]!;
        const left: PlacementClip = { ...original, id: op.leftId, endMs: op.atMs };
        const right: PlacementClip = {
          ...original,
          id: op.rightId,
          startMs: op.atMs,
          ...(op.rightInMs === undefined ? {} : { inMs: op.rightInMs }),
        };
        out = [...out.slice(0, index), left, right, ...out.slice(index + 1)];
        break;
      }
      case 'punch': {
        const index = out.findIndex((clip) => clip.id === op.clip.id);
        if (index < 0) break;
        const original = out[index]!;
        const left: PlacementClip = { ...original, id: op.leftId, endMs: op.cutStartMs };
        const right: PlacementClip = {
          ...original,
          id: op.rightId,
          startMs: op.cutEndMs,
          ...(op.rightInMs === undefined ? {} : { inMs: op.rightInMs }),
        };
        out = [...out.slice(0, index), left, right, ...out.slice(index + 1)];
        break;
      }
      case 'merge': {
        const indexes = [out.findIndex((clip) => clip.id === op.leftId), out.findIndex((clip) => clip.id === op.rightId)]
          .filter((index) => index >= 0)
          .sort((a, b) => a - b);
        if (indexes.length !== 2) break;
        const at = indexes[0]!;
        out = [...out.slice(0, at), { ...op.clip }, ...out.slice(indexes[1]! + 1)];
        break;
      }
    }
  }
  return out;
}

/** The undo, in reverse order: applying it to `applyPlacement`'s result restores the original list. */
export function invertPlacementOps(ops: readonly PlacementOp[]): PlacementOp[] {
  const inverted: PlacementOp[] = [];
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    const op = ops[i]!;
    switch (op.kind) {
      case 'insert':
        inverted.push({ kind: 'remove', clip: { ...op.clip } });
        break;
      case 'remove':
        inverted.push({ kind: 'insert', clip: { ...op.clip } });
        break;
      case 'trim':
        inverted.push({
          kind: 'trim',
          clip: { ...op.clip, track: op.to.track, startMs: op.to.startMs, endMs: op.to.endMs },
          to: { ...spanOf(op.clip), inMs: op.clip.inMs },
        });
        break;
      case 'move':
        inverted.push({
          kind: 'move',
          clip: { ...op.clip, track: op.to.track, startMs: op.to.startMs, endMs: op.to.endMs },
          to: spanOf(op.clip),
        });
        break;
      case 'split':
      case 'punch':
        inverted.push({ kind: 'merge', clip: { ...op.clip }, leftId: op.leftId, rightId: op.rightId });
        break;
      case 'merge':
        throw new Error('a merge is already an undo; invert the split or punch it undoes instead');
    }
  }
  return inverted;
}
