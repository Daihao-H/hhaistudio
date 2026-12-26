/**
 * M3-4: the colour tools of a `color.hsl` card — a dual-ended hue ring plus the band and shift sliders.
 *
 * This is deliberately not `HuePadField` (one hue plus a strength in a disc) and not an ordinary param row: the target's
 * hue range has two ends (`hueCenter ± hueWidth`) that must stay coupled while dragged, so one handle moves the centre
 * and the other the half-width, both derived from the two edges of the arc. `hueSoft`, `strength` and the other params
 * still read and write through their normal param rows.
 *
 * Dragging only calls `onPreview` (draft), releasing calls `onCommit` once — one edit and one undo, exactly like the
 * wheels and the grading curves. Every control carries a `data-fx-hsl-*` marker so the render test can drive the real
 * DOM rather than matching source text.
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useT } from '@/i18n';
import type { EffectParamPatch } from '@/lib/effects/model.ts';

const RING = 96;
const CENTER = RING / 2;
const RADIUS = 40;

/** Wrap a hue into [0,360). */
const wrap = (hue: number): number => ((hue % 360) + 360) % 360;
/** Shortest signed arc from `from` to `to`, in degrees. */
const delta = (from: number, to: number): number => ((to - from + 540) % 360) - 180;

/** A ring handle's screen position: angle 0 is at the top, growing clockwise (HSL hue, red at 0°). */
const handlePoint = (angle: number): { x: number; y: number } => {
  const radians = angle * Math.PI / 180;
  return { x: CENTER + RADIUS * Math.sin(radians), y: CENTER - RADIUS * Math.cos(radians) };
};

/** A bounded slider whose drag previews and whose release commits once. */
function BandSlider({
  paramKey, label, value, min, max, step, disabled, onPreview, onCommit,
}: {
  paramKey: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  onPreview: (patch: EffectParamPatch) => void;
  onCommit: (patch: EffectParamPatch) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const original = useRef(value);
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const clamp = (n: number): number => Math.max(min, Math.min(max, n));
  const atPointer = (clientX: number): number => {
    const rect = element.current!.getBoundingClientRect();
    const t = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
    return clamp(Math.round((min + t * (max - min)) / step) * step);
  };
  const patchOf = (n: number): EffectParamPatch => ({ [paramKey]: n });
  const cancel = (): void => {
    dragging.current = false;
    setDraft(null);
    onPreview(patchOf(original.current));
  };
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (disabled) return;
    const stepBy = event.shiftKey ? step * 10 : step;
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = clamp(shown - stepBy);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = clamp(shown + stepBy);
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    else if (event.key === 'Escape' && (dragging.current || draft != null)) { event.preventDefault(); event.stopPropagation(); cancel(); return; }
    else return;
    event.preventDefault();
    event.stopPropagation();
    onPreview(patchOf(next));
    onCommit(patchOf(next));
  };
  return (
    <div className="flex h-[20px] items-center gap-2">
      <span className="w-[64px] shrink-0 truncate text-[10px] text-[var(--text-muted)]" title={label}>{label}</span>
      <div ref={element} role="slider" tabIndex={disabled ? -1 : 0}
        data-fx-hsl-slider={paramKey} aria-label={label}
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(shown)}
        aria-disabled={disabled || undefined}
        onKeyDown={key}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          dragging.current = true;
          original.current = value;
          setDraft(atPointer(event.clientX));
          onPreview(patchOf(atPointer(event.clientX)));
        }}
        onPointerMove={(event) => {
          if (!dragging.current || disabled) return;
          const next = atPointer(event.clientX);
          setDraft(next);
          onPreview(patchOf(next));
        }}
        onPointerUp={(event) => {
          if (!dragging.current) return;
          dragging.current = false;
          setDraft(null);
          onCommit(patchOf(atPointer(event.clientX)));
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={() => { if (dragging.current) cancel(); }}
        className="relative h-[12px] min-w-0 flex-1 cursor-pointer touch-none rounded-[6px] bg-[var(--bg-field)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
        style={{ background: `linear-gradient(to right, var(--accent) 0%, var(--accent) ${((shown - min) / (max - min || 1)) * 100}%, var(--border) ${((shown - min) / (max - min || 1)) * 100}%, var(--border) 100%)` }}>
      </div>
      <span data-fx-hsl-slider-value={paramKey} className="w-[34px] shrink-0 text-right text-[10px] tabular-nums text-[var(--text)]">
        {Math.round(shown)}
      </span>
    </div>
  );
}

/** Which ring handle is being dragged: the lower edge (`a`) or the upper edge (`b`) of the hue band. */
type Edge = 'a' | 'b';

export function HslTargetEditor({
  valueOf, onPreview, onCommit, disabled = false,
}: {
  /** Read a parameter by its key (defaults already applied by the caller). */
  valueOf: (key: string) => number;
  /** Preview one patch; never writes the document. */
  onPreview: (patch: EffectParamPatch) => void;
  /** Commit one patch; one edit and one undo. */
  onCommit: (patch: EffectParamPatch) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const element = useRef<SVGSVGElement>(null);
  const dragging = useRef<Edge | null>(null);
  const original = useRef<{ hueCenter: number; hueWidth: number }>({ hueCenter: 0, hueWidth: 30 });
  const [draft, setDraft] = useState<{ hueCenter: number; hueWidth: number } | null>(null);

  const center = valueOf('hueCenter');
  const width = valueOf('hueWidth');
  const shown = draft ?? { hueCenter: center, hueWidth: width };
  const edgeA = wrap(shown.hueCenter - shown.hueWidth);
  const edgeB = wrap(shown.hueCenter + shown.hueWidth);

  /** Derive a centre/width pair from moving one edge while the other stays put. */
  const withEdge = (edge: Edge, angle: number): { hueCenter: number; hueWidth: number } => {
    const a = edge === 'a' ? wrap(angle) : edgeA;
    const b = edge === 'b' ? wrap(angle) : edgeB;
    const arc = delta(a, b);
    const half = Math.max(0, Math.min(180, Math.abs(arc) / 2));
    return { hueCenter: wrap(a + arc / 2), hueWidth: half };
  };
  const atPointer = (clientX: number, clientY: number): number => {
    const rect = element.current!.getBoundingClientRect();
    const dx = clientX - rect.left - rect.width / 2;
    const dy = clientY - rect.top - rect.height / 2;
    return wrap(Math.atan2(dx, -dy) * 180 / Math.PI);
  };
  const patchOf = (next: { hueCenter: number; hueWidth: number }): EffectParamPatch => ({
    hueCenter: Math.round(next.hueCenter),
    hueWidth: Math.round(next.hueWidth),
  });
  const preview = (next: { hueCenter: number; hueWidth: number }): void => {
    setDraft(next);
    onPreview(patchOf(next));
  };
  const commit = (next: { hueCenter: number; hueWidth: number }): void => {
    dragging.current = null;
    setDraft(null);
    onCommit(patchOf(next));
  };
  const cancel = (): void => {
    if (dragging.current === null && draft === null) return;
    dragging.current = null;
    setDraft(null);
    onPreview(patchOf(original.current));
  };
  const hitEdge = (clientX: number, clientY: number): Edge | null => {
    const rect = element.current!.getBoundingClientRect();
    const dx = clientX - rect.left - rect.width / 2;
    const dy = clientY - rect.top - rect.height / 2;
    const at = Math.atan2(dx, -dy) * 180 / Math.PI;
    const da = Math.abs(delta(at, edgeA));
    const db = Math.abs(delta(at, edgeB));
    return da <= db ? 'a' : 'b';
  };
  const keyOf = (event: KeyboardEvent<SVGCircleElement>, edge: Edge): void => {
    if (disabled) return;
    const step = event.shiftKey ? 15 : 5;
    let angle: number | null = null;
    if (event.key === 'ArrowLeft') angle = wrap((edge === 'a' ? edgeA : edgeB) - step);
    else if (event.key === 'ArrowRight') angle = wrap((edge === 'a' ? edgeA : edgeB) + step);
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); return; }
    else return;
    event.preventDefault();
    event.stopPropagation();
    commit(withEdge(edge, angle));
  };

  const a = handlePoint(edgeA);
  const b = handlePoint(edgeB);
  const sliders = [
    { key: 'satMin', min: 0, max: 100, step: 1 },
    { key: 'satMax', min: 0, max: 100, step: 1 },
    { key: 'satSoft', min: 0, max: 100, step: 1 },
    { key: 'shiftHue', min: -180, max: 180, step: 1 },
    { key: 'shiftSat', min: -100, max: 100, step: 1 },
  ] as const;

  return (
    <div data-fx-hsl-tools="" className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <svg ref={element} role="application" aria-label={t('effects.color.hsl.title')} data-fx-hsl-ring=""
          viewBox={`-4 -4 ${RING + 8} ${RING + 8}`} width={RING} height={RING}
          className="shrink-0 touch-none rounded-full border border-[var(--border-strong)]"
          style={{ background: 'conic-gradient(from 0deg, #ff0000 0deg, #ffff00 60deg, #00ff00 120deg, #00ffff 180deg, #0000ff 240deg, #ff00ff 300deg, #ff0000 360deg)' }}
          onPointerDown={(event: PointerEvent<SVGSVGElement>) => {
            if (disabled || event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            const edge = hitEdge(event.clientX, event.clientY);
            if (!edge) return;
            dragging.current = edge;
            original.current = { hueCenter: center, hueWidth: width };
            preview(withEdge(edge, atPointer(event.clientX, event.clientY)));
          }}
          onPointerMove={(event: PointerEvent<SVGSVGElement>) => {
            if (dragging.current === null || disabled) return;
            preview(withEdge(dragging.current, atPointer(event.clientX, event.clientY)));
          }}
          onPointerUp={(event: PointerEvent<SVGSVGElement>) => {
            if (dragging.current === null) return;
            commit(withEdge(dragging.current, atPointer(event.clientX, event.clientY)));
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={() => { if (dragging.current !== null) cancel(); }}>
          <circle cx={CENTER} cy={CENTER} r={RADIUS * 0.55} fill="var(--bg)" fillOpacity="0.72" />
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--text)" strokeWidth="1" />
          {(['a', 'b'] as const).map((edge) => {
            const point = edge === 'a' ? a : b;
            return (
              <circle key={edge} cx={point.x} cy={point.y} r="5"
                role="slider" tabIndex={disabled ? -1 : 0}
                data-fx-hsl-handle={edge}
                aria-label={`${t('effects.param.hueCenter')} ${edge}`}
                aria-valuemin={0} aria-valuemax={360}
                aria-valuenow={Math.round(edge === 'a' ? edgeA : edgeB)}
                onKeyDown={(event) => keyOf(event, edge)}
                className="cursor-grab fill-[var(--accent)] outline-none focus-visible:stroke-[var(--text)]" />
            );
          })}
        </svg>
        <span data-fx-hsl-range="" className="min-w-0 flex-1 text-[10px] tabular-nums text-[var(--text-muted)]">
          {Math.round(edgeA)}° … {Math.round(edgeB)}° · ±{Math.round(shown.hueWidth)}°
        </span>
      </div>
      {sliders.map((slider) => (
        <BandSlider key={slider.key} paramKey={slider.key}
          label={t(`effects.param.${slider.key}`)}
          value={valueOf(slider.key)}
          min={slider.min} max={slider.max} step={slider.step}
          disabled={disabled}
          onPreview={onPreview} onCommit={onCommit} />
      ))}
    </div>
  );
}
