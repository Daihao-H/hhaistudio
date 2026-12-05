/** A pen-tool curve strip above the timeline: draw, drag and keyframe the selected clip's opacity or volume. */
import * as React from 'react';
import { useT } from '@/i18n';
import { channelValueAt, type ChannelClip, type KeyframeChannel, type KeyframePoint } from '@/lib/keyframe-model';
import {
  insertPenPoint, movePenPoint, penChannelOf, penEasesOf, penFilmMsAtSecond, penSecondsAtFilmMs, penStrokePoints,
  removePenPoint, setPenEase, type PenCurveEase, type PenCurveKind,
} from '@/lib/pen-curve';
import type { TimelineBlock } from '@/lib/timeline-layout';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import { isTypingTarget } from './typing-target';

const HEIGHT = 56;
const LABEL_W = 112;
const HIT = 8;

type Gesture =
  | { kind: 'draw'; pointerId: number; samples: KeyframePoint[]; moved: boolean }
  | { kind: 'drag'; pointerId: number; index: number; before: KeyframePoint[]; moved: boolean };

export function PenCurveStrip({
  block, clip, keyframes, durationMs, leftMs, widthMs, pxPerMs, playheadMs, onCommit, disabled = false,
}: {
  block: TimelineBlock;
  clip: ChannelClip;
  keyframes?: Record<string, string>;
  durationMs: number;
  leftMs: number;
  widthMs: number;
  pxPerMs: number;
  playheadMs: number;
  onCommit: (channel: KeyframeChannel) => Promise<string | null>;
  disabled?: boolean;
}) {
  const t = useT();
  const visual = block.kind === 'mg' || block.kind === 'video';
  const audible = block.kind === 'voice' || block.kind === 'sfx' || block.kind === 'music' || Boolean(block.ownAudio);
  const choices = React.useMemo<PenCurveKind[]>(() => {
    if (visual && audible) return ['opacity', 'volume'];
    return visual ? ['opacity'] : ['volume'];
  }, [audible, visual]);
  const [kind, setKind] = React.useState<PenCurveKind>(choices[0] ?? 'opacity');
  const [draft, setDraft] = React.useState<KeyframePoint[] | null>(null);
  const [selected, setSelected] = React.useState<number | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; index: number } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const gesture = React.useRef<Gesture | null>(null);
  const svg = React.useRef<SVGSVGElement | null>(null);
  const durationSec = durationMs / 1000;
  const channel = React.useMemo(() => penChannelOf(clip, keyframes, kind, durationSec), [clip, keyframes, kind, durationSec]);
  const shown = React.useMemo<KeyframeChannel | null>(() => channel && draft ? { ...channel, points: draft } : channel, [channel, draft]);

  React.useEffect(() => {
    setKind(choices[0] ?? 'opacity'); setDraft(null); setSelected(null); setMenu(null); setError(null);
    gesture.current = null;
  }, [block.id, choices]);
  React.useEffect(() => () => {
    const held = gesture.current;
    if (held && svg.current?.hasPointerCapture(held.pointerId)) svg.current.releasePointerCapture(held.pointerId);
  }, []);

  const commit = React.useCallback(async (next: KeyframeChannel) => {
    const why = await onCommit(next);
    setError(why);
  }, [onCommit]);

  const cancel = React.useCallback(() => {
    const held = gesture.current;
    gesture.current = null;
    if (held && svg.current?.hasPointerCapture(held.pointerId)) svg.current.releasePointerCapture(held.pointerId);
    setDraft(null);
  }, []);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) return;
      if (event.key === 'Escape') {
        if (gesture.current) {
          event.preventDefault(); event.stopImmediatePropagation(); cancel(); return;
        }
        setMenu(null); setSelected(null); return;
      }
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || !shown || selected == null || gesture.current) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const next = removePenPoint(shown.points, selected);
      setSelected(null); setDraft(null);
      if (next) void commit({ ...shown, points: next });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [cancel, commit, selected, shown]);

  const viewportPx = Math.max(1, widthMs * pxPerMs);
  const clipLeft = Math.max(0, (block.startMs - leftMs) * pxPerMs);
  const clipRight = Math.min(viewportPx, (block.endMs - leftMs) * pxPerMs);
  const innerLeft = Math.max(clipLeft, 0);
  const innerRight = Math.min(clipRight, viewportPx);
  const path = React.useMemo(() => {
    if (!shown || !(innerRight > innerLeft)) return '';
    const parts: string[] = [];
    for (let x = innerLeft; x <= innerRight; x += 3) {
      const at = penSecondsAtFilmMs(block, clip, shown, leftMs + x / pxPerMs);
      const value = channelValueAt(shown, at, clip);
      const y = Math.max(0, Math.min(HEIGHT, (1 - (value - shown.min) / (shown.max - shown.min || 1)) * HEIGHT));
      parts.push(`${parts.length ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return parts.join(' ');
  }, [block, clip, innerLeft, innerRight, leftMs, pxPerMs, shown]);

  if (!shown) return null;
  const label = kind === 'opacity' ? t('timeline.pen.opacity') : t('timeline.pen.volume');
  const valueAtY = (y: number): number => {
    const p = Math.max(0, Math.min(1, y / HEIGHT));
    return shown.min + (1 - p) * (shown.max - shown.min);
  };
  const yOfValue = (value: number): number => {
    const p = (value - shown.min) / (shown.max - shown.min || 1);
    return Math.max(0, Math.min(HEIGHT, (1 - p) * HEIGHT));
  };
  const filmMsAtX = (x: number): number => leftMs + Math.max(innerLeft, Math.min(innerRight, x)) / pxPerMs;
  const channelAtX = (x: number): number => penSecondsAtFilmMs(block, clip, shown, filmMsAtX(x));
  const localPoint = (event: React.PointerEvent<SVGElement>): { x: number; y: number } => {
    const box = svg.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) * (box.width ? viewportPx / box.width : 1), y: (event.clientY - box.top) * (box.height ? HEIGHT / box.height : 1) };
  };
  const filmPoints = shown.points.map((point) => ({ ...point, at: penFilmMsAtSecond(block, clip, shown, point.at) / 1000 }));

  const updateDraw = (event: React.PointerEvent<SVGSVGElement>): void => {
    const held = gesture.current;
    if (!held || held.kind !== 'draw') return;
    const at = channelAtX(localPoint(event).x);
    const value = valueAtY(localPoint(event).y);
    const last = held.samples.at(-1);
    if (last && Math.abs(last.at - at) < 0.004 && Math.abs(last.value - value) < 0.01) return;
    held.samples.push({ at, value });
    held.moved = true;
    setDraft(penStrokePoints(shown, held.samples, durationSec, clip));
  };
  const updateDrag = (event: React.PointerEvent<SVGSVGElement>): void => {
    const held = gesture.current;
    if (!held || held.kind !== 'drag') return;
    const point = localPoint(event);
    const next = movePenPoint(shown, held.before, held.index, channelAtX(point.x), valueAtY(point.y), durationSec, clip);
    if (JSON.stringify(next) !== JSON.stringify(held.before)) held.moved = true;
    held.before = next;
    setDraft(next);
  };
  const finish = (event: React.PointerEvent<SVGSVGElement>, write: boolean): void => {
    const held = gesture.current;
    gesture.current = null;
    if (svg.current?.hasPointerCapture(event.pointerId)) svg.current.releasePointerCapture(event.pointerId);
    if (!held) { setDraft(null); return; }
    if (write && held.moved) {
      const points = held.kind === 'draw'
        ? penStrokePoints(shown, held.samples, durationSec, clip)
        : held.before;
      setDraft(null);
      if (points.length >= 2) void commit({ ...shown, points });
    } else setDraft(null);
  };

  const menuItems: ContextMenuEntry[] = menu ? [
    { id: 'delete', label: t('effects.keyframe.delete'), danger: true,
      disabled: menu.index <= 0 || menu.index >= shown.points.length - 1,
      onSelect: () => {
        const next = removePenPoint(shown.points, menu.index);
        setMenu(null); setSelected(null); setDraft(null);
        if (next) void commit({ ...shown, points: next });
      } },
    { id: 's1', separator: true },
    { id: 'ease', label: t('timeline.pen.interpolation'), openWhenAllDisabled: true,
      submenu: penEasesOf(shown).map((ease) => ({
      id: `ease-${ease}`, label: t(`timeline.keyframe.ease.${ease}`), checked: shown.points[menu.index]?.ease === ease,
      disabled: menu.index >= shown.points.length - 1,
      onSelect: () => {
        const points = setPenEase(shown.points, menu.index, ease as PenCurveEase);
        setMenu(null); setDraft(null); void commit({ ...shown, points });
      },
    })) },
  ] : [];

  return (
    <div data-pen-curve-strip="" className="relative shrink-0 border-t bg-[var(--bg-panel)]" style={{ borderColor: 'var(--border)' }}>
      <div className="flex h-6 items-center gap-2 px-2 text-[10px] text-[var(--text-muted)]" style={{ background: 'var(--bg-field)' }}>
        <span className="font-medium">{t('timeline.pen.title')}</span>
        {choices.length > 1 ? choices.map((choice) => (
          <button key={choice} type="button" disabled={disabled} onClick={() => { setKind(choice); setSelected(null); setDraft(null); }}
            className={`rounded px-1.5 py-0.5 ${kind === choice ? 'bg-[var(--bg-hover)] font-semibold text-[var(--accent)]' : ''}`}>
            {t(choice === 'opacity' ? 'timeline.pen.opacity' : 'timeline.pen.volume')}
          </button>
        )) : <span>{label}</span>}
        <span className="truncate">{block.title}</span>
        <span className="ml-auto truncate text-[var(--text-faint)]">{t('timeline.pen.hint')}</span>
        {error ? <span className="truncate text-[var(--err)]" title={error}>{error}</span> : null}
      </div>
      <div className="flex">
        <div className="shrink-0 border-r px-2 py-1 text-[10px] text-[var(--text-muted)]" style={{ width: LABEL_W, borderColor: 'var(--border)' }}>{label}</div>
        <svg ref={svg} data-pen-curve-svg="" viewBox={`0 0 ${viewportPx} ${HEIGHT}`} preserveAspectRatio="none"
          role="img" aria-label={`${t('timeline.pen.title')}: ${block.title}`}
          className="block min-w-0 flex-1 touch-none" style={{ width: viewportPx, height: HEIGHT, cursor: disabled ? 'default' : 'crosshair' }}
          onPointerDown={(event) => {
            if (disabled || event.button !== 0 || !shown) return;
            const point = localPoint(event);
            if (point.x < innerLeft || point.x > innerRight) return;
            event.preventDefault(); event.stopPropagation();
            if (event.ctrlKey || event.metaKey) {
              const at = channelAtX(point.x);
              const value = channelValueAt(shown, at, clip);
              if (Math.abs(point.y - yOfValue(value)) > HIT) return;
              const next = insertPenPoint(shown, shown.points, at, value, durationSec, clip);
              if (next) { setSelected(next.findIndex((p) => Math.abs(p.at - at) < 0.002)); setDraft(null); void commit({ ...shown, points: next }); }
              return;
            }
            const at = channelAtX(point.x);
            gesture.current = { kind: 'draw', pointerId: event.pointerId, samples: [{ at, value: valueAtY(point.y) }], moved: false };
            svg.current?.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => { if (gesture.current?.kind === 'draw') updateDraw(event); else if (gesture.current?.kind === 'drag') updateDrag(event); }}
          onPointerUp={(event) => finish(event, true)}
          onPointerCancel={(event) => finish(event, false)}
          onContextMenu={(event) => event.preventDefault()}>
          <rect x={innerLeft} y={0} width={Math.max(0, innerRight - innerLeft)} height={HEIGHT} fill="var(--accent)" opacity="0.04" pointerEvents="none" />
          <line x1={clipLeft} x2={clipLeft} y1={0} y2={HEIGHT} stroke="var(--border)" pointerEvents="none" />
          <line x1={clipRight} x2={clipRight} y1={0} y2={HEIGHT} stroke="var(--border)" pointerEvents="none" />
          <line x1={(playheadMs - leftMs) * pxPerMs} x2={(playheadMs - leftMs) * pxPerMs} y1={0} y2={HEIGHT} stroke="var(--text)" opacity="0.5" pointerEvents="none" />
          <path d={path} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" pointerEvents="none" />
          {filmPoints.map((point, index) => {
            const x = (point.at * 1000 - leftMs) * pxPerMs;
            if (x < -HIT || x > viewportPx + HIT) return null;
            const y = yOfValue(point.value);
            return (
              <g key={`${point.at}:${index}`}>
                <circle cx={x} cy={y} r={HIT} fill="transparent" className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(event) => {
                    if (disabled || event.button !== 0) return;
                    event.preventDefault(); event.stopPropagation(); setSelected(index);
                    gesture.current = { kind: 'drag', pointerId: event.pointerId, index, before: shown.points.map((p) => ({ ...p })), moved: false };
                    svg.current?.setPointerCapture(event.pointerId);
                  }}
                  onContextMenu={(event) => {
                    if (disabled) return;
                    event.preventDefault(); event.stopPropagation(); setSelected(index); setMenu({ x: event.clientX, y: event.clientY, index });
                  }} />
                <circle cx={x} cy={y} r={3.5} fill="var(--bg-panel)" stroke={selected === index ? 'var(--text)' : 'var(--accent)'} strokeWidth="1.5" vectorEffect="non-scaling-stroke" pointerEvents="none">
                  <title>{`${label}: ${kind === 'volume' ? `${point.value.toFixed(1)} dB` : `${Math.round(point.value * 100)}%`}`}</title>
                </circle>
              </g>
            );
          })}
        </svg>
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
