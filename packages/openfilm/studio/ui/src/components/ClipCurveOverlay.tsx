/**
 * A clip's keyframe curves, drawn inside the clip itself (as Premiere Pro draws clip curves): the clip's own time runs
 * across, the property's value runs up, and the name strip at the top is left alone.
 *
 * The overlay is display-only unless the pen owns this clip, so in the select tool it never takes a press from the
 * clip (move, trim, fade, volume). With the pen it adds a point on a click on the line, drags keyframes, Alt-clicks one
 * away, and Alt-drags a bezier handle to break it from its partner. Every change is one commit of one channel, through
 * the same `pen-curve` model the rest of the editor writes; no new document shape is made.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { channelValueAt, type ChannelClip, type KeyframeChannel, type KeyframePoint } from '@/lib/keyframe-model';
import {
  insertPenPoint, movePenPoint, penEasesOf, penFilmMsAtSecond, penSecondsAtFilmMs, penStrokePoints,
  removePenPoint, setPenEase, type PenCurveEase,
} from '@/lib/pen-curve';
import { curveLineVisible, curvePointsVisible } from '@/lib/clip-curve';
import type { TimelineBlock } from '@/lib/timeline-layout';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { isTypingTarget } from './typing-target';

/** How near the line (px) a press has to be to belong to the curve rather than to the clip. */
const HIT = 8;
/** How often the path is sampled, px. */
const SAMPLE_PX = 3;
const POINT_R = 3.5;
const COLORS: Record<string, string> = { opacity: '#9fe8ff', gainDb: '#ffd166', speed: '#c3a6ff' };
const colorOf = (key: string): string => COLORS[key] ?? 'var(--accent)';

type Selected = { key: string; index: number } | null;

type Gesture =
  | { kind: 'draw'; key: string; pointerId: number; samples: KeyframePoint[]; moved: boolean }
  | { kind: 'drag'; key: string; pointerId: number; index: number; before: KeyframePoint[]; moved: boolean }
  | {
    kind: 'handle'; key: string; pointerId: number; index: number; side: 'in' | 'out';
    before: KeyframePoint[]; moved: boolean;
  };

type Bezier = readonly [number, number, number, number];

/** The named CSS eases pen curves read and write, as control points. */
const NAMED_BEZIER: Record<string, Bezier> = {
  linear: [0, 0, 1, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const round = (value: number): number => Math.round(value * 1000) / 1000;
/* a handle may overshoot its segment, but not without bound */
const handleY = (value: number): number => clamp(value, -2, 3);

/** A segment's easing as cubic-bezier control points; null for `hold` (a step has no handle). */
function bezierOf(ease: string | undefined): Bezier | null {
  if (ease === 'hold') return null;
  if (!ease) return NAMED_BEZIER.linear!;
  const named = NAMED_BEZIER[ease];
  if (named) return named;
  const found = /^cubic-bezier\(([^)]+)\)$/.exec(ease.trim());
  if (!found) return NAMED_BEZIER.linear!;
  const numbers = found[1]!.split(',').map((each) => Number.parseFloat(each.trim()));
  return numbers.length === 4 && numbers.every(Number.isFinite)
    ? [numbers[0]!, numbers[1]!, numbers[2]!, numbers[3]!]
    : NAMED_BEZIER.linear!;
}

const easeText = (bezier: Bezier): string => `cubic-bezier(${bezier.map((each) => round(each)).join(', ')})`;

export function ClipCurveOverlay({
  block, clip, channels, width, pxPerMs, top, height, trackHeight, durationSec, editable, onCommit,
}: {
  block: TimelineBlock;
  clip: ChannelClip;
  channels: readonly KeyframeChannel[];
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
  /** The pen owns this clip: presses on the curves add and move keyframes. */
  editable: boolean;
  onCommit: (channel: KeyframeChannel) => Promise<string | null>;
}) {
  const t = useT();
  const [draft, setDraft] = React.useState<{ key: string; points: KeyframePoint[] } | null>(null);
  const [selected, setSelected] = React.useState<Selected>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; key: string; index: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const gesture = React.useRef<Gesture | null>(null);
  const cleanup = React.useRef<(() => void) | null>(null);
  const svg = React.useRef<SVGSVGElement | null>(null);
  const plotW = Math.max(1, width);
  const plotH = Math.max(1, height);
  const byKey = (key: string): KeyframeChannel | null => channels.find((channel) => channel.key === key) ?? null;
  const pointsOf = (channel: KeyframeChannel): readonly KeyframePoint[] =>
    draft?.key === channel.key ? draft.points : channel.points;

  const stop = React.useCallback(() => {
    cleanup.current?.();
    cleanup.current = null;
  }, []);
  React.useEffect(() => () => stop(), [stop]);
  React.useEffect(() => {
    setDraft(null); setSelected(null); setMenu(null); setError(null);
    gesture.current = null; stop();
  }, [block.id, stop]);
  React.useEffect(() => {
    if (!(pxPerMs > 0) || !(width > 0) || !curveLineVisible(trackHeight)) return;
    if (selected && !byKey(selected.key)) setSelected(null);
  }, [channels, pxPerMs, selected, trackHeight, width]);

  const yOfValue = (channel: KeyframeChannel, value: number): number => {
    const range = channel.max - channel.min || 1;
    return clamp((1 - (value - channel.min) / range) * plotH, 0, plotH);
  };
  const valueAtY = (channel: KeyframeChannel, y: number): number => {
    const range = channel.max - channel.min;
    return channel.min + (1 - clamp(y / plotH, 0, 1)) * range;
  };
  const xOfFilmMs = (filmMs: number): number => clamp((filmMs - block.startMs) * pxPerMs, 0, plotW);
  const xOfAt = (channel: KeyframeChannel, at: number): number =>
    xOfFilmMs(penFilmMsAtSecond(block, clip, channel, at));
  const channelAtX = (channel: KeyframeChannel, x: number): number =>
    penSecondsAtFilmMs(block, clip, channel, block.startMs + clamp(x, 0, plotW) / pxPerMs);
  const localPoint = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return { x: 0, y: 0 };
    return { x: (event.clientX - box.left) * (plotW / box.width), y: (event.clientY - box.top) * (plotH / box.height) };
  };

  const commit = React.useCallback(async (channel: KeyframeChannel, points: readonly KeyframePoint[]) => {
    const why = await onCommit({ ...channel, points });
    setError(why);
  }, [onCommit]);

  const cancel = (): void => {
    gesture.current = null;
    stop();
    setDraft(null);
  };

  /** The path of one channel at the shown points, sampled on the clip's own film time. */
  const pathOf = (channel: KeyframeChannel): string => {
    const points = pointsOf(channel);
    const shown = draft?.key === channel.key ? { ...channel, points } : channel;
    const parts: string[] = [];
    for (let x = 0; x <= plotW; x += SAMPLE_PX) {
      const at = penSecondsAtFilmMs(block, clip, channel, block.startMs + x / pxPerMs);
      const value = channelValueAt(shown, at, clip);
      const y = Number.isFinite(value) ? yOfValue(channel, value) : plotH;
      parts.push(`${parts.length ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return parts.join(' ');
  };
  const paths = React.useMemo(
    () => new Map(channels.map((channel) => [channel.key, pathOf(channel)])),
    [channels, draft, plotW, plotH, block, clip, pxPerMs],
  );

  const startGesture = (
    held: Gesture,
    move: (event: PointerEvent) => void,
    up: (event: PointerEvent) => void,
  ): void => {
    stop();
    gesture.current = held;
    const onMove = (event: PointerEvent): void => move(event);
    const onUp = (event: PointerEvent): void => {
      stop();
      if (event.type === 'pointercancel') { gesture.current = null; setDraft(null); return; }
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
    const channel = byKey(held.key);
    if (!channel) return;
    const point = localPoint(event);
    const next = held.kind === 'drag'
      ? movePenPoint(channel, held.before, held.index, channelAtX(channel, point.x), valueAtY(channel, point.y), durationSec, clip)
      : dragHandle(channel, held, point, event.altKey);
    if (!held.moved && JSON.stringify(next) !== JSON.stringify(channel.points)) held.moved = true;
    held.before = next;
    setDraft({ key: channel.key, points: next });
  };

  /** A handle drag writes the segment's cubic-bezier; without Alt its partner is mirrored (Alt breaks it off). */
  const dragHandle = (
    channel: KeyframeChannel,
    held: Extract<Gesture, { kind: 'handle' }>,
    point: { x: number; y: number },
    alt: boolean,
  ): KeyframePoint[] => {
    const points = held.before.map((each) => ({ ...each }));
    const index = held.index;
    const segment = held.side === 'out' ? index : index - 1;
    const a = points[segment];
    const b = points[segment + 1];
    if (!a || !b) return points;
    const span = b.at - a.at || 1;
    const fx = clamp((channelAtX(channel, point.x) - a.at) / span, 0, 1);
    const spanValue = b.value - a.value;
    const fy = spanValue === 0 ? 0 : handleY((valueAtY(channel, point.y) - a.value) / spanValue);
    const before = bezierOf(a.ease) ?? NAMED_BEZIER.linear!;
    const next: Bezier = held.side === 'out' ? [fx, fy, before[2], before[3]] : [before[0], before[1], fx, fy];
    points[segment] = { ...a, ease: easeText(next) };
    if (!alt) {
      const other = held.side === 'out' ? segment - 1 : segment + 1;
      const oa = points[other];
      const ob = points[other + 1];
      if (oa && ob) {
        const obz = bezierOf(oa.ease) ?? NAMED_BEZIER.linear!;
        const mirrored: Bezier = held.side === 'out'
          ? [obz[0], obz[1], 1 - fx, 1 - fy]
          : [1 - fx, 1 - fy, obz[2], obz[3]];
        points[other] = { ...oa, ease: easeText(mirrored) };
      }
    }
    return points;
  };

  const finishDrag = (): void => {
    const held = gesture.current;
    gesture.current = null;
    setDraft(null);
    if (!held || held.kind === 'draw') return;
    const channel = byKey(held.key);
    if (!channel) return;
    if (JSON.stringify(held.before) !== JSON.stringify(channel.points)) void commit(channel, held.before);
  };

  const drawOn = (event: React.PointerEvent<SVGElement>, key: string): void => {
    if (!editable || event.button !== 0) return;
    const channel = byKey(key);
    if (!channel) return;
    const point = localPoint(event);
    const at = channelAtX(channel, point.x);
    if (event.ctrlKey || event.metaKey) {
      /* Ctrl/⌘ ON the line adds a point where the line is; off it, the press belongs to the clip (the disc) */
      const onLine = channelValueAt({ ...channel, points: pointsOf(channel) }, at, clip);
      if (!Number.isFinite(onLine) || Math.abs(point.y - yOfValue(channel, onLine)) > HIT) return;
      event.preventDefault(); event.stopPropagation();
      const next = insertPenPoint(channel, pointsOf(channel), at, onLine, durationSec, clip);
      if (!next) return;
      setSelected({ key: channel.key, index: next.findIndex((each) => Math.abs(each.at - at) < 0.002) });
      void commit(channel, next);
      return;
    }
    event.preventDefault(); event.stopPropagation();
    setSelected(null);
    const samples: KeyframePoint[] = [{ at, value: valueAtY(channel, point.y) }];
    startGesture(
      { kind: 'draw', key: channel.key, pointerId: event.pointerId, samples, moved: false },
      (moveEvent) => {
        const held = gesture.current;
        if (!held || held.kind !== 'draw') return;
        const target = byKey(held.key);
        if (!target) return;
        const atNow = channelAtX(target, localPoint(moveEvent).x);
        const valueNow = valueAtY(target, localPoint(moveEvent).y);
        const last = held.samples.at(-1);
        if (last && Math.abs(last.at - atNow) < 0.004 && Math.abs(last.value - valueNow) < 0.01) return;
        held.samples.push({ at: atNow, value: valueNow });
        held.moved = true;
        setDraft({ key: target.key, points: penStrokePoints(target, held.samples, durationSec, clip) });
      },
      () => {
        const held = gesture.current;
        gesture.current = null;
        setDraft(null);
        if (!held || held.kind !== 'draw') return;
        const target = byKey(held.key);
        if (!target) return;
        const points = penStrokePoints(target, held.samples, durationSec, clip);
        if (points.length >= 2 && JSON.stringify(points) !== JSON.stringify(target.points)) void commit(target, points);
      },
    );
  };

  const dragPoint = (event: React.PointerEvent<SVGElement>, channel: KeyframeChannel, index: number): void => {
    if (!editable || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const before = pointsOf(channel).map((point) => ({ ...point }));
    if (event.altKey) {
      const next = removePenPoint(before, index);
      if (next) { setSelected(null); setDraft(null); void commit(channel, next); }
      return;
    }
    setSelected({ key: channel.key, index });
    startGesture(
      { kind: 'drag', key: channel.key, pointerId: event.pointerId, index, before, moved: false },
      movePoint,
      finishDrag,
    );
  };

  const startHandle = (
    event: React.PointerEvent<SVGElement>, channel: KeyframeChannel, index: number, side: 'in' | 'out',
  ): void => {
    if (!editable || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    startGesture(
      { kind: 'handle', key: channel.key, pointerId: event.pointerId, index, side, before: pointsOf(channel).map((point) => ({ ...point })), moved: false },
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
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || !selected || gesture.current) return;
      const channel = byKey(selected.key);
      if (!channel) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const next = removePenPoint(pointsOf(channel), selected.index);
      setSelected(null); setDraft(null);
      if (next) void commit(channel, next);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editable, selected, draft, channels, commit]);

  if (!(pxPerMs > 0) || !(width > 0) || !(height > 0) || !curveLineVisible(trackHeight)) return null;
  const showPoints = curvePointsVisible(trackHeight);
  const labelOf = (channel: KeyframeChannel): string =>
    channel.key === 'opacity' ? t('timeline.pen.opacity')
      : channel.key === 'gainDb' ? t('timeline.pen.volume') : channel.label;
  const valueText = (channel: KeyframeChannel, value: number): string =>
    channel.unit === 'dB' ? `${value.toFixed(1)} dB`
      : channel.unit === '\u00d7' ? `${value.toFixed(2)}\u00d7` : `${Math.round(value * 100)}%`;

  /** The displayed position of a point's incoming/outgoing bezier handle (null when that side has none). */
  const handleAt = (
    channel: KeyframeChannel, points: readonly KeyframePoint[], index: number, side: 'in' | 'out',
  ): { x: number; y: number } | null => {
    const segment = side === 'out' ? index : index - 1;
    const a = points[segment];
    const b = points[segment + 1];
    if (!a || !b) return null;
    const bezier = bezierOf(a.ease);
    if (!bezier) return null;
    const fx = side === 'out' ? bezier[0] : bezier[2];
    const fy = side === 'out' ? bezier[1] : bezier[3];
    return {
      x: xOfAt(channel, a.at + fx * (b.at - a.at)),
      y: yOfValue(channel, a.value + fy * (b.value - a.value)),
    };
  };

  const menuChannel = menu ? byKey(menu.key) : null;
  const menuPoints = menuChannel ? pointsOf(menuChannel) : [];
  const menuItems: ContextMenuEntry[] = menu && menuChannel ? [
    {
      id: 'delete', label: t('effects.keyframe.delete'), danger: true,
      disabled: menu.index <= 0 || menu.index >= menuPoints.length - 1,
      onSelect: () => {
        const next = removePenPoint(menuPoints, menu.index);
        setMenu(null); setSelected(null); setDraft(null);
        if (next) void commit(menuChannel, next);
      },
    },
    { id: 's1', separator: true },
    {
      id: 'ease', label: t('timeline.pen.interpolation'), openWhenAllDisabled: true,
      submenu: penEasesOf(menuChannel).map((ease) => ({
        id: `ease-${ease}`, label: t(`timeline.keyframe.ease.${ease}`),
        checked: menuPoints[menu.index]?.ease === ease,
        disabled: menu.index >= menuPoints.length - 1,
        onSelect: () => {
          const points = setPenEase(menuPoints, menu.index, ease as PenCurveEase);
          setMenu(null); setDraft(null); void commit(menuChannel, points);
        },
      })),
    },
  ] : [];

  const selectedChannel = selected ? byKey(selected.key) : null;
  const selectedPoints = selectedChannel ? pointsOf(selectedChannel) : [];
  const selectedPoint = selectedChannel && selected ? selectedPoints[selected.index] : undefined;

  return (
    <div data-clip-curve-overlay="" className="pointer-events-none absolute inset-x-0 z-[4]" style={{ top, height: plotH }}>
      <svg
        ref={svg}
        viewBox={`0 0 ${plotW} ${plotH}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${t('timeline.pen.title')}: ${block.title}`}
        className="block h-full w-full touch-none"
        style={{ pointerEvents: 'none', cursor: editable ? 'crosshair' : undefined }}
      >
        {channels.map((channel) => (
          <path
            key={`line-${channel.key}`}
            data-clip-curve={channel.key}
            d={paths.get(channel.key) ?? ''}
            fill="none"
            stroke={colorOf(channel.key)}
            strokeWidth="1.5"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            opacity="0.92"
            pointerEvents="none"
          />
        ))}
        {/* the grab band: it only exists while the pen owns the clip, so a select press falls through to the clip */}
        {editable ? channels.filter((channel) => channel.kind !== 'speed').map((channel) => (
          <path
            key={`hit-${channel.key}`}
            d={paths.get(channel.key) ?? ''}
            fill="none"
            stroke="transparent"
            strokeWidth={HIT * 2}
            pointerEvents="stroke"
            style={{ cursor: 'crosshair' }}
            onPointerDown={(event) => drawOn(event, channel.key)}
          />
        )) : null}
        {showPoints ? channels.map((channel) => pointsOf(channel).map((point, index) => {
          const x = xOfAt(channel, point.at);
          if (x < -HIT || x > plotW + HIT) return null;
          const y = yOfValue(channel, point.value);
          const on = selected?.key === channel.key && selected.index === index;
          const canEdit = editable && channel.kind !== 'speed';
          return (
            <g key={`${channel.key}:${index}`}>
              {canEdit ? (
                <circle
                  cx={x} cy={y} r={HIT} fill="transparent"
                  pointerEvents="all"
                  className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(event) => dragPoint(event, channel, index)}
                  onContextMenu={(event) => {
                    event.preventDefault(); event.stopPropagation();
                    setSelected({ key: channel.key, index });
                    setMenu({ x: event.clientX, y: event.clientY, key: channel.key, index });
                  }}
                />
              ) : null}
              <circle
                cx={x} cy={y} r={on ? POINT_R + 0.5 : POINT_R}
                fill="var(--bg-panel)"
                stroke={on ? 'var(--text)' : colorOf(channel.key)}
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              >
                <title>{`${labelOf(channel)}: ${valueText(channel, point.value)}`}</title>
              </circle>
            </g>
          );
        })) : null}
        {editable && showPoints && selectedChannel?.kind === 'transform' && selectedPoint ? (['in', 'out'] as const).map((side) => {
          const handle = handleAt(selectedChannel, selectedPoints, selected!.index, side);
          if (!handle) return null;
          const anchorX = xOfAt(selectedChannel, selectedPoint.at);
          const anchorY = yOfValue(selectedChannel, selectedPoint.value);
          return (
            <g key={`handle-${side}`}>
              <line
                x1={anchorX} y1={anchorY} x2={handle.x} y2={handle.y}
                stroke={colorOf(selectedChannel.key)} strokeOpacity=".6" strokeWidth="1"
                vectorEffect="non-scaling-stroke" pointerEvents="none"
              />
              <circle
                data-clip-curve-handle={side}
                cx={handle.x} cy={handle.y} r={3.5}
                fill={colorOf(selectedChannel.key)} stroke="var(--bg-panel)" strokeWidth="1"
                vectorEffect="non-scaling-stroke" pointerEvents="all" className="cursor-move"
                onPointerDown={(event) => startHandle(event, selectedChannel, selected!.index, side)}
              />
            </g>
          );
        }) : null}
      </svg>
      {error ? (
        <span className="pointer-events-none absolute right-1 top-0 max-w-[70%] truncate text-[9px] text-[var(--err)]" title={error}>
          {error}
        </span>
      ) : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
