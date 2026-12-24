/**
 * Dragging on the timeline: a clip moved (the copy key held: a copy where it is let go; ⇧ over another clip: an overlap
 * on its track), an edge trimmed (⇧: into its neighbor, an overlap), a speed changed by an edge. Press, follow the
 * pointer, write the result to film.html on release.
 *
 * Clips are a projection of the evaluated film, not data to change freely: release sends an edit and the timeline
 * redraws from the film that comes back. Two consequences:
 *   · while dragging only the local preview changes — a drag is hundreds of pointer moves;
 *   · after release the clips stay where they were let go until the new layout arrives, instead of jumping back
 *     first (which looks like a failed drag).
 *
 * What a gesture does to the other clips is planned by lib/timeline-edit (the main track's magnet, linkage, linked
 * clips), every frame, so the clips it pushes or carries are drawn where they will be before release; release sends
 * that plan, one write and one undo step.
 *
 * The idle / pending / dragging gesture with a 5 px threshold follows mature editors: without it, clicking a clip
 * would be a zero-length drag that writes the same value back.
 */
import * as React from 'react';

import type { Op } from '@/api';
import {
  applyDrag,
  dragLifted,
  flushShiftMs,
  groupLaneShift,
  laneChangeLifted,
  MIN_BLOCK_MS,
  moveDestFor,
  rangeOverlaps,
  snapTargetsFor,
  SNAP_THRESHOLD_PX,
  trimFence,
  type Block,
  type BlockMove,
  type DragMode,
  type DropBand,
  type DropLane,
  type SnapTarget,
  type TrackDrop,
} from '@/lib/timeline-drag';
import {
  linkedIds,
  magnetOn,
  planEdges,
  planMove,
  planRippleTrim,
  planSpeed,
  planSwap,
  planSwapGroups,
  putDownMode,
  sourceLeftMs,
  type EditModel,
  type EditPlan,
  type MoveMode,
  type TrackDest,
} from '@/lib/timeline-edit';
import { edgeHeld, speedDragEdge, speedForLength, speedRoomMs } from '@/lib/clip-speed';
import { planCopies } from '@/lib/timeline-clipboard';
import { swapCompanions, swapGestureIntent } from '@/lib/swap-intent';
import { switchesOf, type TimelinePrefs } from '@/lib/timeline-prefs';
import type { TimelineBlock, TimelineTrack } from '@/lib/timeline-layout';

/**
 * What a press on the timeline does: move a clip, trim one of its edges, or change its speed by one of its edges (the
 * clip toolbar's Speed: the clip keeps its source, its length follows the edge; lib/clip-speed).
 */
export type GestureMode = DragMode | 'speed-start' | 'speed-end' | 'slip';

/**
 * The tracks as places to drop. `except` are the clips in hand (the dragged one and the selection moving with it):
 * they are not obstacles — the group is leaving.
 */
/** A sound's clip (a voice, an effect, music): it goes on sound tracks alone. */
const isSound = (b: { kind: string }) => b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music';

function dropLanesOf(lanes: readonly TimelineTrack[], except: readonly string[]): DropLane[] {
  const skip = new Set(except);
  const occupied = new Map<number, { id: string; startMs: number; endMs: number }[]>();
  for (const lane of lanes) {
    if (lane.docIndex == null) continue;
    const ranges = occupied.get(lane.docIndex) ?? [];
    for (const b of lane.blocks) if (!skip.has(b.id)) ranges.push({ id: b.clipId ?? b.id, startMs: b.startMs, endMs: b.endMs });
    occupied.set(lane.docIndex, ranges);
  }
  return lanes.map((lane) => ({
    ...(lane.docIndex != null ? { docIndex: lane.docIndex } : {}),
    ...(lane.locked ? { locked: true } : {}),
    ...(lane.role === 'audio' ? { sound: true } : {}),
    occupied: lane.docIndex == null ? [] : occupied.get(lane.docIndex) ?? [],
  }));
}

/** What the label beside the pointer says while trimming or changing a speed. */
export interface GestureTip {
  kind: 'trim' | 'ripple' | 'slip' | 'speed';
  /** The clip's speed now, for a speed. */
  speed?: number;
  /** How far the edge, the cut, the content or the clip moved (film ms). */
  deltaMs: number;
  /** The clip's length now, for a trim. */
  lengthMs?: number;
  /** A trim that reached the end of the clip's source on that side: it can go no further. */
  sourceEnd?: boolean;
  /** Where to show it: this film time, on this row. */
  atMs: number;
  lane: number;
}

/** A drag in progress: the timeline draws the clips here, and the snap guide. */
export interface DragPreview {
  id: string;
  /**
   * Where the clip follows the pointer (a move: not clamped, not snapped). The landing is separate (`landStartMs`):
   * the clip follows the hand, the landing mark shows where release puts it.
   */
  startMs: number;
  endMs: number;
  snappedTo: SnapTarget | null;
  /** The selection moving along, by the same offset. */
  moves: BlockMove[];
  /** Where release puts it. Meaningful only when `droppable`. */
  landStartMs: number;
  landEndMs: number;
  landMoves: readonly BlockMove[];
  /** Vertical offset following the pointer: a lifted clip really leaves its row. 0 for the rest. */
  offsetY: number;
  /** The row under the pointer; out of range is -1 / lanes.length. */
  hoverLane: number;
  band: DropBand;
  /** Where release puts a single clip (a group: `laneDelta`). */
  drop: TrackDrop;
  /** Rows the whole group moves (negative = up); 0 = no track change. Only for groups. */
  laneDelta: number;
  /** The clips that change track → film.html index. */
  trackMoves: readonly { id: string; trackIndex: number }[];
  /** Whether it can go here. Only then is a landing drawn and release written; otherwise the clip goes back. */
  droppable: boolean;
  /** Released: this only holds the clips' places until the write lands (and only while the old layout is shown). */
  landed: boolean;
  mode: GestureMode;
  /** A move that copies (⌥ at the press, ⇧ held): the clips stay and copies land where they are let go. */
  copying: boolean;
  /** ⌃⌥ over another clip: that clip is the one to trade places with, drawn marked. */
  swapTargetId: string | null;
  /** ⌃⌥ cannot trade this target: a multi-selection, or a locked/caption target. */
  swapBlocked: 'multi' | 'unavailable' | null;
  /** A move: put down (a taken spot opens a track) or inserted (pushing what follows on). */
  editMode: MoveMode;
  /** Clips in hand the move puts on a new track because their spot is taken: block id → the track's film.html place. */
  opens: ReadonlyMap<string, number>;
  /** An insert onto a track: where it goes in (a line is drawn there). */
  insertAtMs: number | null;
  /** Where the clips the edit pushes, trims or cuts are drawn meanwhile, by block id; null: it goes. */
  ghosts: ReadonlyMap<string, { startMs: number; endMs: number } | null>;
  tip: GestureTip | null;
}

export interface BlockDrag {
  preview: DragPreview | null;
  /** Where to draw a clip while a gesture changes it; null when it does not. `gone`: the edit takes it out. */
  placedOf: (id: string) => { startMs: number; endMs: number; gone?: boolean } | null;
  /** Writing the edit (film.html changing, the film evaluating again). */
  saving: boolean;
  error: string | null;
  /**
   * Attached to the clip body and its edges. `selected`: the clips moving along (a move). The copy key held (Settings ›
   * Keyboard shortcuts, ⌥ by default) copies, and may be pressed or let go mid-drag. ⇧ on a move over taken time lies the
   * clips over it, ⇧ on an edge trims into the neighbor. ⌥ held pauses snapping for the gesture.
   */
  start: (e: React.PointerEvent, block: TimelineBlock, mode: GestureMode, selected?: readonly string[], opts?: { ripple?: boolean }) => void;
  /** Whether a clip can move / be trimmed: decides handles and cursors. */
  can: (block: TimelineBlock) => { move: boolean; resize: boolean };
  dismissError: () => void;
  /** Drops the gesture in hand, pressed or dragging: nothing is written. */
  cancel: () => void;
}

/** Whether the pointer is over the panel of the app around Studio (lib/host.ts `panel`). */
function overHostPanel(ev: PointerEvent): boolean {
  return Boolean(document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-studio-host-panel]'));
}

/** The clips in hand a plan puts on a new track: block id → the track's film.html place. */
function opensOf(
  plan: EditPlan | null,
  blockOfClip: ReadonlyMap<string, TimelineBlock>,
  inHand: ReadonlySet<string>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [clipId, at] of plan?.placed ?? []) {
    const b = blockOfClip.get(clipId);
    if (b && inHand.has(b.id) && at && typeof at.track === 'object') out.set(b.id, at.track.insert);
  }
  return out;
}

/** The history label of a gesture, naming the clip (see OperationHistory's stepText). */
function stepOf(mode: GestureMode, ripple: boolean, clipId: string): string {
  const key = mode === 'move' ? 'history.stepMoved'
    : mode === 'slip' ? 'history.stepSlipped'
      : mode === 'speed-start' || mode === 'speed-end' ? 'history.stepSpeed'
        : ripple ? 'history.stepRippleTrimmed' : 'history.stepTrimmed';
  return `${key}|${clipId}`;
}

export function useBlockDrag(opts: {
  /** Every clip on the timeline (snapping uses their edges). */
  allBlocks: readonly TimelineBlock[];
  /** The same clips, by row. */
  lanes: readonly TimelineTrack[];
  /** The same clips as an edit sees them (lib/timeline-edit). */
  model: EditModel;
  playheadMs: number;
  /** More times to snap to: the markers (ms). */
  snapPointsMs?: readonly number[];
  pxPerMs: number;
  /** The timeline's switch: snapping. */
  prefs: TimelinePrefs;
  /** The timeline's scroller: it scrolls by itself when a drag reaches its left or right edge. */
  scrollEl?: React.RefObject<HTMLElement | null>;
  /** The row and band under the pointer. Without it a clip can only slide along its own row. */
  laneHitAtY?: (clientY: number) => { lane: number; band: DropBand };
  /** The selection: dragging one of it moves its independent clips; its selected links stay with their own clip. */
  selectedIds?: readonly string[];
  /** Write the plan's operations, as one edit. Null = done; a sentence = it did not go through. */
  onCommit?: (ops: Op[], label: string) => Promise<string | null>;
  /**
   * Clips moved out of the timeline and let go over the panel of the app around Studio (its chat,
   * `[data-studio-host-panel]`): the move is dropped and these clips are handed to it instead.
   */
  onDropOut?: (blocks: TimelineBlock[]) => void;
  /**
   * The copies of a copy gesture are written: where each landed (film times), and the clips there before it (their ids
   * in film.html). Lets the timeline pick the copies once the film that has them is drawn — they are new clips.
   */
  onCopied?: (spans: readonly { startMs: number; endMs: number }[], before: ReadonlySet<string>) => void;
  /** A swap could not pair every link, or a multi-selection could not swap: show the reason after release. */
  onSwapNotice?: (kind: 'multi' | 'unpaired') => void;
}): BlockDrag {
  const [storedPreview, setPreview] = React.useState<(DragPreview & { pendingProjection?: string }) | null>(null);
  // Evaluated keys include mutable track/clip indexes. A new projection can
  // reuse the dragged key for a different clip, even before the save resolves.
  const projection = React.useMemo(() => JSON.stringify(opts.lanes.map(lane => [
    lane.docIndex, lane.blocks.map(block => [block.id, block.clipId, block.loc]),
  ])), [opts.lanes]);
  const preview = storedPreview?.landed && storedPreview.pendingProjection !== projection
    ? null : storedPreview;
  // Retire before paint, and permanently: rollback must not revive an old drag.
  React.useLayoutEffect(() => {
    if (storedPreview && !preview) setPreview(p => p === storedPreview ? null : p);
  }, [storedPreview, preview]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const cancelGesture = React.useRef<(() => void) | null>(null);
  const pendingSaves = React.useRef(0);
  React.useEffect(() => () => cancelGesture.current?.(), []);

  /* read on every frame of a drag but new on every render: kept in a ref so the listeners are not re-attached (which
     would drop the drag in progress) */
  const latest = React.useRef({ ...opts, projection });
  latest.current = { ...opts, projection };

  const can = React.useCallback((block: TimelineBlock) => {
    const locked = latest.current.lanes.some(
      (lane) => lane.locked && lane.blocks.some((b) => b.id === block.id),
    );
    const writable = Boolean(latest.current.onCommit) && !locked && Boolean(block.clipId);
    return {
      move: writable && Boolean((block.loc || block.cue) && block.anchor?.move),
      resize: writable && Boolean((block.loc || block.cue) && block.anchor?.resize),
    };
  }, []);

  const start = React.useCallback((
    e: React.PointerEvent,
    block: TimelineBlock,
    mode: GestureMode,
    selected?: readonly string[],
    opts?: { ripple?: boolean },
  ) => {
    if (e.button !== 0) return;
    if (mode.startsWith('speed-') && block.speedCurve?.length) return;
    const able = can(block);
    if (mode === 'move' || mode === 'slip' ? !able.move : !able.resize) return;

    cancelGesture.current?.();
    setError(null);

    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    const pointerTarget = e.currentTarget;
    const { pxPerMs, lanes, allBlocks, model, prefs } = latest.current;
    if (!(pxPerMs > 0)) return;
    // Keep receiving move/up when the pointer crosses a preview iframe.
    try { pointerTarget.setPointerCapture(pointerId); } catch { /* Detached target. */ }
    const startScrollLeft = latest.current.scrollEl?.current?.scrollLeft ?? 0;
    const startScrollTop = latest.current.scrollEl?.current?.scrollTop ?? 0;
    /* the film time under the hand at the press: an insert goes before or after the clip under it */
    const grabMs = block.startMs + (startX - pointerTarget.getBoundingClientRect().left) / pxPerMs;
    /* a speed's edge goes where a trim's would; then the clip keeps its source instead of its speed */
    const speedEdge: 'start' | 'end' | null = mode === 'speed-start' ? 'start' : mode === 'speed-end' ? 'end' : null;
    /* a slip is measured like a trim for the threshold and the source fences, but keeps the clip where it is */
    const edgeMode: DragMode = mode === 'speed-start' ? 'trim-start'
      : mode === 'speed-end' ? 'trim-end' : mode === 'slip' ? 'trim-start' : mode;
    const geom: Block = { id: block.id, startMs: block.startMs, endMs: block.endMs };
    /* a trim also leaves out where the dragged edge is now: with clips end to end the neighbor's edge sits right
       there and would hold the edge in place (see snapTargetsFor) */
    const edgeMs = edgeMode === 'trim-end' ? block.endMs
      : edgeMode === 'trim-start' ? block.startMs
        : undefined;
    const locked = new Set(lanes.filter((lane) => lane.locked).flatMap((lane) => lane.blocks.map((b) => b.id)));
    const blockOfClip = new Map(allBlocks.flatMap((b) => (b.clipId ? [[b.clipId, b] as const] : [])));
    const writable = (b: TimelineBlock | undefined): b is TimelineBlock => Boolean(b?.loc && b.clipId && b.anchor?.move && !locked.has(b.id));
    /* every linked clip id, including locked or otherwise immovable ones: a swap must refuse, not silently drop them */
    const linkedClipIdsOf = (b: TimelineBlock): string[] => (b.clipId
      ? linkedIds(model, [b.clipId]).filter((id) => id !== b.clipId)
      : []);
    const linkedBlocksOf = (b: TimelineBlock): TimelineBlock[] => linkedClipIdsOf(b)
      .map((id) => blockOfClip.get(id)).filter((one): one is TimelineBlock => Boolean(one));
    const partnersOf = (b: TimelineBlock): TimelineBlock[] => linkedBlocksOf(b).filter(writable);
    /* the rest of the independent selection (⇧ click adds, and the group drags along); selected links stay with their clip */
    const linkedBlockIds = mode === 'move' ? linkedBlocksOf(block).map((b) => b.id) : [];
    const companions = mode === 'move'
      ? swapCompanions(selected ?? latest.current.selectedIds ?? [], block.id, linkedBlockIds)
      : [];
    /* the clips linked to this one: a move takes them along, and a swap trades them with the target's */
    const linked = mode === 'move' ? partnersOf(block) : [];
    const crowd = mode === 'move'
      ? [...new Set([...companions, ...linked.map((b) => b.id)])]
        .map((id) => allBlocks.find((b) => b.id === id)).filter(writable)
      : [];
    const partners = mode === 'move' ? [] : partnersOf(block);
    const ids = [block.clipId!, ...(mode === 'move' ? crowd : partners).map((b) => b.clipId!)];

    const homeLaneIndex = lanes.findIndex((lane) => lane.blocks.some((b) => b.id === block.id));
    const homeLane = homeLaneIndex >= 0 ? lanes[homeLaneIndex] : undefined;
    const singleLanes = dropLanesOf(lanes, [block.id]);
    const groupLanes = crowd.length ? dropLanesOf(lanes, [block.id, ...crowd.map((b) => b.id)]) : singleLanes;
    const snapCache = new Map<string, SnapTarget[]>();
    /* a trim stops at the neighbors on the clip's own track (every row of it) */
    const fence = edgeMode === 'trim-start' || edgeMode === 'trim-end' ? trimFence(geom, singleLanes[homeLaneIndex]?.occupied ?? []) : undefined;
    /* the tool can force a ripple; otherwise the main track's magnet decides, and only for a real trim */
    const ripple = (opts?.ripple ?? magnetOn(model, homeLane?.docIndex, prefs.magnet))
      && (edgeMode === 'trim-start' || edgeMode === 'trim-end');

    let dragging = false;
    /* A horizontal drag keeps its row until the pointer deliberately travels vertically. Once unlocked, the pointer
       chooses the row for the rest of the gesture, so a little jitter cannot flip it back and forth. */
    let laneUnlocked = false;
    let last: DragPreview | null = null;
    let lastPlan: EditPlan | null = null;
    /* a swap in hand (⌃⌥ over another clip): its history step says so */
    let swapped = false;
    let swapPaired: boolean | null = null;
    let lastEv: PointerEvent | null = null;
    /* ⌥ while moving: snapping paused for the gesture */
    let altNow = false;
    /* ⇧: a trim overlaps (and a move over taken time); ⌃ / ⌘: the copy key, whichever Settings set. Any may be pressed
       or let go mid-drag */
    let shiftNow = e.shiftKey;
    let ctrlNow = e.ctrlKey;
    let metaNow = e.metaKey;
    let ripplingNow = ripple;
    let edgeRaf = 0;

    /** A plan's places by block id (the halves an edit cuts off are not blocks yet: not drawn until written). */
    const ghostsOf = (plan: EditPlan, except: ReadonlySet<string>): Map<string, { startMs: number; endMs: number } | null> => {
      const out = new Map<string, { startMs: number; endMs: number } | null>();
      for (const [clipId, placed] of plan.placed) {
        const b = blockOfClip.get(clipId);
        if (!b || except.has(b.id)) continue;
        out.set(b.id, placed ? { startMs: placed.startMs, endMs: placed.endMs } : null);
      }
      return out;
    };

    const apply = (): void => {
      const ev = lastEv;
      if (!ev || !dragging) return;
      swapped = false;
      swapPaired = null;
      lastPlan = null;
      const { model: m, prefs: p } = latest.current;
      /* while auto-scrolling the pointer stands still: add what was scrolled, or the clip stops at the window edge */
      const scrolled = (latest.current.scrollEl?.current?.scrollLeft ?? startScrollLeft) - startScrollLeft;
      const scrolledY = (latest.current.scrollEl?.current?.scrollTop ?? startScrollTop) - startScrollTop;
      const deltaMs = (ev.clientX - startX + scrolled) / pxPerMs;
      /* ⌥ held: snapping off, so the clip goes exactly where the hand is */
      const snapping = p.snap && !altNow;
      const movingIds = [block.id, ...crowd.map((b) => b.id), ...partners.map((b) => b.id)];
      const snapKey = `${latest.current.playheadMs}`;
      if (snapping && !snapCache.has(snapKey)) {
        snapCache.clear();
        snapCache.set(snapKey, snapTargetsFor(latest.current.allBlocks, movingIds, latest.current.playheadMs, edgeMs, latest.current.snapPointsMs));
      }
      const targets: SnapTarget[] = snapping ? snapCache.get(snapKey)! : [];
      const base = {
        id: block.id, moves: [] as BlockMove[], landMoves: [] as BlockMove[], offsetY: 0, hoverLane: homeLaneIndex,
        band: 'body' as DropBand, drop: { action: 'stay' } as TrackDrop, laneDelta: 0, trackMoves: [], droppable: true,
        landed: false, mode, copying: false, editMode: 'place' as MoveMode, opens: new Map<string, number>(), insertAtMs: null,
        swapTargetId: null,
        swapBlocked: null,
      };

      if (speedEdge) {
        /* a speed: the edge goes where the hand puts it as a trim's does (snapped, stopped by the neighbors unless it
           ripples), no further than the slowest speed; the speed is the clip's source over its new length, and it and
           the clips linked to it take it as the inspector's speed does (planSpeed). Rippling, the start knob is
           measured at the end (speedDragEdge): the start stays, so the film's start is no limit */
        const room = speedRoomMs({ ...geom, speed: block.speed ?? 1 });
        const at = speedDragEdge(speedEdge, ripple, deltaMs);
        const was = at.edge === 'end' ? geom.endMs : geom.startMs;
        const out = applyDrag(geom, at.edge === 'end' ? 'trim-end' : 'trim-start', at.deltaMs,
          at.edge === speedEdge ? targets : targets.filter((tg) => Math.abs(tg.ms - was) >= 1),
          pxPerMs, at.edge === 'end' ? { tailMs: room } : { headMs: room }, undefined, ripple ? undefined : fence);
        const opts = { ripple, edge: speedEdge, ...switchesOf(p) };
        const outEdge = at.edge === 'end' ? out.endMs : out.startMs;
        /* a trim stops at the shortest clip (MIN_BLOCK_MS); a speed goes on with the hand, to the fastest there is (8 s
           of source at 100× is 80 ms) */
        const handLength = at.edge === 'end' ? geom.endMs + at.deltaMs - geom.startMs : geom.endMs - geom.startMs - at.deltaMs;
        const shortest = out.endMs - out.startMs <= MIN_BLOCK_MS + 0.5 && handLength < out.endMs - out.startMs;
        /* snapped, or held where it stops (the film's start, a neighbor): the speed that lands it exactly there */
        let speed = speedForLength({ ...geom, speed: block.speed ?? 1 }, shortest ? handLength : out.endMs - out.startMs,
          !shortest && (Boolean(out.snappedTo) || edgeHeld(outEdge, was + at.deltaMs)));
        let plan = planSpeed(m, ids, speed, opts);
        /* a linked clip with less room than this one: as slow as they all fit */
        if (plan.slowest != null) {
          speed = plan.slowest;
          plan = planSpeed(m, ids, speed, opts);
        }
        const own = plan.placed.get(block.clipId!);
        const startMs = own?.startMs ?? geom.startMs;
        const endMs = own?.endMs ?? geom.endMs;
        const landed = (at.edge === 'end' ? endMs : startMs) - outEdge;
        lastPlan = plan;
        document.body.style.cursor = 'ew-resize';
        last = {
          ...base,
          startMs,
          endMs,
          landStartMs: startMs,
          landEndMs: endMs,
          /* the speed it took may land the edge short of what it snapped to: then no guide */
          snappedTo: Math.abs(landed) < 1 ? out.snappedTo : null,
          ghosts: ghostsOf(plan, new Set([block.id])),
          tip: {
            kind: 'speed', speed, deltaMs: endMs - startMs - (geom.endMs - geom.startMs), lengthMs: endMs - startMs,
            atMs: speedEdge === 'end' || ripple ? endMs : startMs, lane: homeLaneIndex,
          },
        };
        setPreview(last);
        return;
      }

      if (mode === 'slip') {
        /* a slip moves the footage inside clips that stay put. planEdges clamps the shared amount to what every
           source allows, so no clip's in/out window is pushed past the end of its media (lib/timeline-edit). */
        const plan = planEdges(m, ids.map((id) => ({ id, kind: 'slip' as const })), deltaMs, switchesOf(p));
        lastPlan = plan;
        document.body.style.cursor = 'grabbing';
        last = {
          ...base,
          startMs: geom.startMs,
          endMs: geom.endMs,
          landStartMs: geom.startMs,
          landEndMs: geom.endMs,
          snappedTo: null,
          ghosts: ghostsOf(plan, new Set([block.id])),
          tip: { kind: 'slip', deltaMs: plan.deltaMs, atMs: geom.endMs, lane: homeLaneIndex },
        };
        setPreview(last);
        return;
      }

      if (mode !== 'move') {
        /* a trim: the clips stay on their rows; the plan says where every edge lands. Rippling (the main track with the
           magnet), the neighbor is no fence: it moves along. With ⇧ the neighbor is no fence either: the edge grows into
           it and the clip overlaps it (lib/timeline-edit, overlap) */
        const overlapTrim = shiftNow;
        const rippling = ripple && !overlapTrim;
        ripplingNow = rippling;
        const out = applyDrag(geom, edgeMode, deltaMs, targets, pxPerMs, block.room, undefined, rippling || overlapTrim ? undefined : fence);
        const edge = mode === 'trim-end' ? 'end' : 'start';
        const want = edge === 'end' ? out.endMs - geom.endMs : out.startMs - geom.startMs;
        const sw = overlapTrim ? { ...switchesOf(p), overlap: true } : switchesOf(p);
        const plan = rippling
          ? planRippleTrim(m, ids, edge, want, sw)
          : planEdges(m, ids.map((id) => ({ id, kind: edge })), want, sw);
        const snappedTo = plan.deltaMs === want ? out.snappedTo : null;
        const own = plan.placed.get(block.clipId!);
        /* how much source is left past that edge once it moved (pulled out, the edge moves away from the clip) */
        const left = (sourceLeftMs(m, block.clipId!, edge) ?? Infinity) - (edge === 'end' ? plan.deltaMs : -plan.deltaMs);
        const tip: GestureTip = {
          kind: rippling ? 'ripple' : 'trim', deltaMs: plan.deltaMs, lengthMs: own ? own.endMs - own.startMs : geom.endMs - geom.startMs,
          atMs: edge === 'end' || rippling ? (own?.endMs ?? geom.endMs) : (own?.startMs ?? geom.startMs), lane: homeLaneIndex,
          ...(left < 1 ? { sourceEnd: true } : {}),
        };
        lastPlan = plan;
        document.body.style.cursor = 'ew-resize';
        last = {
          ...base,
          startMs: own?.startMs ?? geom.startMs,
          endMs: own?.endMs ?? geom.endMs,
          landStartMs: own?.startMs ?? geom.startMs,
          landEndMs: own?.endMs ?? geom.endMs,
          snappedTo,
          ghosts: ghostsOf(plan, new Set([block.id])),
          tip,
        };
        setPreview(last);
        return;
      }

      /* a move: the clip follows the hand; where it lands, and what it does to what is there, is the plan's */
      if (laneChangeLifted(ev.clientY - startY)) laneUnlocked = true;
      const offsetY = laneUnlocked ? ev.clientY - startY + scrolledY : 0;
      const hit = laneUnlocked
        ? latest.current.laneHitAtY?.(ev.clientY) ?? { lane: homeLaneIndex, band: 'body' as const }
        : { lane: homeLaneIndex, band: 'body' as const };
      const out = applyDrag(geom, 'move', deltaMs, targets, pxPerMs, block.room, crowd);
      const grouped = crowd.length > 0 && homeLaneIndex >= 0;
      /* ⌃⌥ both held, over another clip: the two trade places (lib/timeline-edit planSwap); linked clips trade with
         the target's, if it has any, as a pair */
      const swapModifiers = ctrlNow && altNow;
      const pointerMs = grabMs + deltaMs;
      const target = swapModifiers && hit.lane >= 0
        ? latest.current.lanes[hit.lane]?.blocks.find((b) => b.id !== block.id
          && !linked.some((x) => x.id === b.id)
          && pointerMs >= b.startMs && pointerMs < b.endMs)
        : undefined;
      const swapIntent = swapGestureIntent(ctrlNow, altNow, 1 + companions.length, Boolean(target));
      if (target && swapIntent === 'single' && target.clipId) {
        const linkedA = linkedClipIdsOf(block);
        const linkedB = linkedClipIdsOf(target);
        const plan = linkedA.length || linkedB.length
          ? planSwapGroups(m, block.clipId!, target.clipId, linkedA, linkedB)
          : planSwap(m, block.clipId!, target.clipId);
        if (plan) {
          swapped = true;
          swapPaired = plan && 'paired' in plan && typeof plan.paired === 'boolean' ? plan.paired : null;
          lastPlan = plan;
          document.body.style.cursor = 'grabbing';
          const own = plan.placed.get(block.clipId!);
          const startMs = own?.startMs ?? target.startMs;
          const endMs = own?.endMs ?? target.startMs + (geom.endMs - geom.startMs);
          last = {
            ...base,
            startMs,
            endMs,
            landStartMs: startMs,
            landEndMs: endMs,
            /* the target clip's place, drawn there by its ghost until it is written */
            snappedTo: null,
            offsetY,
            hoverLane: hit.lane,
            band: hit.band,
            drop: { action: 'stay' },
            droppable: true,
            copying: false,
            swapTargetId: target.id,
            editMode: 'place',
            ghosts: ghostsOf(plan, new Set([block.id])),
            tip: null,
          };
          setPreview(last);
          return;
        }
      }
      if (target && swapIntent !== 'none') {
        const startMs = geom.startMs + deltaMs;
        lastPlan = null;
        document.body.style.cursor = 'not-allowed';
        last = {
          ...base,
          startMs,
          endMs: startMs + (geom.endMs - geom.startMs),
          landStartMs: startMs,
          landEndMs: startMs + (geom.endMs - geom.startMs),
          snappedTo: null,
          moves: crowd.map((b) => ({ id: b.id, startMs: b.startMs + deltaMs, endMs: b.endMs + deltaMs })),
          landMoves: crowd.map((b) => ({ id: b.id, startMs: b.startMs + deltaMs, endMs: b.endMs + deltaMs })),
          offsetY,
          hoverLane: hit.lane,
          band: hit.band,
          drop: { action: 'stay' },
          droppable: false,
          copying: false,
          swapTargetId: target.id,
          swapBlocked: swapIntent === 'blocked-multi' ? 'multi' : 'unavailable',
          ghosts: new Map(),
          tip: null,
        };
        setPreview(last);
        return;
      }
      /* a group above every row or below every row: new tracks there, one per track it came from (as one clip does) */
      const onFilm = groupLanes.filter((lane) => lane.docIndex != null);
      const groupOpens = grouped && onFilm.length
        ? hit.lane < 0 ? onFilm[0]!.docIndex! : hit.lane >= latest.current.lanes.length ? onFilm.at(-1)!.docIndex! + 1 : null
        : null;
      const shift = groupOpens != null
        ? { ok: true, delta: 0, moves: [] as { id: string; trackIndex: number }[] }
        : grouped
        ? groupLaneShift([
          { id: block.id, laneIndex: homeLaneIndex, startMs: out.startMs, endMs: out.endMs, sound: isSound(block) },
          ...crowd.map((b) => {
            const mv = out.moves.find((x) => x.id === b.id);
            return {
              id: b.id,
              laneIndex: latest.current.lanes.findIndex((lane) => lane.blocks.some((x) => x.id === b.id)),
              startMs: mv?.startMs ?? b.startMs,
              endMs: mv?.endMs ?? b.endMs,
              sound: isSound(b),
            };
          }),
        ], groupLanes, hit.lane - homeLaneIndex)
        : { ok: true, delta: 0, moves: [] as { id: string; trackIndex: number }[] };
      const drop = grouped ? { action: 'stay' as const } : moveDestFor(homeLane?.docIndex, singleLanes, hit.lane, isSound(block));
      /*
       * Looks flush: make it flush. The nearest snap target is often the playhead a few ms off a neighbor's edge —
       * under a pixel on screen, but those ms would put it on a new track (flushShiftMs). Only with snapping on, for
       * one clip, put down.
       */
      const destLane = drop.action === 'move' ? singleLanes.find((l) => l.docIndex === drop.trackIndex) : singleLanes[homeLaneIndex];
      /* the copy key held (Settings › Keyboard shortcuts, ⌥ by default): the clips land where the hand is, these stay */
      const copies = !swapModifiers && !grouped && (p.dragCopy === 'alt' ? altNow : p.dragCopy === 'ctrl' ? ctrlNow : p.dragCopy === 'meta' ? metaNow : false);
      /* ⇧ 落点被占：同轨硬叠（不切割、不新开旁轨） */
      const overlapMove = shiftNow && !copies && !grouped && drop.action !== 'insert'
        && rangeOverlaps({ startMs: out.startMs, endMs: out.endMs }, destLane?.occupied ?? []);
      /* A stack on one track is what a move onto taken time does now (planMove): the same range test says whether the
         landing meets a clip there, so the snap that kept a near-flush landing off a new track is only for free time. */
      const stacking = !grouped && drop.action !== 'insert'
        && rangeOverlaps({ startMs: out.startMs, endMs: out.endMs }, destLane?.occupied ?? []);
      const flush = !grouped && snapping && drop.action !== 'insert' && !stacking
        ? flushShiftMs({ startMs: out.startMs, endMs: out.endMs }, destLane?.occupied ?? [], SNAP_THRESHOLD_PX / pxPerMs)
        : null;
      /* a move onto another track is an overwrite (putDownMode, lib/timeline-edit): what lies under the landing is cut
         away, as any NLE's overwrite does — a cross-track landing never stacks into a crossfade (the automatic
         crossfade is a same-track move's own business) */
      const acrossTracks = drop.action === 'move' && homeLane?.docIndex != null && drop.trackIndex !== homeLane.docIndex;
      const editMode: MoveMode = putDownMode(drop.action, acrossTracks, stacking);
      /* onto the main track with the magnet it goes in between: the insert point decides, not a snap */
      const landsOn = groupOpens != null ? null : drop.action === 'move' ? drop.trackIndex : drop.action === 'stay' ? homeLane?.docIndex : null;
      /* §4.1 同一判定（planMove tailOverlapOn）：落点在主轨上"压住前段尾部"（严格越过前段起点——起点对齐不算）
         是裸重叠 → place + 自动交叉淡化，磁吸的插入预览（插入线）让位；整段盖住/含入（重排）、起点对齐且更长
         仍按磁吸插入。预览与松手提交必须一致。 */
      const tailStacking = !grouped && drop.action !== 'insert' && landsOn != null
        && (destLane?.occupied ?? []).some((r) => r.startMs < out.endMs - 1 && r.endMs > out.startMs + 1
          && out.startMs > r.startMs + 1 && out.endMs > r.endMs + 1);
      const mainInsert = !grouped && !overlapMove && !tailStacking && magnetOn(m, landsOn, p.magnet);
      const settle = editMode === 'place' && !mainInsert ? flush : null;
      const to = new Map<string, TrackDest>();
      if (drop.action === 'move') to.set(block.clipId!, drop.trackIndex);
      if (drop.action === 'insert') to.set(block.clipId!, { insert: drop.at });
      for (const mv of shift.ok ? shift.moves : []) {
        const b = mv.id === block.id ? block : crowd.find((x) => x.id === mv.id);
        if (b?.clipId) to.set(b.clipId, mv.trackIndex);
      }
      if (groupOpens != null) for (const b of [block, ...crowd]) if (b.clipId) to.set(b.clipId, { insert: groupOpens });
      const outside = overHostPanel(ev);
      const moveBy = out.startMs + (settle?.shiftMs ?? 0) - geom.startMs;
      /* the copy key held: copies land there, the clips stay (planCopies) */
      const plan = outside || drop.action === 'refuse' || !shift.ok ? null : copies
        ? planCopies(m, { ids, deltaMs: moveBy, to, pointerMs: grabMs + deltaMs, ...switchesOf(p) })
        : planMove(m, {
          ids, deltaMs: moveBy, pointerMs: grabMs + deltaMs, to, mode: editMode, ...switchesOf(p),
          ...(overlapMove ? { overlap: true } : {}),
          /* a landed stack writes fade [0, 0] only when the runtime must not fade it: ⇧, or the automatic crossfade off */
          ...(!overlapMove && (!p.autoCrossfade || shiftNow) ? { hard: true } : {}),
        });
      lastPlan = plan;
      document.body.style.cursor = outside || copies ? 'copy' : 'grabbing';
      const landed = plan?.placed.get(block.clipId!);
      const landStartMs = landed?.startMs ?? out.startMs;
      const inHand = new Set([block.id, ...crowd.map((b) => b.id)]);
      last = {
        ...base,
        startMs: geom.startMs + deltaMs,
        endMs: geom.endMs + deltaMs,
        /* a push into contact counts as a snap too: the guide shows it landed against the neighbor */
        snappedTo: plan && editMode === 'place' && !mainInsert ? (settle ? { ms: settle.edgeMs, kind: 'edge' as const } : out.snappedTo) : null,
        moves: crowd.map((b) => ({ id: b.id, startMs: b.startMs + deltaMs, endMs: b.endMs + deltaMs })),
        landStartMs,
        landEndMs: landStartMs + (geom.endMs - geom.startMs),
        landMoves: crowd.map((b) => {
          const at = plan?.placed.get(b.clipId!);
          const startMs = at?.startMs ?? b.startMs + (landStartMs - geom.startMs);
          return { id: b.id, startMs, endMs: startMs + (b.endMs - b.startMs) };
        }),
        offsetY,
        hoverLane: hit.lane,
        band: hit.band,
        drop,
        laneDelta: shift.ok ? shift.delta : 0,
        trackMoves: shift.ok ? shift.moves : [],
        droppable: Boolean(plan),
        copying: copies,
        editMode,
        opens: opensOf(plan, blockOfClip, inHand),
        insertAtMs: plan && mainInsert && drop.action !== 'insert' ? landStartMs : null,
        ghosts: plan ? ghostsOf(plan, inHand) : new Map(),
        tip: null,
      };
      setPreview(last);
    };

    /* at most one plan per frame: the pointer sends hundreds of moves a second, the screen draws one frame */
    let applyRaf = 0;
    const scheduleApply = (): void => {
      if (applyRaf) return;
      applyRaf = window.requestAnimationFrame(() => {
        applyRaf = 0;
        apply();
      });
    };
    const cancelApply = (): void => {
      if (!applyRaf) return;
      window.cancelAnimationFrame(applyRaf);
      applyRaf = 0;
    };
    /* at the scroller's left or right edge the timeline scrolls by itself, faster the further out, and keeps going
       while the pointer rests there */
    const EDGE_PX = 48;
    const nudgeScroll = (): void => {
      const el = latest.current.scrollEl?.current;
      if (!el || !lastEv || !dragging) {
        edgeRaf = 0;
        return;
      }
      const rect = el.getBoundingClientRect();
      const x = lastEv.clientX;
      let step = 0;
      if (x < rect.left + EDGE_PX) {
        const t = Math.min(1, (rect.left + EDGE_PX - x) / EDGE_PX);
        step = -Math.ceil(6 + 18 * t);
      } else if (x > rect.right - EDGE_PX) {
        const t = Math.min(1, (x - (rect.right - EDGE_PX)) / EDGE_PX);
        step = Math.ceil(6 + 18 * t);
      }
      if (!step) {
        edgeRaf = 0;
        return;
      }
      const next = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + step));
      if (next === el.scrollLeft) {
        edgeRaf = 0;
        return;
      }
      el.scrollLeft = next;
      /* already inside a frame: calculate now and drop the scheduled one */
      cancelApply();
      apply();
      edgeRaf = window.requestAnimationFrame(nudgeScroll);
    };

    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging) {
        if (!dragLifted(edgeMode, dx, dy)) return;
        dragging = true;
        document.body.style.userSelect = 'none';
      }
      lastEv = ev;
      if (mode === 'move') { altNow = ev.altKey; ctrlNow = ev.ctrlKey; metaNow = ev.metaKey; }
      shiftNow = ev.shiftKey;
      scheduleApply();
      if (!edgeRaf) edgeRaf = window.requestAnimationFrame(nudgeScroll);
    };

    /* pressing or releasing ⌥ or ⇧ sends no pointer move, yet people press one to see the result at once */
    const key = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') { ev.preventDefault(); cancel(); return; }
      if (!dragging || (ev.key !== 'Alt' && ev.key !== 'Shift' && ev.key !== 'Control' && ev.key !== 'Meta')) return;
      const on = ev.type === 'keydown';
      if (ev.key === 'Alt') {
        /* ⌥ is the move's: a trim's edges do not read it */
        if (mode !== 'move') return;
        altNow = on;
      } else if (ev.key === 'Shift') shiftNow = on;
      else if (ev.key === 'Control') ctrlNow = on;
      else metaNow = on;
      scheduleApply();
    };

    const oldCursor = document.body.style.cursor;
    const oldSelect = document.body.style.userSelect;
    const cleanup = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', pointerCancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      if (edgeRaf) window.cancelAnimationFrame(edgeRaf);
      cancelApply();
      try { if (pointerTarget.hasPointerCapture(pointerId)) pointerTarget.releasePointerCapture(pointerId); } catch { /* Unmounted target. */ }
      document.body.style.cursor = oldCursor;
      document.body.style.userSelect = oldSelect;
      if (cancelGesture.current === cancel) cancelGesture.current = null;
    };
    const cancel = (): void => { cleanup(); setPreview(null); };
    const pointerCancel = (ev: PointerEvent): void => { if (ev.pointerId === pointerId) cancel(); };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      if (dragging) {
        lastEv = ev;
        if (mode === 'move') { altNow = ev.altKey; ctrlNow = ev.ctrlKey; metaNow = ev.metaKey; }
        shiftNow = ev.shiftKey;
        cancelApply();
        apply();
      }
      cleanup();
      if (!dragging || !last) {
        setPreview(null);
        return;
      }
      if (last.swapBlocked === 'multi') {
        latest.current.onSwapNotice?.('multi');
        setPreview(null);
        return;
      }
      const dropOut = latest.current.onDropOut;
      if (mode === 'move' && dropOut && overHostPanel(ev)) {
        setPreview(null);
        dropOut([block, ...crowd]);
        return;
      }
      const commit = latest.current.onCommit;
      /* it cannot go here, or it changes nothing: nothing is written, the clip goes back. A slip needs at least a
         millisecond of real content movement — dragging by a pixel must not add an undo step for no edit. */
      const slipTooSmall = mode === 'slip' && Math.abs(last.tip?.deltaMs ?? 0) < 1;
      if (!last.droppable || slipTooSmall || !lastPlan?.ops.length || !commit) {
        setPreview(null);
        return;
      }
      const ops = lastPlan.ops;
      /* the clips stay where they were let go until the new layout is drawn */
      const held = {
        ...last,
        startMs: last.landStartMs,
        endMs: last.landEndMs,
        moves: [...last.landMoves],
        tip: null,
        landed: true,
        pendingProjection: latest.current.projection,
      };
      pendingSaves.current += 1;
      setSaving(true);
      setPreview(held);
      const copied = last.copying;
      const unpairedSwap = swapped && swapPaired === false;
      const label = copied ? `history.stepDuplicated|${block.clipId}` : swapped ? `history.stepSwapped|${block.clipId}` : stepOf(mode, ripplingNow, block.clipId!);
      /* the copies' places, and what was here before them: they are new clips to be picked once drawn */
      const spans = copied ? [...lastPlan.placed.values()].flatMap((p) => (p ? [{ startMs: p.startMs, endMs: p.endMs }] : [])) : [];
      const before = new Set(latest.current.allBlocks.flatMap((b) => (b.clipId ? [b.clipId] : [])));
      void Promise.resolve().then(() => commit(ops, label)).catch((err: unknown) => (
        err instanceof Error ? err.message : String(err)
      )).then((err) => {
        pendingSaves.current -= 1;
        setSaving(pendingSaves.current > 0);
        setError(err);
        /* clear only this drag's placeholder: the next clip may already be in hand */
        setPreview((p) => (p === held ? null : p));
        if (!err && unpairedSwap) latest.current.onSwapNotice?.('unpaired');
        if (!err && spans.length) latest.current.onCopied?.(spans, before);
      });
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', pointerCancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    cancelGesture.current = cancel;
  }, [can]);

  const dismissError = React.useCallback(() => setError(null), []);
  const cancel = React.useCallback(() => cancelGesture.current?.(), []);

  const placedOf = React.useCallback((id: string) => {
    if (!preview) return null;
    if (preview.id === id) return { startMs: preview.startMs, endMs: preview.endMs };
    const m = preview.moves.find((x) => x.id === id);
    if (m) return { startMs: m.startMs, endMs: m.endMs };
    if (!preview.ghosts.has(id)) return null;
    const ghost = preview.ghosts.get(id);
    return ghost ? { startMs: ghost.startMs, endMs: ghost.endMs } : { startMs: 0, endMs: 0, gone: true };
  }, [preview]);

  /* memoized: the timeline lists this object among what decides whether its clips redraw (see Timeline rows); a
     new literal every render would redraw every clip on every render */
  return React.useMemo(
    () => ({ preview, placedOf, saving, error, start, can, dismissError, cancel }),
    [preview, placedOf, saving, error, start, can, dismissError, cancel],
  );
}
