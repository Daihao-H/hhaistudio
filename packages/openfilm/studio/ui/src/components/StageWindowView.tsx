/**
 * The picture alone, in its own window (W2): what the main window's ProjectView draws when its page was opened at
 * `?scope=stage`. Nothing of the editor is mounted here — no timeline, no panels, no library, no stage select — only
 * the picture, a timecode, a zoom and full screen. It follows the main window's player: it plays on the line sent to it
 * and seeks when it is more than 80 ms off it (lib/stage-window).
 */
import * as React from 'react';
import { ArrowLeftToLine, GripHorizontal, Maximize2, Minimize2, Minus, X, ZoomIn, ZoomOut } from 'lucide-react';
import { Preview, type FilmInfo, type PlayedReport, type PreviewHandle } from '@/editor/Preview';
import type { ClipSpan } from '@/lib/film-shape';
import { formatTimecode } from '@/lib/timecode';
import { studioHost, type HostPlayhead, type HostStageDockState } from '@/lib/host';
import { needsCorrection, playheadAt } from '@/lib/stage-window';
import { useStageText } from '@/lib/stage-window-text';

type Props = {
  projectId: string;
  preview: React.RefObject<PreviewHandle | null>;
  folder: string;
  stage: { w: number; h: number };
  fps: number;
  waiting: boolean;
  /** A proxy for footage the film plays is being made: a film that could not load it is waiting, not broken. */
  preparing?: boolean;
  onInfo: (info: FilmInfo) => void;
  onKey?: (event: KeyboardEvent) => void;
  onError?: (message: string | null) => void;
  onPlayed?: (report: PlayedReport) => void;
  onSpans?: (spans: ClipSpan[]) => void;
  onUndecoded?: (src: string) => void;
  onShown?: () => void;
};

/** The stage window's chrome goes once the pointer rests: the picture is what the window is for. */
export function StageWindowView({ projectId, preview, folder, stage, fps, waiting, preparing, onInfo, onKey, onError, onPlayed, onSpans, onUndecoded, onShown }: Props) {
  const text = useStageText();
  const [shown, setShown] = React.useState<HostPlayhead | null>(null);
  const [zoom, setZoom] = React.useState(1);
  const [full, setFull] = React.useState(false);
  const [dock, setDock] = React.useState<HostStageDockState>({ open: true, projectId, active: false, over: false });
  const dragPointer = React.useRef<number | null>(null);
  const host = studioHost?.stageWindow;
  /* where the master's line was when its last playhead came: this page's clock, not the film's */
  const line = React.useRef<{ playhead: HostPlayhead; at: number } | null>(null);

  React.useEffect(() => host?.onDock(setDock) ?? (() => {}), [host]);
  React.useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || dragPointer.current == null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      host?.dragCancel();
      dragPointer.current = null;
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [host]);
  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !host || dragPointer.current != null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragPointer.current = event.pointerId;
    host.dragStart();
  };
  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointer.current !== event.pointerId) return;
    event.preventDefault();
    host?.dragMove();
  };
  const finishDrag = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    if (dragPointer.current !== event.pointerId) return;
    dragPointer.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (cancelled) host?.dragCancel();
    else host?.dragEnd();
  };

  React.useEffect(() => {
    const host = studioHost?.stageWindow;
    if (!host) return undefined;
    return host.onPlayhead((next) => {
      if (!next || !Number.isFinite(next.t) || !Number.isFinite(next.rate)) return;
      const now = performance.now();
      const watch = preview.current;
      const last = line.current;
      if (next.playing) {
        const here = last ? playheadAt(last.playhead, now - last.at) : null;
        if (here == null || !last?.playhead.playing || needsCorrection(here, next.t)) watch?.play?.({ t: next.t, at: now, rate: next.rate });
      } else {
        watch?.seek(next.t);
      }
      line.current = { playhead: next, at: now };
      setShown(next);
    });
  }, [preview]);

  /* the timecode follows while it plays, four times a second (the picture draws itself) */
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    if (!shown?.playing) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(timer);
  }, [shown?.playing]);

  React.useEffect(() => {
    const watch = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', watch);
    return () => document.removeEventListener('fullscreenchange', watch);
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };
  const now = line.current ? playheadAt(line.current.playhead, performance.now() - line.current.at) : (shown?.t ?? 0);

  return (
    <div data-stage-window={projectId} className="group/stage flex h-screen w-screen flex-col overflow-hidden bg-black text-white">
      {host ? (
        <div data-stage-drag-handle="" aria-label={text('dragHandle')} title={text('openInWindowHint')}
          className={`relative flex h-8 shrink-0 touch-none select-none items-center border-b bg-black/95 px-2 ${dock.active && dock.over ? 'border-[var(--accent)]' : 'border-white/10'} ${dock.active ? 'cursor-grabbing' : 'cursor-grab'}`}
          onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={(event) => finishDrag(event)} onPointerCancel={(event) => finishDrag(event, true)}
          onLostPointerCapture={(event) => finishDrag(event, true)}>
          <GripHorizontal size={15} className="shrink-0 text-white/35" aria-hidden />
          <span className="min-w-0 flex-1 truncate px-2 text-[11px] text-white/45">{text('monitor')}</span>
          {dock.active ? (
            <span role="status" className={`pointer-events-none absolute inset-x-0 top-8 mx-auto w-fit max-w-[90%] rounded-[6px] px-3 py-1.5 text-center text-[12px] shadow-xl ${dock.over ? 'bg-[var(--accent)] text-white' : 'bg-black/85 text-white/80'}`}>
              {text(dock.over ? 'releaseToDock' : 'dragHandle')}
            </span>
          ) : null}
          <button type="button" aria-label={text('dock')} title={text('dock')} onPointerDown={(event) => event.stopPropagation()} onClick={() => void host.close()}
            className="rounded-[6px] p-1 text-white/55 hover:bg-white/10 hover:text-white"><ArrowLeftToLine size={14} /></button>
          <button type="button" aria-label={text('minimize')} title={text('minimize')} onPointerDown={(event) => event.stopPropagation()} onClick={() => host.minimize()}
            className="rounded-[6px] p-1 text-white/55 hover:bg-white/10 hover:text-white"><Minus size={14} /></button>
          <button type="button" aria-label={text('close')} title={text('close')} onPointerDown={(event) => event.stopPropagation()} onClick={() => void host.close()}
            className="rounded-[6px] p-1 text-white/55 hover:bg-white/10 hover:text-white"><X size={14} /></button>
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div className="absolute inset-0" style={{ transform: zoom === 1 ? undefined : `scale(${zoom})`, transformOrigin: 'center' }}>
          <Preview ref={preview} folder={folder} stage={stage} time={() => now} fps={fps} waiting={waiting} preparing={preparing} onInfo={onInfo} onKey={onKey} onError={onError} onPlayed={onPlayed} onSpans={onSpans} onUndecoded={onUndecoded} onShown={onShown}>
            <div className="pointer-events-none absolute right-3 top-3 rounded-[6px] bg-black/55 px-2 py-1 text-[11px] tracking-wide text-white/80" data-stage-hint>
              {text('monitor')} · {text('monitorHint')}
            </div>
          </Preview>
        </div>
      </div>
      <div className="flex h-9 shrink-0 items-center gap-2 border-t border-white/10 bg-black px-3 text-[12px] text-white/80" data-stage-bar>
        <span className={`h-1.5 w-1.5 rounded-full ${shown?.playing ? 'bg-emerald-400' : 'bg-white/30'}`} aria-hidden />
        <span className="font-mono tabular-nums" data-stage-timecode>{formatTimecode(now * 1000, { fps })}</span>
        <span className="min-w-0 flex-1" />
        <button type="button" onClick={() => setZoom((value) => Math.max(1, Math.round((value - 0.25) * 100) / 100))} aria-label={text('zoomOut')} className="rounded-[6px] p-1 hover:bg-white/10"><ZoomOut size={15} /></button>
        <span className="w-9 text-center font-mono text-[11px] text-white/60" data-stage-zoom>{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setZoom((value) => Math.min(3, Math.round((value + 0.25) * 100) / 100))} aria-label={text('zoomIn')} className="rounded-[6px] p-1 hover:bg-white/10"><ZoomIn size={15} /></button>
        <button type="button" onClick={toggleFull} aria-label={full ? text('exitFullscreen') : text('fullscreen')} className="rounded-[6px] p-1 hover:bg-white/10">{full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
      </div>
    </div>
  );
}
