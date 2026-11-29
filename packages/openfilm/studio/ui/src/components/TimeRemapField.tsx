import * as React from 'react';
import { Copy, Download, RotateCcw, WandSparkles } from 'lucide-react';
import {
  copyTimeRemapPoints,
  normalizeTimeRemap,
  pasteTimeRemapPoints,
  removeTimeRemapPoints,
  resetTimeRemap,
  resetTimeRemapSegment,
  type ClipTimeRemap,
} from '../../../../src/time-remap.mjs';
import {
  TIME_REMAP_PRESETS, applyTimeRemapPreset, moveTimeRemapPoints, smoothTimeRemapHandles,
} from '../../../../src/time-remap-enhancements.mjs';
import { downloadTimeRemapThumbnail } from '@/lib/time-remap-export';
import { selectTimeRemapPoints, type TimeRemapSelectionModifiers } from '@/lib/time-remap-selection';
import {
  copyRemapToClipboard,
  readTimeRemapPointsClipboard,
  writeTimeRemapPointsClipboard,
} from '@/lib/time-remap-clipboard';
import {
  TIME_REMAP_GRAPH,
  addTimeRemapFieldPoint,
  enableTimeRemapField,
  moveTimeRemapFieldHandle,
  moveTimeRemapFieldPoint,
  timeRemapFieldAxes,
  timeRemapFieldCurveSamples,
  timeRemapFieldDuration,
  timeRemapFieldGraphPosition,
  timeRemapFieldHandlePosition,
  timeRemapFieldPointPosition,
  timeRemapFieldReadout,
  updateTimeRemapField,
  type TimeRemapAxes,
  type TimeRemapGraphPoint,
} from '@/lib/time-remap-field';

export interface TimeRemapFieldProps {
  t: (path: string) => string;
  remap?: ClipTimeRemap | null;
  sourceLength: number;
  lengthMs: number;
  onCommit: (remap: ClipTimeRemap | null) => void | Promise<unknown>;
  onPreview?: (remap: ClipTimeRemap | null) => void;
  onSelectionChange?: (id: string | null) => void;
  /** Clip-local output time at the playhead; absent when the playhead is outside this clip. */
  atOutTime?: number;
}

type HandleSide = 'in' | 'out';
type DragState = {
  pointerId: number;
  kind: 'point' | 'handle';
  index: number;
  side?: HandleSide;
  curve: ClipTimeRemap;
  baseline: ClipTimeRemap;
  axes: TimeRemapAxes;
  clientX: number;
  clientY: number;
  moved: boolean;
  ids: string[];
  startOutTime: number;
  startSrcTime: number;
  grab?: TimeRemapGraphPoint;
};
type Readout = ReturnType<typeof timeRemapFieldReadout> & TimeRemapGraphPoint;

const same = (a: ClipTimeRemap, b: ClipTimeRemap) => JSON.stringify(a) === JSON.stringify(b);
const seconds = (value: number) => `${value.toFixed(2)} s`;
const speed = (value: number) => `${Number(value.toFixed(1))}%`;
const pointDistance = (a: TimeRemapGraphPoint, b: TimeRemapGraphPoint) => Math.hypot(a.px - b.px, a.py - b.py);

/** A clip's output-time -> source-time curve. Dragging previews locally and commits the whole curve once on release. */
export function TimeRemapField({ t, remap, sourceLength, lengthMs, onCommit, onPreview, onSelectionChange, atOutTime }: TimeRemapFieldProps) {
  const id = React.useId();
  const svg = React.useRef<SVGSVGElement | null>(null);
  const drag = React.useRef<DragState | null>(null);
  const [draft, setDraft] = React.useState<ClipTimeRemap | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const selectionAnchor = React.useRef<string | null>(null);
  const [exportFailed, setExportFailed] = React.useState(false);
  const [hover, setHover] = React.useState<Readout | null>(null);
  const normalized = React.useMemo(() => normalizeTimeRemap(remap, sourceLength), [remap, sourceLength]);
  const shown = draft ?? normalized;
  const active = remap != null || draft != null;
  const axes = React.useMemo(() => timeRemapFieldAxes(drag.current?.baseline ?? shown, sourceLength, lengthMs), [shown, sourceLength, lengthMs]);
  const samples = React.useMemo(() => timeRemapFieldCurveSamples(shown, axes, sourceLength), [shown, axes, sourceLength]);
  const path = samples.map((point, index) => `${index ? 'L' : 'M'} ${point.px.toFixed(2)} ${point.py.toFixed(2)}`).join(' ');
  const points = shown.keyframes.map((point, index) => ({ point, index, ...timeRemapFieldPointPosition(point.outTime, point.srcTime, axes) }));
  const selectedIndex = shown.keyframes.findIndex((point) => point.id === selectedId);
  const selected = selectedIndex >= 0 ? shown.keyframes[selectedIndex] : undefined;
  const duration = timeRemapFieldDuration(shown, lengthMs);
  const currentDuration = Math.max(0, Number.isFinite(lengthMs) ? lengthMs / 1000 : 0);
  const graph = TIME_REMAP_GRAPH;

  const text = (key: string, fallback: string) => {
    const value = t(key);
    return value && value !== key ? value : fallback;
  };
  const labels = {
    title: text('inspector.timeRemap', 'Time Remap'),
    graph: text('inspector.timeRemapGraph', 'Output time to source time curve'),
    enable: text('inspector.timeRemapEnable', 'Enable time remap'),
    interpolation: text('inspector.timeRemapInterpolation', 'Interpolation'),
    nearest: text('inspector.timeRemapNearest', 'Nearest'),
    blend: text('inspector.timeRemapBlend', 'Blend'),
    optical: text('inspector.timeRemapOptical', 'Optical'),
    audio: text('inspector.timeRemapAudioFollow', 'Audio follows remap'),
    reset: text('inspector.timeRemapReset', 'Reset to 100%'),
    copyCurve: text('inspector.timeRemapCopyCurve', 'Copy curve'),
    resetPrevious: text('inspector.timeRemapResetPrevious', 'Reset preceding segment'),
    resetNext: text('inspector.timeRemapResetNext', 'Reset following segment'),
    opticalFallback: text('inspector.timeRemapOpticalFallback', 'Optical flow falls back to frame blending in the current preview and export.'),
    hint: text('inspector.timeRemapHint', 'X is output time; Y is source time. Ctrl+click adds a point. Ctrl/Cmd+click a point toggles selection; Shift+click selects a range. Ctrl/Cmd+C and V copy and paste selected keyframes. Drag selected points or blue handles; Delete removes interior points; endpoints are protected.'),
    output: text('inspector.timeRemapOutput', 'Output'),
    source: text('inspector.timeRemapSource', 'Source'),
    keyframe: text('inspector.timeRemapKeyframe', 'Keyframe'),
    inHandle: text('inspector.timeRemapInHandle', 'In handle'),
    outHandle: text('inspector.timeRemapOutHandle', 'Out handle'),
    preset: text('inspector.timeRemapPreset', 'Speed preset'),
    choosePreset: text('inspector.timeRemapChoosePreset', 'Apply speed preset'),
    smooth: text('inspector.timeRemapSmooth', 'Smooth tangents'),
    exportCurve: text('inspector.timeRemapExportCurve', 'Export curve PNG'),
    exportFailed: text('inspector.timeRemapExportFailed', 'Could not export the curve image.'),
  };

  const select = React.useCallback((next: string | null) => {
    setSelectedId(next);
    setSelectedIds(next ? [next] : []);
    selectionAnchor.current = next;
    onSelectionChange?.(next);
  }, [onSelectionChange]);

  const selectPoint = (id: string, modifiers: TimeRemapSelectionModifiers) => {
    const next = selectTimeRemapPoints(selectedIds, normalized.keyframes.map((point) => point.id), id, modifiers, selectionAnchor.current);
    setSelectedIds(next.ids);
    setSelectedId(next.ids.at(-1) ?? null);
    selectionAnchor.current = next.anchor;
    onSelectionChange?.(next.ids.at(-1) ?? null);
    return next.ids;
  };

  React.useEffect(() => {
    if (!drag.current) setDraft(null);
  }, [remap, sourceLength]);

  React.useEffect(() => {
    const kept = selectedIds.filter((id) => normalized.keyframes.some((point) => point.id === id));
    if (kept.length === selectedIds.length) return;
    setSelectedIds(kept);
    setSelectedId(kept.at(-1) ?? null);
    if (!kept.includes(selectedId ?? '')) onSelectionChange?.(kept.at(-1) ?? null);
  }, [normalized, selectedId, selectedIds, onSelectionChange]);

  const positionOf = (event: { clientX: number; clientY: number }): TimeRemapGraphPoint | null => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { px: point.x, py: point.y };
  };

  const readoutAt = (position: TimeRemapGraphPoint, curve = shown, graphAxes = axes): Readout => {
    const at = timeRemapFieldGraphPosition(position.px, position.py, graphAxes);
    return { ...timeRemapFieldPointPosition(at.outTime, at.srcTime, graphAxes), ...timeRemapFieldReadout(curve, at.outTime, sourceLength) };
  };

  const updateDrag = (event: React.PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    const position = positionOf(event);
    if (!current || current.pointerId !== event.pointerId || !position) return;
    if (!current.moved && Math.hypot(event.clientX - current.clientX, event.clientY - current.clientY) < 2) return;
    const moved = true;
    let next: ClipTimeRemap;
    let focus: TimeRemapGraphPoint;
    if (current.kind === 'handle' && current.side) {
      const adjusted = current.grab
        ? { px: position.px - current.grab.px, py: position.py - current.grab.py }
        : position;
      next = moveTimeRemapFieldHandle(current.curve, current.index, current.side, adjusted, current.axes, sourceLength);
      const point = next.keyframes[current.index];
      focus = timeRemapFieldPointPosition(point.outTime, point.srcTime, current.axes);
    } else {
      const at = timeRemapFieldGraphPosition(position.px, position.py, current.axes, current.index === current.curve.keyframes.length - 1);
      next = current.ids.length > 1
        ? moveTimeRemapPoints(current.curve, current.ids, at.outTime - current.startOutTime, at.srcTime - current.startSrcTime, sourceLength)
        : moveTimeRemapFieldPoint(current.curve, current.index, at, sourceLength);
      const point = next.keyframes[current.index];
      focus = timeRemapFieldPointPosition(point.outTime, point.srcTime, current.axes);
    }
    drag.current = { ...current, curve: next, moved };
    setDraft(next);
    onPreview?.(next);
    const point = next.keyframes[current.index];
    setHover({ ...focus, ...timeRemapFieldReadout(next, point.outTime, sourceLength) });
  };

  const cancelDrag = (event?: React.PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current || (event && current.pointerId !== event.pointerId)) return;
    drag.current = null;
    if (svg.current?.hasPointerCapture(current.pointerId)) svg.current.releasePointerCapture(current.pointerId);
    setDraft(null);
    setHover(null);
    onPreview?.(remap ?? null);
  };

  const cancelDragRef = React.useRef<() => void>(() => {});
  cancelDragRef.current = () => cancelDrag();
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelDragRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const finishDrag = (event: React.PointerEvent<SVGSVGElement>, write: boolean) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    if (write) updateDrag(event);
    const current = drag.current;
    drag.current = null;
    if (svg.current?.hasPointerCapture(event.pointerId)) svg.current.releasePointerCapture(event.pointerId);
    setDraft(null);
    if (!write) onPreview?.(remap ?? null);
    if (write && current.moved && !same(current.curve, current.baseline)) {
      void Promise.resolve(onCommit(current.curve)).then(
        () => onPreview?.(null),
        () => onPreview?.(null),
      );
    }
  };

  const startPointDrag = (event: React.PointerEvent<SVGCircleElement>, index: number) => {
    if (event.button !== 0 || drag.current) return;
    event.preventDefault();
    event.stopPropagation();
    const id = shown.keyframes[index].id;
    const ids = event.ctrlKey || event.metaKey || event.shiftKey
      ? selectPoint(id, { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey })
      : selectedIds.includes(id) ? selectedIds : selectPoint(id, {});
    if (!ids.includes(id)) return;
    const point = shown.keyframes[index];
    drag.current = {
      pointerId: event.pointerId, kind: 'point', index, curve: shown, baseline: shown, axes,
      clientX: event.clientX, clientY: event.clientY, moved: false,
      ids, startOutTime: point.outTime, startSrcTime: point.srcTime,
    };
    svg.current?.focus({ preventScroll: true });
    svg.current?.setPointerCapture(event.pointerId);
  };

  const handleGrip = (index: number, side: HandleSide): TimeRemapGraphPoint | null => {
    const point = shown.keyframes[index];
    const neighbour = side === 'in' ? shown.keyframes[index - 1] : shown.keyframes[index + 1];
    if (!point || !neighbour) return null;
    const actual = timeRemapFieldHandlePosition(point, side, axes);
    const centre = timeRemapFieldPointPosition(point.outTime, point.srcTime, axes);
    /* A linear handle has zero length. Give it a blue grip twelve units into its segment,
       while retaining its real zero offset until the user actually drags it. */
    return pointDistance(actual, centre) < 10
      ? { px: centre.px + (side === 'in' ? -12 : 12), py: centre.py }
      : actual;
  };

  const startHandleDrag = (event: React.PointerEvent<SVGCircleElement>, index: number, side: HandleSide, grip: TimeRemapGraphPoint) => {
    if (event.button !== 0 || drag.current) return;
    event.preventDefault();
    event.stopPropagation();
    select(shown.keyframes[index].id);
    const position = positionOf(event) ?? grip;
    drag.current = {
      pointerId: event.pointerId, kind: 'handle', index, side, curve: shown, baseline: shown, axes,
      clientX: event.clientX, clientY: event.clientY, moved: false,
      ids: [shown.keyframes[index].id], startOutTime: shown.keyframes[index].outTime, startSrcTime: shown.keyframes[index].srcTime,
      grab: { px: position.px - grip.px, py: position.py - grip.py },
    };
    svg.current?.focus({ preventScroll: true });
    svg.current?.setPointerCapture(event.pointerId);
  };

  const removeSelected = () => {
    if (drag.current) return;
    const ids = selectedIds.filter((id) => {
      const index = shown.keyframes.findIndex((point) => point.id === id);
      return index > 0 && index < shown.keyframes.length - 1;
    });
    if (!ids.length) return;
    const next = removeTimeRemapPoints(shown, ids, sourceLength);
    select(null);
    setHover(null);
    if (!same(next, shown)) void onCommit(next);
  };

  const commitSettings = (patch: Partial<Pick<ClipTimeRemap, 'enable' | 'interpMode' | 'audioFollow'>>) => {
    if (drag.current) return;
    const next = updateTimeRemapField(shown, patch, sourceLength);
    if (!same(next, shown)) void onCommit(next);
  };

  const toggleEnabled = () => {
    if (drag.current) return;
    const enabled = remap == null || !shown.enable;
    const next = enableTimeRemapField(draft ?? remap, enabled, sourceLength, currentDuration);
    if (remap == null || !same(next, shown)) void onCommit(next);
  };

  const commitCurve = (next: ClipTimeRemap) => {
    if (same(next, shown)) return;
    onPreview?.(next);
    void Promise.resolve(onCommit(next)).then(
      () => onPreview?.(null),
      () => onPreview?.(null),
    );
  };

  const copySelected = () => {
    if (drag.current || !selectedIds.length) return;
    const payload = copyTimeRemapPoints(shown, selectedIds, sourceLength);
    if (payload) writeTimeRemapPointsClipboard(payload);
  };

  const pasteSelected = () => {
    if (drag.current) return;
    const payload = readTimeRemapPointsClipboard();
    if (!payload) return;
    const pasted = pasteTimeRemapPoints(shown, payload, sourceLength, atOutTime != null ? { atOutTime } : undefined);
    if (!pasted.addedIds.length) return;
    select(pasted.addedIds[0]!);
    setHover(null);
    commitCurve(pasted.remap);
  };

  const applyPreset = (preset: string) => {
    if (drag.current || !active) return;
    select(null);
    setHover(null);
    commitCurve(applyTimeRemapPreset(shown, preset, sourceLength, currentDuration));
  };

  const smooth = () => {
    if (drag.current || !active || shown.keyframes.length < 3) return;
    commitCurve(smoothTimeRemapHandles(shown, sourceLength));
  };

  const exportCurve = () => {
    setExportFailed(false);
    void downloadTimeRemapThumbnail(shown, sourceLength, axes.xMax, labels.title).catch(() => setExportFailed(true));
  };

  const reset = () => {
    if (drag.current || !active) return;
    select(null);
    setHover(null);
    commitCurve(resetTimeRemap(shown, sourceLength));
  };

  const resetSegment = (index: number) => {
    if (drag.current || !active || !Number.isInteger(index) || index < 0 || index >= shown.keyframes.length - 1) return;
    commitCurve(resetTimeRemapSegment(shown, index, sourceLength));
  };

  const switchButton = (checked: boolean, label: string, onClick: () => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onClick}
      className="flex min-w-0 items-center gap-1.5 rounded-[4px] px-1 py-1 text-left text-[10.5px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
    >
      <span aria-hidden className={`flex h-3 w-5 shrink-0 items-center rounded-full p-px transition ${checked ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'}`}>
        <span className={`h-2.5 w-2.5 rounded-full bg-[var(--bg-panel)] shadow-sm transition ${checked ? 'translate-x-2' : ''}`} />
      </span>
      <span className="truncate">{label}</span>
    </button>
  );

  return (
    <div data-time-remap-field="" className="flex min-w-0 flex-col gap-1.5">
      <div className="flex h-5 items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
        <span className="truncate">{labels.title}</span>
        <span className="flex shrink-0 items-center gap-1">
          <span data-time-remap-duration="" className="tabular-nums" title={labels.title}>
            {active && Math.abs(duration - currentDuration) > 0.001 ? `${seconds(currentDuration)} → ${seconds(duration)}` : seconds(duration)}
          </span>
          {active ? (
            <button type="button" aria-label={labels.reset} title={labels.reset} onClick={reset} className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              <RotateCcw size={11} aria-hidden />
            </button>
          ) : null}
        </span>
      </div>

      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-1">
        {switchButton(remap != null && shown.enable, labels.enable, toggleEnabled)}
        <div className="flex min-w-0 items-center gap-1.5">
          <label htmlFor={id} className="shrink-0 text-[10.5px] text-[var(--text-muted)]">{labels.interpolation}</label>
          <select
            id={id}
            aria-label={labels.interpolation}
            value={shown.interpMode}
            onChange={(event) => commitSettings({ interpMode: event.currentTarget.value as ClipTimeRemap['interpMode'] })}
            className="h-[24px] min-w-0 flex-1 rounded-[4px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 text-[10.5px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
          >
            <option value="nearest">{labels.nearest}</option>
            <option value="blend">{labels.blend}</option>
            <option value="optical">{labels.optical}</option>
          </select>
        </div>
      </div>
      {switchButton(shown.audioFollow, labels.audio, () => commitSettings({ audioFollow: !shown.audioFollow }))}
      {shown.interpMode === 'optical' ? (
        <p role="note" data-time-remap-optical-fallback="" className="rounded-[4px] bg-[var(--bg-field)] px-1.5 py-1 text-[10px] leading-snug text-[var(--text-muted)]">
          {labels.opticalFallback}
        </p>
      ) : null}
      {active ? (
        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1">
          <select
            aria-label={labels.preset}
            value=""
            onChange={(event) => { if (event.currentTarget.value) applyPreset(event.currentTarget.value); }}
            className="h-[24px] min-w-0 rounded-[4px] border border-[var(--border)] bg-[var(--bg-field)] px-1 text-[10px] text-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
          >
            <option value="">{labels.choosePreset}</option>
            {TIME_REMAP_PRESETS.map((preset) => <option key={preset.id} value={preset.id} title={preset.description}>{preset.label}</option>)}
          </select>
          <button type="button" data-time-remap-smooth="" aria-label={labels.smooth} title={labels.smooth}
            disabled={shown.keyframes.length < 3} onClick={smooth}
            className="flex h-[24px] items-center gap-1 rounded-[4px] px-1.5 text-[10px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-30">
            <WandSparkles size={10} aria-hidden />{labels.smooth}
          </button>
          <button type="button" data-time-remap-export="" aria-label={labels.exportCurve} title={labels.exportCurve} onClick={exportCurve}
            className="flex h-[24px] w-6 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <Download size={11} aria-hidden />
          </button>
        </div>
      ) : null}
      {exportFailed ? <p role="alert" className="text-[10px] text-[var(--danger,#e5484d)]">{labels.exportFailed}</p> : null}
      {active ? (
        <div className="flex items-center gap-1">
          <button type="button" data-time-remap-copy-curve="" aria-label={labels.copyCurve} title={labels.copyCurve}
            onClick={() => copyRemapToClipboard(shown, sourceLength)}
            className="flex h-5 min-w-0 flex-1 items-center justify-center gap-1 rounded-[4px] text-[10px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <Copy size={10} aria-hidden />{labels.copyCurve}
          </button>
          <button type="button" aria-label={labels.resetPrevious} title={labels.resetPrevious}
            disabled={selectedIndex < 0 || selectedIndex >= shown.keyframes.length - 1}
            onClick={() => resetSegment(selectedIndex - 1)}
            className="flex h-5 w-6 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-30">
            <RotateCcw size={10} aria-hidden />
          </button>
          <button type="button" aria-label={labels.resetNext} title={labels.resetNext}
            disabled={selectedIndex < 0 || selectedIndex >= shown.keyframes.length - 1}
            onClick={() => resetSegment(selectedIndex)}
            className="flex h-5 w-6 items-center justify-center rounded-[4px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-30">
            <RotateCcw size={10} aria-hidden className="-scale-x-100" />
          </button>
        </div>
      ) : null}

      <div className="relative min-w-0">
        <svg
          ref={svg}
          viewBox={`0 0 ${graph.width} ${graph.height}`}
          role="group"
          tabIndex={0}
          aria-label={`${labels.graph}. ${labels.hint}`}
          data-time-remap-graph=""
          className="h-[104px] w-full touch-none select-none rounded-[5px] bg-[var(--bg-field)] outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current) return;
            const position = positionOf(event);
            if (!position) return;
            if (event.ctrlKey || event.metaKey) {
              event.preventDefault();
              event.stopPropagation();
              const at = timeRemapFieldGraphPosition(position.px, position.py, axes);
              const added = addTimeRemapFieldPoint(shown, at.outTime, sourceLength);
              if (added.selectedId) {
                select(added.selectedId);
                setHover(readoutAt(position, added.remap));
                void onCommit(added.remap);
              }
            } else {
              select(null);
            }
          }}
          onPointerMove={(event) => {
            if (drag.current) updateDrag(event);
            else {
              const position = positionOf(event);
              if (position) setHover(readoutAt(position));
            }
          }}
          onPointerUp={(event) => finishDrag(event, true)}
          onPointerCancel={(event) => finishDrag(event, false)}
          onLostPointerCapture={(event) => cancelDrag(event)}
          onPointerLeave={() => { if (!drag.current) setHover(null); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && drag.current) {
              event.preventDefault();
              event.stopPropagation();
              cancelDrag();
            } else if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key.toLowerCase() === 'c' || event.key.toLowerCase() === 'v')) {
              event.preventDefault();
              event.stopPropagation();
              if (event.key.toLowerCase() === 'c') copySelected();
              else pasteSelected();
            } else if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              event.stopPropagation();
              removeSelected();
            }
          }}
        >
          <title>{labels.graph}</title>
          <rect x={graph.left} y={graph.top} width={graph.graphWidth} height={graph.graphHeight} fill="none" stroke="var(--border-strong)" strokeWidth="1" />
          {[0.25, 0.5, 0.75].map((part) => (
            <React.Fragment key={part}>
              <line x1={graph.left + graph.graphWidth * part} y1={graph.top} x2={graph.left + graph.graphWidth * part} y2={graph.top + graph.graphHeight} stroke="var(--border)" strokeWidth="0.7" strokeDasharray="2 3" />
              <line x1={graph.left} y1={graph.top + graph.graphHeight * part} x2={graph.left + graph.graphWidth} y2={graph.top + graph.graphHeight * part} stroke="var(--border)" strokeWidth="0.7" strokeDasharray="2 3" />
            </React.Fragment>
          ))}
          <text x={graph.left} y={graph.height - 6} fill="var(--text-faint)" fontSize="7">0</text>
          <text x={graph.left + graph.graphWidth} y={graph.height - 6} textAnchor="end" fill="var(--text-faint)" fontSize="7">{axes.xMax.toFixed(2)} · {labels.output}</text>
          <text x={graph.left - 3} y={graph.top + graph.graphHeight + 2} textAnchor="end" fill="var(--text-faint)" fontSize="7">0</text>
          <text x={graph.left + 2} y={graph.top + 7} fill="var(--text-faint)" fontSize="7">{axes.yMax.toFixed(2)}</text>
          <path d={path} fill="none" stroke="var(--text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" data-time-remap-curve="" />

          {selected && selectedIndex >= 0 ? (['in', 'out'] as const).map((side) => {
            const grip = handleGrip(selectedIndex, side);
            if (!grip) return null;
            const centre = timeRemapFieldPointPosition(selected.outTime, selected.srcTime, axes);
            return (
              <g key={side} data-time-remap-handle={side}>
                <line x1={centre.px} y1={centre.py} x2={grip.px} y2={grip.py} stroke="var(--accent)" strokeWidth="1" />
                <circle
                  cx={grip.px}
                  cy={grip.py}
                  r="3.5"
                  role="button"
                  tabIndex={0}
                  aria-label={`${side === 'in' ? labels.inHandle : labels.outHandle}: ${labels.keyframe} ${selectedIndex + 1}`}
                  fill="var(--bg-panel)"
                  stroke="var(--accent)"
                  strokeWidth="1.5"
                  className="cursor-grab active:cursor-grabbing"
                  onFocus={() => select(selected.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      event.stopPropagation();
                      select(selected.id);
                    }
                  }}
                  onPointerDown={(event) => startHandleDrag(event, selectedIndex, side, grip)}
                />
              </g>
            );
          }) : null}

          {points.map(({ point, index, px, py }) => {
            const isSelected = selectedIds.includes(point.id);
            return (
              <circle
                key={point.id}
                cx={px}
                cy={py}
                r={isSelected ? 4.5 : 4}
                role="button"
                tabIndex={0}
                aria-label={`${labels.keyframe} ${index + 1}: ${labels.output} ${seconds(point.outTime)}, ${labels.source} ${seconds(point.srcTime)}`}
                aria-pressed={isSelected}
                fill={isSelected ? 'var(--accent)' : 'var(--bg-panel)'}
                stroke={isSelected ? 'var(--accent)' : 'var(--text)'}
                strokeWidth="1.5"
                data-time-remap-point={index}
                className="cursor-grab active:cursor-grabbing"
                onFocus={() => select(point.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    select(point.id);
                  }
                }}
                onPointerDown={(event) => startPointDrag(event, index)}
              />
            );
          })}
        </svg>
        {hover ? (
          <div
            role="tooltip"
            data-time-remap-tooltip=""
            className="pointer-events-none absolute z-10 min-w-[118px] -translate-x-1/2 rounded-[4px] border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1 text-[10px] leading-relaxed text-[var(--text)] shadow-lg"
            style={{
              left: `${Math.max(18, Math.min(82, hover.px / graph.width * 100))}%`,
              top: `${Math.max(0, hover.py / graph.height * 100)}%`,
            }}
          >
            <div className="tabular-nums">{seconds(hover.outTime)} → {seconds(hover.srcTime)}</div>
            <div className="tabular-nums text-[var(--text-muted)]">{seconds(duration)} · {speed(hover.speedPercent)}</div>
          </div>
        ) : null}
      </div>
      <p className="px-0.5 text-[10.5px] leading-snug text-[var(--text-faint)]">{labels.hint}</p>
    </div>
  );
}
