import * as React from 'react';
import { curveSourceMs } from '@/lib/curve-timing';
import { volumeDbAt } from '../../../../src/film-doc.mjs';
import {
  curvePointFilmMs, curveSourceLenSec, insertVolumeCurvePoint, moveVolumeCurvePoint,
  normalizeVolumeCurve, removeVolumeCurvePoint, curveDbAtY, curveYOf,
  type VolumeCurveBlock, type VolumeCurvePoint,
} from '@/lib/volume-curve-overlay';

export interface VolumeCurveOverlayBlock extends VolumeCurveBlock {
  id: string;
  clipId?: string;
  title?: string;
}

/**
 * A clip's volume curve, drawn across its sound on the timeline. A point dragged previews locally and writes the
 * whole curve once (one undo step); Ctrl+click adds a point with the gain the curve has there; a selected point's
 * Delete takes it out (never the first, which holds the in point, nor the last). The same conventions the time-remap
 * overlay and the inspector's speed curve use.
 */
export function VolumeCurveOverlay({
  block, curve, width, pxPerMs, inset, areaPx, label, tipOf, onCommit, onInterpMenu,
}: {
  block: VolumeCurveOverlayBlock;
  curve: readonly VolumeCurvePoint[];
  /** The block's px width; the overlay keeps off the trim handles' grabs (`inset` each side). */
  width: number;
  /** Film ms per px: the curve's points sit at film times, the overlay draws in px. */
  pxPerMs: number;
  inset: number;
  areaPx: number;
  label: string;
  tipOf: (point: VolumeCurvePoint, selected: boolean) => string;
  onCommit: (curve: readonly VolumeCurvePoint[] | null) => void;
  /** A right press on a point asks for the segment's interpolation menu there. */
  onInterpMenu?: (index: number, at: { x: number; y: number }) => void;
}) {
  const svg = React.useRef<SVGSVGElement | null>(null);
  const drag = React.useRef<{ index: number; origin: string; curve: VolumeCurvePoint[]; moved: boolean; pointerId: number | null } | null>(null);
  const [draft, setDraft] = React.useState<VolumeCurvePoint[] | null>(null);
  const [selected, setSelected] = React.useState<number | null>(null);
  React.useEffect(() => { if (!drag.current) setDraft(null); }, [curve]);

  const shown = draft ?? curve;
  const sourceLenSec = curveSourceLenSec(block);
  const inMs = block.inMs ?? Math.round((block.anchor?.trimFrom ?? 0) * 1000);
  const innerW = Math.max(2, width - inset * 2);
  /** Film-local ms (from the block's start) under an overlay-local px. */
  const blockLocalMsAtX = (x: number): number => (inset + Math.max(0, Math.min(innerW, x))) / pxPerMs;
  /** Source seconds (from the in point) under an overlay-local px. */
  const sourceSecAtX = (x: number): number => {
    const filmMs = blockLocalMsAtX(x);
    const absolute = curveSourceMs(block, block.startMs + filmMs);
    return absolute != null ? (absolute - inMs) / 1000 : (filmMs * (block.speed && block.speed > 0 ? block.speed : 1)) / 1000;
  };
  /** The overlay-local px a curve point at source `atSec` sits at. */
  const xOfAt = (atSec: number): number => {
    const filmMs = curvePointFilmMs(block, atSec) - block.startMs;
    return Math.max(0, Math.min(innerW, filmMs * pxPerMs - inset));
  };
  const dbAtSource = (atSec: number): number => volumeDbAt(shown as { at: number; gainDb: number }[], atSec);
  /** A straight dB line between points, sampled on the film's clock (a curved block bends it). */
  const path = React.useMemo(() => {
    if (!(innerW > 1) || !(areaPx > 0)) return '';
    const step = 4;
    const parts: string[] = [];
    for (let x = 0; x <= innerW; x += step) {
      parts.push(`${x},${curveYOf(dbAtSource(sourceSecAtX(x)), areaPx).toFixed(1)}`);
    }
    return `M${parts.join(' L')}`;
  }, [shown, innerW, areaPx, pxPerMs, block.startMs, block.speed, block.inMs, block.trimTo, block.sourceDurMs, block.speedCurve, block.timeRemap]);

  const commit = (next: readonly VolumeCurvePoint[]) => {
    const write = normalizeVolumeCurve(next, sourceLenSec);
    if (write) onCommit(write);
  };
  const finish = (event: React.PointerEvent<SVGElement>, write: boolean) => {
    const current = drag.current;
    drag.current = null;
    if (svg.current?.hasPointerCapture(event.pointerId)) svg.current.releasePointerCapture(event.pointerId);
    setDraft(null);
    if (!current) return;
    if (write && current.moved && JSON.stringify(current.curve) !== current.origin) commit(current.curve);
    else setSelected(current.index);
  };
  const update = (event: React.PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    const box = svg.current?.getBoundingClientRect();
    if (!current || !box) return;
    const x = (event.clientX - box.left) * (box.width ? innerW / box.width : 1);
    const atSec = sourceSecAtX(x);
    const gainDb = curveDbAtY((event.clientY - box.top) * (box.height ? areaPx / box.height : 1), areaPx);
    const next = moveVolumeCurvePoint(current.curve, current.index, atSec, gainDb, sourceLenSec);
    if (!current.moved && JSON.stringify(next) !== current.origin) current.moved = true;
    current.curve = next;
    setDraft(next);
  };

  const onKey = (event: KeyboardEvent) => {
    const target = event.target as Element | null;
    if (target?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
    if (event.key === 'Escape' && drag.current) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const held = drag.current;
      drag.current = null;
      setDraft(null);
      if (held.pointerId != null && svg.current?.hasPointerCapture(held.pointerId)) svg.current.releasePointerCapture(held.pointerId);
      return;
    }
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    if (selected == null || drag.current) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const next = removeVolumeCurvePoint(shown, selected);
    setSelected(null);
    if (next) commit(next);
  };
  React.useEffect(() => {
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  return (
    <svg
      ref={svg}
      data-volume-curve-overlay=""
      viewBox={`0 0 ${innerW} ${areaPx}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      className="absolute bottom-0 z-[5] touch-none"
      style={{ height: areaPx, width: innerW, left: inset }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (event.ctrlKey || event.metaKey) {
          /* Ctrl+click ON the line adds a point there; off it, the press belongs to the clip — the disc's gesture
             (⌘/Ctrl-click) must still work, so it bubbles untouched */
          const box = svg.current?.getBoundingClientRect();
          if (!box) return;
          const x = (event.clientX - box.left) * (box.width ? innerW / box.width : 1);
          const atSec = sourceSecAtX(x);
          const yPress = (event.clientY - box.top) * (box.height ? areaPx / box.height : 1);
          if (Math.abs(yPress - curveYOf(dbAtSource(atSec), areaPx)) > 8) return;
          event.stopPropagation();
          event.preventDefault();
          const next = insertVolumeCurvePoint(shown, atSec, sourceLenSec);
          if (next) commit(next);
          return;
        }
        /* no modifier: the press belongs to the clip (select, move, trim) and bubbles to it */
      }}
      onPointerMove={(event) => { if (drag.current) update(event); }}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
    >
      <path data-volume-curve-path="" d={path} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {shown.map((point, index) => (
        <g key={index}>
          {/* the grab is wider than the dot: a band 15 px tall leaves little room for a 4 px target */}
          <circle
            cx={xOfAt(point.at)}
            cy={curveYOf(point.gainDb, areaPx)}
            r="8"
            fill="transparent"
            className="pointer-events-auto cursor-grab active:cursor-grabbing"
            onContextMenu={(event) => {
              if (!onInterpMenu || index >= shown.length - 1) return;
              event.preventDefault();
              event.stopPropagation();
              onInterpMenu(index, { x: event.clientX, y: event.clientY });
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.stopPropagation();
              event.preventDefault();
              drag.current = { index, origin: JSON.stringify(curve), curve: shown.map(({ at, gainDb }) => ({ at, gainDb })), moved: false, pointerId: event.pointerId };
              svg.current?.setPointerCapture(event.pointerId);
            }}
          />
          <circle
            cx={xOfAt(point.at)}
            cy={curveYOf(point.gainDb, areaPx)}
            r="4"
            fill="var(--bg-panel)"
            stroke={selected === index ? 'var(--text)' : 'var(--accent)'}
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
            data-volume-curve-point={index}
            className="pointer-events-none"
          >
            <title>{tipOf(point, selected === index)}</title>
          </circle>
        </g>
      ))}
    </svg>
  );
}
