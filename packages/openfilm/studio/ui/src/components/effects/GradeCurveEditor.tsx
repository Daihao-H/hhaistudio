/**
 * M3-3: the four grading curves of a `color.curves` card, drawn and edited on a unit square.
 *
 * This is deliberately not `CurveEditor.tsx` (a bezier handle editor for keyframe easing) and not a keyframe channel
 * (that is a `t` clock): a grading curve maps input level to output level, with its own point syntax and its own
 * monotonicity rules. One tabbed canvas holds all four curves; each tab reads and writes one string parameter.
 *
 * Dragging only calls `onPreview` — the draft chain, never the document. Releasing calls `onCommit` once, so one drag is
 * one edit and one undo, exactly as `HuePadField` and M1-6 do. Points are kept strictly increasing in x and monotone
 * non-decreasing in y while dragging, so the table the preview reads is always safe to hand to the renderer.
 */
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { useT } from '@/i18n';
import { decodeCurve, encodeCurve, normalizeCurve, type CurvePoint } from '@/lib/effects/curves.ts';

const SIZE = 160;
const MAX_POINTS = 16;
const CHANNELS = ['rgb', 'r', 'g', 'b'] as const;
type Channel = typeof CHANNELS[number];

/** Which parameter a tab edits. `rgb` is the master curve, not a red/green/blue average. */
const KEY_OF: Record<Channel, string> = { rgb: 'master', r: 'red', g: 'green', b: 'blue' };

/** Read a curve string; a missing or malformed value reads as the straight diagonal. */
const pointsOf = (value: string): CurvePoint[] => normalizeCurve(decodeCurve(value) ?? [{ x: 0, y: 0 }, { x: 1, y: 1 }]);

/** Screen position of a point inside the square, with y up. */
const toPx = (point: CurvePoint): { x: number; y: number } => ({ x: point.x * SIZE, y: (1 - point.y) * SIZE });

/** Unit-square position of a pointer event, clamped to the canvas. */
const toUnit = (event: MouseEvent<SVGSVGElement>): CurvePoint => {
  const rect = event.currentTarget.getBoundingClientRect();
  const px = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const py = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  return { x: px, y: 1 - py };
};

/** Insert or replace a point at x, keeping x strictly increasing and y non-decreasing. */
function withPoint(points: CurvePoint[], next: CurvePoint): CurvePoint[] {
  const maxY = points.filter((p) => p.x < next.x - 1e-9).reduce((m, p) => Math.max(m, p.y), 0);
  const minY = points.filter((p) => p.x > next.x + 1e-9).reduce((m, p) => Math.min(m, p.y), 1);
  const y = Math.max(maxY, Math.min(minY, next.y));
  const found = points.findIndex((p) => Math.abs(p.x - next.x) < 1e-9);
  const out = found >= 0
    ? points.map((p, i) => i === found ? { x: p.x, y } : p)
    : [...points, { x: next.x, y }];
  return normalizeCurve(out);
}

/** Move one point by index to (x, y), clamped between its neighbours. */
function movedPoint(points: CurvePoint[], index: number, next: CurvePoint): CurvePoint[] {
  const left = index > 0 ? points[index - 1]!.x : 0;
  const right = index + 1 < points.length ? points[index + 1]!.x : 1;
  const x = Math.max(left + 1e-4, Math.min(right - 1e-4, next.x));
  const lower = index > 0 ? points[index - 1]!.y : 0;
  const upper = index + 1 < points.length ? points[index + 1]!.y : 1;
  const y = Math.max(lower, Math.min(upper, next.y));
  return points.map((p, i) => i === index ? { x, y } : p);
}

export function GradeCurveEditor({
  valueOf, onPreview, onCommit, disabled = false,
}: {
  /** Read the current string of one channel by its parameter key. */
  valueOf: (key: string) => string;
  /** Preview one channel's draft string; never writes the document. */
  onPreview: (key: string, value: string) => void;
  /** Commit one channel's string; one edit, one undo. */
  onCommit: (key: string, value: string) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [channel, setChannel] = useState<Channel>('rgb');
  const key = KEY_OF[channel];
  const original = pointsOf(valueOf(key));
  /* the draft is local until release: the document (and its undo stack) sees only the commit */
  const [draft, setDraft] = useState<CurvePoint[] | null>(null);
  const dragIndex = useRef<number | null>(null);
  const points = draft ?? original;

  const preview = (next: CurvePoint[]): void => { setDraft(next); onPreview(key, encodeCurve(next)); };
  const commit = (next: CurvePoint[]): void => {
    dragIndex.current = null;
    setDraft(null);
    onCommit(key, encodeCurve(next));
  };
  const cancel = (): void => {
    if (dragIndex.current === null && draft === null) return;
    dragIndex.current = null;
    setDraft(null);
    onPreview(key, encodeCurve(original));
  };

  const onDown = (event: PointerEvent<SVGSVGElement>): void => {
    if (disabled || event.button !== 0) return;
    const at = toUnit(event);
    /* a click on an existing point starts dragging it; otherwise insert a new one */
    let hit = -1;
    for (let i = 0; i < points.length; i += 1) {
      const p = toPx(points[i]!);
      if (Math.hypot(p.x - at.x * SIZE, p.y - (1 - at.y) * SIZE) <= 8) { hit = i; break; }
    }
    if (hit < 0 && points.length >= MAX_POINTS) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragIndex.current = hit;
    preview(hit >= 0 ? movedPoint(points, hit, at) : withPoint(points, at));
  };
  const onMove = (event: PointerEvent<SVGSVGElement>): void => {
    if (dragIndex.current === null || disabled) return;
    preview(movedPoint(points, dragIndex.current, toUnit(event)));
  };
  const onUp = (event: PointerEvent<SVGSVGElement>): void => {
    if (dragIndex.current === null) return;
    commit(points);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const onDoubleClick = (event: MouseEvent<SVGSVGElement>): void => {
    if (disabled) return;
    const at = toUnit(event);
    const index = points.findIndex((p) => Math.hypot(p.x - at.x, p.y - at.y) < 0.06);
    if (index >= 0 && points.length > 2) commit(points.filter((_, i) => i !== index));
  };
  const onPointKey = (event: KeyboardEvent<SVGCircleElement>, index: number): void => {
    if (disabled) return;
    const step = event.shiftKey ? 0.1 : 0.02;
    const point = points[index]!;
    let next: CurvePoint | null = null;
    if (event.key === 'ArrowLeft') next = { x: point.x - step, y: point.y };
    else if (event.key === 'ArrowRight') next = { x: point.x + step, y: point.y };
    else if (event.key === 'ArrowUp') next = { x: point.x, y: point.y + step };
    else if (event.key === 'ArrowDown') next = { x: point.x, y: point.y - step };
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); return; }
    else return;
    event.preventDefault();
    event.stopPropagation();
    commit(movedPoint(points, index, next));
  };

  const grid = [1, 2, 3].map((i) => (i * SIZE) / 4);
  const polyline = points.map((p) => { const px = toPx(p); return `${px.x},${px.y}`; }).join(' ');

  return (
    <div data-fx-curve-editor="" className="flex flex-col gap-1">
      <div role="tablist" aria-label={t('effects.color.curves.title')} className="flex gap-1">
        {CHANNELS.map((ch) => (
          <button key={ch} type="button" role="tab" aria-selected={ch === channel}
            data-fx-curve-tab={ch} disabled={disabled}
            onClick={() => { setChannel(ch); setDraft(null); dragIndex.current = null; }}
            className={`h-[20px] rounded-[6px] border px-1.5 text-[10px] ${ch === channel
              ? 'border-[var(--accent)] text-[var(--text)]' : 'border-[var(--border)] text-[var(--text-muted)]'} disabled:opacity-50`}>
            {t(`effects.color.curves.channel.${ch}`)}
          </button>
        ))}
      </div>
      <svg role="application" aria-label={t('effects.color.curves.title')} data-fx-curve-canvas={key}
        viewBox={`-4 -4 ${SIZE + 8} ${SIZE + 8}`} width={SIZE} height={SIZE}
        className="touch-none rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)]"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
        onPointerCancel={cancel} onLostPointerCapture={() => { if (dragIndex.current !== null) cancel(); }}
        onDoubleClick={onDoubleClick} onContextMenu={(event) => { event.preventDefault(); onDoubleClick(event); }}>
        {grid.map((v) => (
          <g key={v} stroke="var(--border)" strokeWidth="0.5">
            <line x1={v} y1="0" x2={v} y2={SIZE} />
            <line x1="0" y1={v} x2={SIZE} y2={v} />
          </g>
        ))}
        <line x1="0" y1={SIZE} x2={SIZE} y2="0" stroke="var(--text-faint)" strokeWidth="0.5" strokeDasharray="3 3" />
        <polyline points={polyline} fill="none" stroke="var(--accent)" strokeWidth="1.5" data-fx-curve-line="" />
        {points.map((point, index) => {
          const px = toPx(point);
          return (
            <circle key={index} cx={px.x} cy={px.y} r="4"
              role="slider" tabIndex={disabled ? -1 : 0}
              aria-label={t('effects.color.curves.channel.' + channel) + ' ' + (index + 1)}
              aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(point.y * 100)}
              data-fx-curve-point={index}
              onKeyDown={(event) => onPointKey(event, index)}
              className="cursor-grab fill-[var(--accent)] outline-none" />
          );
        })}
      </svg>
    </div>
  );
}
