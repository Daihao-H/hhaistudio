/**
 * The picture alone, in its own window (W2): what the main window's ProjectView draws when its page was opened at
 * `?scope=stage`. Nothing of the editor is mounted here — no timeline, no panels, no library, no stage select — only
 * the picture, a timecode, a zoom and full screen. It follows the main window's player: it plays on the line sent to it
 * and seeks when it is more than 80 ms off it (lib/stage-window).
 */
import * as React from 'react';
import { Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';
import { Preview, type FilmInfo, type PlayedReport, type PreviewHandle } from '@/editor/Preview';
import type { ClipSpan } from '@/lib/film-shape';
import { formatTimecode } from '@/lib/timecode';
import { studioHost, type HostPlayhead } from '@/lib/host';
import { needsCorrection, playheadAt } from '@/lib/stage-window';
import { useStageText } from '@/lib/stage-window-text';

type Props = {
  projectId: string;
  preview: React.RefObject<PreviewHandle | null>;
  folder: string;
  stage: { w: number; h: number };
  fps: number;
  waiting: boolean;
  onInfo: (info: FilmInfo) => void;
  onKey?: (event: KeyboardEvent) => void;
  onError?: (message: string | null) => void;
  onPlayed?: (report: PlayedReport) => void;
  onSpans?: (spans: ClipSpan[]) => void;
  onUndecoded?: (src: string) => void;
  onShown?: () => void;
};

/** The stage window's chrome goes once the pointer rests: the picture is what the window is for. */
export function StageWindowView({ projectId, preview, folder, stage, fps, waiting, onInfo, onKey, onError, onPlayed, onSpans, onUndecoded, onShown }: Props) {
  const text = useStageText();
  const [shown, setShown] = React.useState<HostPlayhead | null>(null);
  const [zoom, setZoom] = React.useState(1);
  const [full, setFull] = React.useState(false);
  /* where the master's line was when its last playhead came: this page's clock, not the film's */
  const line = React.useRef<{ playhead: HostPlayhead; at: number } | null>(null);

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
    <div data-stage-window={projectId} className="flex h-screen w-screen flex-col overflow-hidden bg-black text-white">
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div className="absolute inset-0" style={{ transform: zoom === 1 ? undefined : `scale(${zoom})`, transformOrigin: 'center' }}>
          <Preview ref={preview} folder={folder} stage={stage} time={() => now} fps={fps} waiting={waiting} onInfo={onInfo} onKey={onKey} onError={onError} onPlayed={onPlayed} onSpans={onSpans} onUndecoded={onUndecoded} onShown={onShown}>
            <div className="pointer-events-none absolute right-3 top-3 rounded bg-black/55 px-2 py-1 text-[11px] tracking-wide text-white/80" data-stage-hint>
              {text('monitor')} · {text('monitorHint')}
            </div>
          </Preview>
        </div>
      </div>
      <div className="flex h-9 shrink-0 items-center gap-2 border-t border-white/10 bg-black px-3 text-[12px] text-white/80" data-stage-bar>
        <span className={`h-1.5 w-1.5 rounded-full ${shown?.playing ? 'bg-emerald-400' : 'bg-white/30'}`} aria-hidden />
        <span className="font-mono tabular-nums" data-stage-timecode>{formatTimecode(now * 1000, { fps })}</span>
        <span className="min-w-0 flex-1" />
        <button type="button" onClick={() => setZoom((value) => Math.max(1, Math.round((value - 0.25) * 100) / 100))} aria-label={text('zoomOut')} className="rounded p-1 hover:bg-white/10"><ZoomOut size={15} /></button>
        <span className="w-9 text-center font-mono text-[11px] text-white/60" data-stage-zoom>{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setZoom((value) => Math.min(3, Math.round((value + 0.25) * 100) / 100))} aria-label={text('zoomIn')} className="rounded p-1 hover:bg-white/10"><ZoomIn size={15} /></button>
        <button type="button" onClick={toggleFull} aria-label={full ? text('exitFullscreen') : text('fullscreen')} className="rounded p-1 hover:bg-white/10">{full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
      </div>
    </div>
  );
}
