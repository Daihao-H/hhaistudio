/**
 * One clip's keyframe curve, drawn inside the clip itself (as Premiere Pro draws clip curves): the clip's own time runs
 * across, the property's value runs up, and the name strip at the top is left alone.
 *
 * A clip shows one property at a time (`channel`); a property with no keyframes is drawn as a flat `idle` line at the
 * value it plays at. The line spans exactly the clip's drawn width: its two ends sit on the clip's edges, whatever the
 * name strip or the row height does above it. Top and bottom values sit a few px inside the plot (EDGE_INSET), so a line
 * at the channel's own end — opacity 100%, a 200% speed — stays whole and can be pressed. The selected clip exposes a narrow draggable line. Elsewhere, ordinary presses still move the clip.
 *   · Ctrl/⌘-click on the line adds a keyframe there (the Premiere gesture, in the select tool too);
 *   · a right press on the line adds one where it is pressed (FL Studio's gesture; on a point its own menu opens);
 *   · dragging a keyframe changes its value (up/down) and time (left/right, on the frame grid), and dropping it on a
 *     neighbour replaces that neighbour;
 *   · dragging the line itself (no modifier) moves the whole curve up or down, point count unchanged — on
 *     an idle line that changes the clip's static value — and ⇧-dragging with the pen draws a freehand stroke;
 *   · Alt-click, Delete and the keyframe menu remove a point.
 *   · hovering the middle of a segment — anywhere between its two keyframes, on the line — shows a small up/down arrow;
 *     dragging it bends that whole segment into one curve, the points keeping their times and values. No dot marks the
 *     middle (2026-12-21): the arrow appears only under the pointer. The bend is written as one rule on the left point: a
 *     `cubic-bezier` where the model carries a rule of its own (opacity, motion, an effect parameter) and the nearest
 *     named rule where it only names one (volume, pan, whose mix reads `interp` in ffmpeg too).
 * Interpolation is linear, smooth, a step (`hold`), or the shape a bend gives it. Every change is one commit of one
 * channel, through the same `pen-curve` model the rest of the editor writes; no new document shape.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { channelValueAt, TIME_REMAP_SPEED_KEY, type ChannelClip, type KeyframeChannel, type KeyframePoint } from '@/lib/keyframe-model';
import {
  BEND_MAX, BEND_MIN, bendPenSegment, dragPenPoint, insertPenPoint, PEN_CURVE_EASES, penFilmMsAtSecond,
  penSecondsAtFilmMs, penStrokePoints, removePenPoint, setPenEase, shiftPenPoints, type PenCurveEase,
} from '@/lib/pen-curve';
import { CURVE_EDGE_INSET, curveLineVisible, curvePointsVisible, curveSampleXs, curveValueAtY, curveYOfValue } from '@/lib/clip-curve';
import { curveColorOf, useCurveColors } from '@/lib/curve-colors';
import { snapToFrame, useTimecodeFps } from '@/lib/timecode';
import type { TimelineBlock } from '@/lib/timeline-layout';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { isTypingTarget } from './typing-target';

/** How near the line (px) a press has to be to belong to the curve rather than to the clip. */
const HIT = 8;
/**
 * How far (px) the plot keeps its top and bottom values off the clip's edges — the shared reading `curveValueAtY`
 * uses too, so a right press on the clip body and a drag on this line land on the same value.
 */
const EDGE_INSET = CURVE_EDGE_INSET;
/** How often the path is sampled, px. */
const SAMPLE_PX = 3;
const POINT_R = 3.5;
/** How near another point (px) a dragged keyframe has to be to replace it. */
const POINT_MERGE_PX = 6;
/** The hover zone of a segment's bend, px: as wide as the segment allows, this narrow vertically around its middle. */
const BEND_HIT_H = 16;

type Gesture =
  | { kind: 'draw'; pointerId: number; samples: KeyframePoint[]; moved: boolean }
  | { kind: 'drag'; pointerId: number; index: number; before: KeyframePoint[]; latest: KeyframePoint[] | null; moved: boolean }
  | {
    kind: 'shift'; pointerId: number; before: KeyframePoint[]; baseline: number; latest: KeyframePoint[] | null;
    moved: boolean;
  }
  /* the knob between two points: it bends that whole segment into one curve, the points themselves stay put */
  | {
    kind: 'bend'; pointerId: number; index: number; before: KeyframePoint[]; fraction: number; from: number;
    latest: KeyframePoint[] | null; moved: boolean;
  };

/** The menu word for each interpolation a keyframe offers. */
const EASE_LABEL: Record<PenCurveEase, string> = {
  linear: 'timeline.curve.easeLinear',
  'ease-in-out': 'timeline.curve.easeSmooth',
  hold: 'timeline.curve.easeHold',
  'ease-in': 'timeline.keyframe.ease.ease-in',
  'ease-out': 'timeline.keyframe.ease.ease-out',
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function ClipCurveOverlay({
  block, clip, channel, idle, width, pxPerMs, top, height, trackHeight, durationSec, editable, penTool, onCommit, onStatic, onPreview,
}: {
  block: TimelineBlock;
  clip: ChannelClip;
  /** The one property this clip shows. */
  channel: KeyframeChannel;
  /** No keyframes yet: the line is the value the clip plays at, drawn in the idle colour. */
  idle: boolean;
  /** The clip's drawn width, px. */
  width: number;
  pxPerMs: number;
  /** The top of the plot inside the clip (the name strip's height). */
  top: number;
  /** The plot's height, px: 0 at the bottom edge, 1 at the top. */
  height: number;
  /** The row's height: decides whether the line, the points or nothing is drawn. */
  trackHeight: number;
  durationSec: number;
  /** This clip owns the shown curve and may write it: keyframes can be added, dragged and removed. */
  editable: boolean;
  /** The pen tool is active: its own gestures (drawing the line, ⇧-strokes) join the ones above. */
  penTool: boolean;
  onStatic?: (value:number)=>Promise<string|null>;
  /** The static value of an idle opacity/volume line while it is in hand (null when the hand lets go): the clip is
   *  drawn as the line in hand says, before anything is written. */
  onPreview?: (value: number | null) => void;
  onCommit: (channel: KeyframeChannel) => Promise<string | null>;
}) {
  const t = useT();
  const fps = useTimecodeFps();
  /* the person's own colours (Settings › General › Curve colours): a change repaints every overlay at once */
  const curveColors = useCurveColors();
  const colorOf = (key: string): string => curveColorOf(curveColors, key);
  const [draft, setDraft] = React.useState<KeyframePoint[] | null>(null);
  const [selected, setSelected] = React.useState<number | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; index: number } | null>(null);
  const [readout,setReadout]=React.useState<{x:number;value:number}|null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /** The segment whose middle the pointer is on: only then does the bend show its up/down arrow. */
  const [hoverBend, setHoverBend] = React.useState<number | null>(null);
  const gesture = React.useRef<Gesture | null>(null);
  const cleanup = React.useRef<(() => void) | null>(null);
  const svg = React.useRef<SVGSVGElement | null>(null);
  const plotW = Math.max(1, width);
  const plotH = Math.max(1, height);
  const points = draft ?? channel.points;
  /** A pan is a curve like the volume's (film.html keeps panCurve on the same clock): the hand moves it, points and all. */

  const stop = React.useCallback(() => {
    cleanup.current?.();
    cleanup.current = null;
  }, []);
  const onPreviewRef = React.useRef(onPreview);
  onPreviewRef.current = onPreview;
  const preview = React.useCallback((value: number | null): void => { onPreviewRef.current?.(value); }, []);
  React.useEffect(() => () => { stop(); preview(null); }, [stop, preview]);
  React.useEffect(() => {
    setReadout(null); setDraft(null); setSelected(null); setMenu(null); setError(null);
    gesture.current = null; stop(); preview(null);
  }, [block.id, channel.clipId, channel.key, stop]);
  React.useEffect(() => {
    if (selected != null && selected >= points.length) setSelected(null);
  }, [points.length, selected]);

  const inset = Math.min(EDGE_INSET, plotH / 4);
  const plotSpan = Math.max(1, plotH - inset * 2);
  const yOfValue = (value: number): number => curveYOfValue(value, plotH, channel.min, channel.max);
  const valueAtY = (y: number): number => curveValueAtY(y, plotH, channel.min, channel.max);
  const xOfFilmMs = (filmMs: number): number => clamp((filmMs - block.startMs) * pxPerMs, 0, plotW);
  const xOfAt = (at: number): number => xOfFilmMs(penFilmMsAtSecond(block, clip, channel, at));
  const filmMsAtX = (x: number): number => block.startMs + clamp(x, 0, plotW) / pxPerMs;
  const channelAtX = (x: number): number => penSecondsAtFilmMs(block, clip, channel, filmMsAtX(x));
  /** A press's channel second, snapped to the project's frame grid (a dragged keyframe lands on a frame). */
  const channelAtSnappedX = (x: number): number =>
    penSecondsAtFilmMs(block, clip, channel, snapToFrame(filmMsAtX(x), fps));
  const localPoint = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return { x: 0, y: 0 };
    return { x: (event.clientX - box.left) * (plotW / box.width), y: (event.clientY - box.top) * (plotH / box.height) };
  };

  const commit = React.useCallback(async (next: readonly KeyframePoint[]) => {
    const why = await onCommit({ ...channel, points: next });
    setError(why);
  }, [channel, onCommit]);

  const cancel = (): void => {
    gesture.current = null;
    setReadout(null);
    stop();
    setDraft(null);
    preview(null);
  };

  /** The path of the shown points, sampled on the clip's own film time, from its left edge to its right edge. */
  const path = React.useMemo(() => {
    if (idle && !draft && (channel.key==='gainDb'||channel.key==='opacity') && points.length) {
      return 'M0,' + yOfValue(points[0].value).toFixed(1) + ' H' + plotW;
    }
    const shown = { ...channel, points };
    const parts: string[] = [];
    for (const x of curveSampleXs(plotW, SAMPLE_PX)) {
      const at = penSecondsAtFilmMs(block, clip, channel, block.startMs + x / pxPerMs);
      const value = channelValueAt(shown, at, clip);
      const y = Number.isFinite(value) ? yOfValue(value) : plotH;
      parts.push(`${parts.length ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return parts.join(' ');
  }, [channel, points, plotW, plotH, block, clip, pxPerMs, idle, draft]);

  const startGesture = (
    held: Gesture,
    move: (event: PointerEvent) => void,
    up: (event: PointerEvent) => void,
  ): void => {
    stop();
    gesture.current = held;
    const onMove = (event: PointerEvent): void => move(event);
    const onUp = (event: PointerEvent): void => {
      setReadout(null);
      stop();
      if (event.type === 'pointercancel') { gesture.current = null; setDraft(null); preview(null); return; }
      up(event);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    cleanup.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  };

  const movePoint = (event: PointerEvent): void => {
    const held = gesture.current;
    if (!held || held.kind === 'draw') return;
    const point = localPoint(event);
    if (held.kind === 'drag') {
      setReadout({x:point.x,value:valueAtY(point.y)});
      /* a keyframe let go on another point replaces it, at whichever time the pointer is nearest */
      const near = held.before.findIndex((each, i) => i !== held.index && Math.abs(xOfAt(each.at) - point.x) <= POINT_MERGE_PX);
      const at = near >= 0 ? held.before[near]!.at : channelAtSnappedX(point.x);
      const moved = dragPenPoint(channel, held.before, held.index, at, valueAtY(point.y), durationSec, clip);
      held.index = moved.index;
      held.before = moved.points;
      held.latest = moved.points;
      setSelected(moved.index);
      setDraft(moved.points);
      return;
    }
    if (held.kind === 'bend') {
      /* the knob bends the segment: pull up and the curve gets there early, pull down and it waits. One rule on the
         left point — the points keep their times and values, so it is still one curve between two keyframes. */
      const bend = channel.kind === 'volume' || channel.kind === 'pan' ? 'named' : 'bezier';
      const fraction = clamp(held.fraction - (point.y - held.from) / plotSpan, BEND_MIN + 0.001, BEND_MAX - 0.001);
      const next = bendPenSegment(held.before, held.index, fraction, bend);
      const a = held.before[held.index]!;
      const b = held.before[held.index + 1]!;
      setReadout({ x: point.x, value: a.value + (b.value - a.value) * fraction });
      held.latest = next;
      if (!held.moved && JSON.stringify(next) !== JSON.stringify(held.before)) held.moved = true;
      setDraft(next);
      return;
    }
    /* no modifier on the line: the whole curve moves up or down; the idle line is the clip's static value */
    const next = shiftPenPoints(channel, held.before, (valueAtY(point.y) - held.baseline) * (event.shiftKey ? 0.1 : 1));
    setReadout({x:point.x,value:channelValueAt({...channel,points:next},channelAtX(point.x),clip)});
    held.latest = next;
    if (!held.moved && JSON.stringify(next) !== JSON.stringify(held.before)) held.moved = true;
    setDraft(next);
    /* an idle static line in hand previews its value: the clip is drawn as loud as the line is, before it is let go */
    if (idle && onStatic && (channel.key === 'opacity' || channel.key === 'gainDb')) preview(next[0]?.value ?? null);
  };

  const finishDrag = (): void => {
    const held = gesture.current;
    gesture.current = null;
    setDraft(null);
    preview(null);
    if (!held || held.kind === 'draw') return;
    if (!held.latest || JSON.stringify(held.latest) === JSON.stringify(channel.points)) return;
    if (held.kind==='shift' && idle && onStatic && (channel.key==='opacity'||channel.key==='gainDb') && held.latest.length) {
      void onStatic(held.latest[0].value).then(why=>{if(why)setError(why);});
      return;
    }
    void commit(held.latest);
  };

  const drawOn = (event: React.PointerEvent<SVGElement>): void => {
    if (!editable || event.button !== 0) return;
    const point = localPoint(event);
    const at = channelAtX(point.x);
    if (event.ctrlKey || event.metaKey) {
      /* Ctrl/⌘ ON the line adds a point where the line is; off it, the press belongs to the clip (the disc) */
      const onLine = channelValueAt({ ...channel, points }, at, clip);
      if (!Number.isFinite(onLine) || Math.abs(point.y - yOfValue(onLine)) > HIT) return;
      event.preventDefault(); event.stopPropagation();
      const next = insertPenPoint(channel, points, at, onLine, durationSec, clip);
      if (!next) return;
      setSelected(next.findIndex((each) => Math.abs(each.at - at) < 0.002));
      void commit(next);
      return;
    }
    // The thin hit target is shared by the selector and pen.
    event.preventDefault(); event.stopPropagation();
    setSelected(null);
    const at0 = at;
    const value = valueAtY(point.y);
    if (penTool && event.shiftKey) {
      /* ⇧-drag is the pen's freehand stroke: the only way to draw more than one point at once */
      const samples: KeyframePoint[] = [{ at: at0, value }];
      startGesture(
        { kind: 'draw', pointerId: event.pointerId, samples, moved: false },
        (moveEvent) => {
          const held = gesture.current;
          if (!held || held.kind !== 'draw') return;
          const atNow = channelAtX(localPoint(moveEvent).x);
          const valueNow = valueAtY(localPoint(moveEvent).y);
          const last = held.samples.at(-1);
          if (last && Math.abs(last.at - atNow) < 0.004 && Math.abs(last.value - valueNow) < 0.01) return;
          held.samples.push({ at: atNow, value: valueNow });
          held.moved = true;
          setDraft(penStrokePoints(channel, held.samples, durationSec, clip));
        },
        () => {
          const held = gesture.current;
          gesture.current = null;
          setDraft(null);
          if (!held || held.kind !== 'draw') return;
          const next = penStrokePoints(channel, held.samples, durationSec, clip);
          if (next.length >= 2 && JSON.stringify(next) !== JSON.stringify(channel.points)) void commit(next);
        },
      );
      return;
    }
    /* a plain drag on the line shifts the whole curve (an idle line: the clip's static value) */
    startGesture(
      {
        kind: 'shift', pointerId: event.pointerId, before: channel.points.map((each) => ({ ...each })),
        baseline: value, latest: null, moved: false,
      },
      movePoint,
      finishDrag,
    );
  };

  const dragPoint = (event: React.PointerEvent<SVGElement>, index: number): void => {
    if (!editable || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const before = channel.points.map((each) => ({ ...each }));
    if (event.altKey) {
      const next = removePenPoint(before, index);
      if (next) { setSelected(null); setDraft(null); void commit(next); }
      return;
    }
    setSelected(index);
    startGesture(
      { kind: 'drag', pointerId: event.pointerId, index, before, latest: null, moved: false },
      movePoint,
      finishDrag,
    );
  };

  const startBend = (event: React.PointerEvent<SVGElement>, index: number, fraction: number): void => {
    if (!editable || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    setSelected(null);
    const point = localPoint(event);
    startGesture(
      {
        kind: 'bend', pointerId: event.pointerId, index, before: channel.points.map((each) => ({ ...each })),
        fraction, from: point.y, latest: null, moved: false,
      },
      movePoint,
      finishDrag,
    );
  };

  React.useEffect(() => {
    if (!editable) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) return;
      if (event.key === 'Escape') {
        if (gesture.current) {
          event.preventDefault(); event.stopImmediatePropagation(); cancel(); return;
        }
        setMenu(null); setSelected(null); return;
      }
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || selected == null || gesture.current) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const next = removePenPoint(points, selected);
      setSelected(null); setDraft(null);
      if (next) void commit(next);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editable, selected, points, commit]);

  if (!(pxPerMs > 0) || !(width > 0) || !(height > 0) || !curveLineVisible(trackHeight)) return null;
  const showPoints = (curvePointsVisible(trackHeight) || editable) && !idle;
  /* Every bendable segment: where the line crosses that segment's middle, and the x span its hover zone may take.
     The zone is invisible until the pointer enters it; then two small arrows (up and down) say the segment can be
     pulled. Dragging bends the whole segment into one curve; its two keyframes keep their times and values. A flat
     segment has nothing to bend, so it offers no zone. */
  const bends: { index: number; x: number; y: number; fraction: number; left: number; right: number }[] = [];
  if (editable) {
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const span = b.value - a.value;
      if (!(b.at - a.at > 0.001) || Math.abs(span) < 1e-6) continue;
      const midAt = (a.at + b.at) / 2;
      const value = channelValueAt({ ...channel, points }, midAt, clip);
      if (!Number.isFinite(value)) continue;
      const x = xOfAt(midAt);
      if (x < 3 || x > plotW - 3) continue;
      /* the zone stays clear of both keyframes' grab discs (and well outside POINT_R + 2); when two points sit too
         close for a zone of its own, offer no zone rather than one lying on top of the points */
      const fromX = xOfAt(a.at) + HIT + 2;
      const toX = xOfAt(b.at) - HIT - 2;
      const leftBound = Math.max(fromX, x - 36);
      const rightBound = Math.min(toX, x + 36);
      if (rightBound - leftBound < 10) continue;
      bends.push({
        index: i, x, y: yOfValue(value), fraction: (value - a.value) / span,
        left: leftBound, right: rightBound,
      });
    }
  }
  const labelOf = (): string => channel.key === 'opacity' ? t('timeline.curve.opacity')
    : channel.key === 'gainDb' ? t('timeline.curve.volume')
      : channel.key === 'balance' ? t('timeline.curve.pan')
      : channel.key === 'translate.x' ? t('timeline.curve.positionX')
        : channel.key === 'translate.y' ? t('timeline.curve.positionY')
          : channel.key === 'scale' ? t('timeline.curve.scale')
            : channel.key === 'rotate' ? t('timeline.curve.rotate')
              : channel.key === TIME_REMAP_SPEED_KEY ? t('timeline.curve.timeRemap') : channel.label;
  const valueText = (value: number): string =>
    channel.kind === 'pan' ? (Math.abs(value) < 0.005 ? 'C' : `${value < 0 ? 'L' : 'R'} ${Math.round(Math.abs(value) * 100)}`)
      : channel.unit === 'dB' ? `${value.toFixed(1)} dB`
      : channel.unit === 'px' ? `${Math.round(value)} px`
        : channel.unit === 'deg' ? `${Math.round(value)}°`
          : channel.unit === '%' ? `${Math.round(value)}%`
            : channel.unit === '\u00d7' ? `${value.toFixed(2)}\u00d7`
              : channel.key === 'scale' ? `${value.toFixed(2)}\u00d7` : `${Math.round(value * 100)}%`;
  const timeText = (at: number): string => `${at.toFixed(2)}s`;

  const menuItems: ContextMenuEntry[] = menu ? [
    {
      id: 'delete', label: t('effects.keyframe.delete'), danger: true,
      disabled: menu.index <= 0 || menu.index >= points.length - 1,
      onSelect: () => {
        const next = removePenPoint(points, menu.index);
        setMenu(null); setSelected(null); setDraft(null);
        if (next) void commit(next);
      },
    },
    { id: 's1', separator: true },
    {
      id: 'ease', label: t('timeline.pen.interpolation'), openWhenAllDisabled: true,
      submenu: PEN_CURVE_EASES.map((ease) => ({
        id: `ease-${ease}`, label: t(EASE_LABEL[ease]),
        checked: (points[menu.index]?.ease ?? 'linear') === ease,
        disabled: menu.index >= points.length - 1,
        onSelect: () => {
          const next = setPenEase(points, menu.index, ease);
          setMenu(null); setDraft(null); void commit(next);
        },
      })),
    },
  ] : [];

  return (
    <div
      data-clip-curve-overlay=""
      data-clip-curve-editable={editable ? '' : undefined}
      data-clip-curve-pen={penTool ? '' : undefined}
      /* a keyframe of this curve is picked: Delete takes it, not the clip (the timeline asks before removing clips) */
      data-clip-curve-selected={editable && selected != null ? '' : undefined}
      className="pointer-events-none absolute inset-x-0 z-[4]"
      style={{ top, height: plotH }}
    >
      <svg
        ref={svg}
        viewBox={`0 0 ${plotW} ${plotH}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${t('timeline.pen.title')}: ${block.title}`}
        className="block h-full w-full touch-none"
        style={{ pointerEvents: 'none', cursor: editable ? 'crosshair' : undefined }}
      >
        <path
          data-clip-curve={channel.key}
          data-clip-curve-idle={idle ? '' : undefined}
          d={path}
          fill="none"
          stroke={idle ? 'var(--tl-curve-idle)' : colorOf(channel.key)}
          strokeWidth={idle ? 1.5 : 2}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          opacity="0.92"
          pointerEvents="none"
        />
        {/* The narrow grab band keeps the rest of the clip available for moves. */}
        {editable ? (
          <path
            data-clip-curve-hit=""
            d={path}
            fill="none"
            stroke="transparent"
            strokeWidth={penTool ? HIT * 2 : 7}
            pointerEvents="stroke"
            style={{ cursor: penTool ? 'crosshair' : 'ns-resize' }}
            onPointerDown={drawOn}
            /* FL's way to a keyframe: a right press on the line puts one where it is pressed. On a point the point's
               own menu still opens (its disc is drawn over the band); off the line the clip keeps its own menu. */
            onContextMenu={(event) => {
              if (!editable) return;
              event.preventDefault(); event.stopPropagation();
              const point = localPoint(event);
              const at = channelAtSnappedX(point.x);
              const next = insertPenPoint(channel, points, at, valueAtY(point.y), durationSec, clip);
              if (!next) return;
              setSelected(next.findIndex((each) => Math.abs(each.at - at) < 0.01));
              void commit(next);
            }}
          />
        ) : null}
        {showPoints && bends.length ? bends.map((bend) => {
          const hot = hoverBend === bend.index;
          return (
            <g key={`bend-${bend.index}`} data-clip-curve-bend={bend.index}>
              <rect
                data-clip-curve-bend-hit=""
                x={bend.left}
                y={bend.y - BEND_HIT_H / 2}
                width={Math.max(2, bend.right - bend.left)}
                height={BEND_HIT_H}
                fill="transparent"
                pointerEvents="all"
                style={{ cursor: 'ns-resize' }}
                onPointerEnter={() => setHoverBend(bend.index)}
                onPointerLeave={() => setHoverBend((was) => (was === bend.index ? null : was))}
                onPointerDown={(event) => startBend(event, bend.index, bend.fraction)}
                /* right-pressing the zone still adds a keyframe at the pointer: the zone is a hint, not a wall */
                onContextMenu={(event) => {
                  if (!editable) return;
                  event.preventDefault(); event.stopPropagation();
                  const point = localPoint(event);
                  const at = channelAtSnappedX(point.x);
                  const next = insertPenPoint(channel, points, at, valueAtY(point.y), durationSec, clip);
                  if (!next) return;
                  setSelected(next.findIndex((each) => Math.abs(each.at - at) < 0.01));
                  void commit(next);
                }}
              >
                <title>{t('timeline.curve.bend')}</title>
              </rect>
              {/* the arrow, only under the pointer: no dot sits on the curve between two keyframes (2026-12-21) */}
              {hot ? (
                <g pointerEvents="none">
                  <path
                    d={`M${bend.x - 3.5},${bend.y - 5} L${bend.x + 3.5},${bend.y - 5} L${bend.x},${bend.y - 9} Z`}
                    fill={colorOf(channel.key)}
                  />
                  <path
                    d={`M${bend.x - 3.5},${bend.y + 5} L${bend.x + 3.5},${bend.y + 5} L${bend.x},${bend.y + 9} Z`}
                    fill={colorOf(channel.key)}
                  />
                </g>
              ) : null}
            </g>
          );
        }) : null}
        {/* keyframes last: above both the line's grab band and the bend zones, so a press on a point grabs the point */}
        {showPoints ? points.map((point, index) => {
          const x = xOfAt(point.at);
          if (x < -HIT || x > plotW + HIT) return null;
          const y = yOfValue(point.value);
          const on = selected === index;
          return (
            <g key={`point-${index}`}>
              {editable ? (
                <circle
                  cx={x} cy={y} r={HIT} fill="transparent"
                  pointerEvents="all"
                  className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(event) => dragPoint(event, index)}
                  onContextMenu={(event) => {
                    event.preventDefault(); event.stopPropagation();
                    setSelected(index);
                    setMenu({ x: event.clientX, y: event.clientY, index });
                  }}
                />
              ) : null}
              <rect
                data-clip-curve-point={index}
                x={x-POINT_R} y={y-POINT_R} width={POINT_R*2} height={POINT_R*2} transform={'rotate(45 '+x+' '+y+')'}
                fill="var(--bg-panel)"
                stroke={on ? 'var(--text)' : colorOf(channel.key)}
                strokeWidth={on ? 2 : 1.6}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              >
                <title>{`${timeText(point.at)} \u00b7 ${labelOf()} \u00b7 ${valueText(point.value)}`}</title>
              </rect>
            </g>
          );
        }) : null}
      </svg>
      {readout && draft && <span role="status" className="pointer-events-none absolute top-0 whitespace-nowrap rounded-[6px] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[10px] tabular-nums text-[var(--text)] shadow" style={{left:Math.max(0,Math.min(width-106,readout.x+10))}}>
        {labelOf()} · {valueText(readout.value)}
      </span>}
      {error ? (
        <span className="pointer-events-none absolute right-1 top-0 max-w-[70%] truncate text-[10px] text-[var(--err)]" title={error}>
          {error}
        </span>
      ) : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
