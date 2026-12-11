import * as React from 'react';
import {
  addTimeRemapPoint, copyTimeRemapPoints, moveTimeRemapHandle, moveTimeRemapPoint, pasteTimeRemapPoints,
  removeTimeRemapPoints, sampleTimeRemap, type ClipTimeRemap,
} from '../../../../src/time-remap.mjs';
import { moveTimeRemapPoints } from '../../../../src/time-remap-enhancements.mjs';
import { REMAP_PAD_Y, remapAtPointer, remapGeometry } from '@/lib/time-remap-overlay.ts';
import { readTimeRemapPointsClipboard, writeTimeRemapPointsClipboard } from '@/lib/time-remap-clipboard.ts';
import { selectTimeRemapPoints, type TimeRemapSelectionModifiers } from '@/lib/time-remap-selection.ts';

type DragInput =
  | { kind: 'point'; index: number; ids: string[]; startOutTime: number; startSrcTime: number; curve: ClipTimeRemap }
  | { kind: 'handle'; index: number; side: 'in' | 'out'; curve: ClipTimeRemap; grab: { x: number; y: number }; grip: { x: number; y: number } };
type Drag = DragInput & { pointerId: number };

export function TimeRemapOverlay({
  remap, graphDuration, sourceLength, width, height, selectedId, onSelect, onPreview, onCommit, onDraggingChange, label, atOutTime,
}: {
  remap: ClipTimeRemap;
  graphDuration: number;
  sourceLength: number;
  width: number;
  height: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onPreview: (remap: ClipTimeRemap) => void;
  onCommit: (remap: ClipTimeRemap) => void;
  onDraggingChange?: (dragging: boolean) => void;
  label: string;
  /** Clip-local output time at the playhead; absent outside the clip. */
  atOutTime?: number;
}) {
  const svg = React.useRef<SVGSVGElement | null>(null);
  const drag = React.useRef<Drag | null>(null);
  const cancelled = React.useRef(false);
  const keyHandler = React.useRef<(event: KeyboardEvent) => void>(() => {});
  const [draft, setDraft] = React.useState<ClipTimeRemap | null>(null);
  const [selectedIds, setSelectedIds] = React.useState<string[]>(selectedId ? [selectedId] : []);
  const selectionAnchor = React.useRef<string | null>(selectedId);
  const lastPrimary = React.useRef(selectedId);
  const [hover, setHover] = React.useState<{ x: number; y: number; outTime: number; srcTime: number; speed: number } | null>(null);
  const shown = draft ?? remap;
  const geometry = React.useMemo(() => remapGeometry(shown, width, height, sourceLength, graphDuration), [shown, width, height, sourceLength, graphDuration]);
  const selectedIndex = geometry.points.findIndex((point) => point.id === selectedId);
  const selected = geometry.points[selectedIndex];
  React.useEffect(() => { if (!drag.current) setDraft(null); }, [remap]);
  React.useEffect(() => {
    if (selectedId === lastPrimary.current) return;
    lastPrimary.current = selectedId;
    setSelectedIds(selectedId ? [selectedId] : []);
    selectionAnchor.current = selectedId;
  }, [selectedId]);
  React.useEffect(() => {
    if (drag.current) return;
    const ids = new Set(remap.keyframes.map((point) => point.id));
    setSelectedIds((current) => {
      const kept = current.filter((id) => ids.has(id));
      return kept.length === current.length ? current : kept;
    });
  }, [remap]);

  const choosePoint = (id: string, modifiers: TimeRemapSelectionModifiers) => {
    const next = selectTimeRemapPoints(selectedIds, geometry.points.map((point) => point.id), id, modifiers, selectionAnchor.current);
    setSelectedIds(next.ids);
    selectionAnchor.current = next.anchor;
    lastPrimary.current = next.ids.at(-1) ?? null;
    onSelect(lastPrimary.current);
    return next.ids;
  };

  const pointer = (event: React.PointerEvent<SVGElement>) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return null;
    const x = (event.clientX - box.left) / box.width * width;
    const y = (event.clientY - box.top) / box.height * height;
    return { x, y, ...remapAtPointer(x, y, width, height, sourceLength, graphDuration) };
  };
  const update = (event: React.PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    const at = pointer(event);
    if (!current || !at) return;
    const point = current.curve.keyframes[current.index];
    let next: ClipTimeRemap;
    if (current.kind === 'point') next = current.ids.length > 1
      ? moveTimeRemapPoints(current.curve, current.ids, at.outTime - current.startOutTime, at.srcTime - current.startSrcTime, sourceLength)
      : moveTimeRemapPoint(current.curve, current.index, at, sourceLength);
    else {
      const handleAt = {
        outTime: at.outTime + (current.grab.x - current.grip.x) / Math.max(1, width) * geometry.duration,
        srcTime: at.srcTime + (current.grab.y - current.grip.y) / Math.max(1, height - REMAP_PAD_Y * 2) * sourceLength,
      };
      next = moveTimeRemapHandle(current.curve, current.index, current.side, current.side === 'out'
        ? { dx: handleAt.outTime - point.outTime, dy: handleAt.srcTime - point.srcTime }
        : { dx: point.outTime - handleAt.outTime, dy: point.srcTime - handleAt.srcTime }, sourceLength);
    }
    drag.current = { ...current, curve: next };
    setDraft(next);
    onPreview(next);
  };
  const finish = (event: React.PointerEvent<SVGSVGElement>, write: boolean) => {
    const current = drag.current;
    drag.current = null;
    onDraggingChange?.(false);
    if (svg.current?.hasPointerCapture(event.pointerId)) svg.current.releasePointerCapture(event.pointerId);
    setDraft(null);
    setHover(null);
    if (!write) {
      cancelled.current = true;
      onPreview(remap);
    } else if (current && JSON.stringify(current.curve) !== JSON.stringify(remap)) onCommit(current.curve);
  };
  const start = (event: React.PointerEvent<SVGElement>, next: DragInput) => {
    event.stopPropagation();
    event.preventDefault();
    drag.current = { ...next, pointerId: event.pointerId };
    cancelled.current = false;
    onDraggingChange?.(true);
    svg.current?.focus({ preventScroll: true });
    svg.current?.setPointerCapture(event.pointerId);
  };
  const cancel = () => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    cancelled.current = true;
    onDraggingChange?.(false);
    if (svg.current?.hasPointerCapture(current.pointerId)) svg.current.releasePointerCapture(current.pointerId);
    setDraft(null);
    setHover(null);
    onPreview(remap);
  };
  keyHandler.current = (event) => {
    const target = event.target as Element | null;
    if (target?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
    if (event.key === 'Escape' && (drag.current || (cancelled.current && target?.closest?.('[data-time-remap-overlay]') === svg.current))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelled.current = false;
      if (drag.current) cancel();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key.toLowerCase() === 'c' || event.key.toLowerCase() === 'v')) {
      /* This capture listener exists for the active overlay only; never steal a copy meant for the clip. */
      if (target?.closest?.('[data-time-remap-overlay]') !== svg.current || drag.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key.toLowerCase() === 'c') {
        const payload = copyTimeRemapPoints(shown, selectedIds, sourceLength);
        if (payload) writeTimeRemapPointsClipboard(payload);
      } else {
        const payload = readTimeRemapPointsClipboard();
        if (!payload) return;
        const pasted = pasteTimeRemapPoints(shown, payload, sourceLength, atOutTime != null ? { atOutTime } : undefined);
        if (!pasted.addedIds.length) return;
        onPreview(pasted.remap);
        onCommit(pasted.remap);
        setSelectedIds(pasted.addedIds);
        selectionAnchor.current = pasted.addedIds[0]!;
        lastPrimary.current = pasted.addedIds[0]!;
        onSelect(pasted.addedIds[0]!);
      }
      return;
    }
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    if (drag.current || target?.closest?.('[data-time-remap-overlay]') !== svg.current) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const ids = selectedIds.filter((id) => {
      const index = shown.keyframes.findIndex((point) => point.id === id);
      return index > 0 && index < shown.keyframes.length - 1;
    });
    if (!ids.length) return;
    const next = removeTimeRemapPoints(shown, ids, sourceLength);
    onPreview(next);
    onCommit(next);
    setSelectedIds([]);
    selectionAnchor.current = null;
    lastPrimary.current = null;
    onSelect(null);
  };
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  /* `w-full` pins the box to the clip: while a hand is on the curve the graph (`viewBox`) can be wider than the clip,
     so a later output time draws further right — and the pointer still counts from the clip's own width. */
  return (
    <svg
      ref={svg}
      data-time-remap-overlay=""
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      tabIndex={0}
      className="absolute inset-x-0 z-[6] w-full touch-none overflow-visible outline-none"
      style={{ top: 0, height, cursor: drag.current ? 'grabbing' : 'crosshair' }}
      onPointerMove={(event) => {
        if (drag.current) { update(event); return; }
        const at = pointer(event);
        if (!at) return;
        const sampled = sampleTimeRemap(shown, at.outTime, sourceLength);
        setHover({ x: at.x, y: at.y, outTime: at.outTime, srcTime: sampled.srcTime, speed: sampled.speedPercent });
      }}
      onPointerLeave={() => { if (!drag.current) setHover(null); }}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
      onLostPointerCapture={() => { if (drag.current) cancel(); }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        svg.current?.focus({ preventScroll: true });
        if ((event.ctrlKey || event.metaKey) && shown.enable) {
          const at = pointer(event);
          if (!at) return;
          const next = addTimeRemapPoint(shown, at.outTime, sourceLength);
          const before = new Set(shown.keyframes.map((point) => point.id));
          const added = next.keyframes.find((point) => !before.has(point.id));
          onPreview(next);
          onCommit(next);
          if (added) {
            setSelectedIds([added.id]);
            selectionAnchor.current = added.id;
            lastPrimary.current = added.id;
          }
          onSelect(added?.id ?? null);
          return;
        }
        setSelectedIds([]);
        selectionAnchor.current = null;
        lastPrimary.current = null;
        onSelect(null);
      }}
    >
      <title>{label}</title>
      <line x1={geometry.plot.left} x2={geometry.plot.left + geometry.plot.width} y1={geometry.plot.top + geometry.plot.height / 2} y2={geometry.plot.top + geometry.plot.height / 2} stroke="rgba(255,255,255,.28)" strokeDasharray="4 4" />
      <path data-remap-curve="" d={geometry.path} fill="none" stroke="#fff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
      {selected ? (['in', 'out'] as const).map((side) => {
        const keyframe = selected.keyframe;
        const neighbourIndex = side === 'in' ? selectedIndex - 1 : selectedIndex + 1;
        const neighbour = geometry.points[neighbourIndex];
        if (!neighbour) return null;
        const actual = selected.handles[side];
        const grip = keyframe[`${side}Type`] === 'bezier'
          ? actual
          : { x: selected.x + (neighbour.x - selected.x) * 0.25, y: selected.y + (neighbour.y - selected.y) * 0.25 };
        return <g key={side}>
          <line x1={selected.x} y1={selected.y} x2={grip.x} y2={grip.y} stroke="var(--accent)" strokeOpacity=".65" strokeWidth="1.5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
          <circle
            data-remap-handle={side} cx={grip.x} cy={grip.y} r="4" fill="var(--accent)" stroke="white" strokeWidth="1"
            vectorEffect="non-scaling-stroke" className="cursor-nwse-resize"
            onPointerDown={(event) => {
              const at = pointer(event);
              start(event, { kind: 'handle', index: selectedIndex, side, curve: shown, grab: at ?? grip, grip });
            }}
          />
        </g>;
      }) : null}
      {geometry.points.map((point, index) => (
        <circle
          key={point.id} data-remap-point={point.id} cx={point.x} cy={point.y} r={selectedIds.includes(point.id) ? 5 : 4}
          fill={selectedIds.includes(point.id) ? 'var(--accent)' : '#fff'} stroke={selectedIds.includes(point.id) ? '#fff' : 'rgba(0,0,0,.5)'} strokeWidth="1.5"
          vectorEffect="non-scaling-stroke" className="cursor-move"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const ids = event.ctrlKey || event.metaKey || event.shiftKey
              ? choosePoint(point.id, { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey })
              : selectedIds.includes(point.id) ? selectedIds : choosePoint(point.id, {});
            if (!ids.includes(point.id)) return;
            start(event, { kind: 'point', index, ids, curve: shown, startOutTime: point.keyframe.outTime, startSrcTime: point.keyframe.srcTime });
          }}
        >
          <title>{`${point.keyframe.srcTime.toFixed(2)} s ← ${point.keyframe.outTime.toFixed(2)} s`}</title>
        </circle>
      ))}
      {hover && width > 90 && height > 34 ? <g pointerEvents="none" transform={`translate(${Math.max(4, Math.min(width - 116, hover.x + 8))} ${Math.max(4, Math.min(height - 18, hover.y - 20))})`}>
        <rect width="112" height="16" rx="3" fill="var(--bg-raised)" fillOpacity=".94" />
        <text x="5" y="11" fill="var(--text)" fontSize="9" className="tabular-nums">{`${Math.round(hover.speed)}% · ${hover.srcTime.toFixed(2)} / ${hover.outTime.toFixed(2)} s`}</text>
      </g> : null}
    </svg>
  );
}
