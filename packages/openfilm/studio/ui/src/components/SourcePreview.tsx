/**
 * The viewer showing one media file instead of the film: what an editor's source monitor does when a clip is picked
 * in the media pane. Video and sound play with their own playhead; a still is shown. The film stays
 * loaded behind it, so going back costs nothing: Esc, or picking anything on the timeline (the host clears it).
 *
 * While it is up the keys are its own, as a source monitor's: I and O mark the part of the file to use (X lets the
 * marks go), and `,` inserts it at the film's playhead, `.` overwrites there (lib/media-place).
 */
import React from 'react';
import { Expand } from 'lucide-react';
import { anchorTime, type Anchor } from '@/editor/player';
import { useT } from '@/i18n';
import { STILL_DROP_MS } from '@/lib/asset-timeline';
import type { SourceRange } from '@/lib/media-place';
import { nextPatch, patchApplies, type PatchTrack, type SourcePatch, type SourcePatchRole } from '@/lib/source-patch';
import { clearResourceDrag, dragPicture, setResourceDragData } from '@/lib/resource-drag';
import { marksOf, rangeOfMarks, setMarksOf, type SourceMarks } from '@/lib/source-marks';
import { exactRate, formatTimecode, snapToFrame, useTimecodeFps } from '@/lib/timecode';
import { cuePlain, readVtt } from '../../../../src/captions.mjs';
import { type MediaSources, type WorkspaceResource } from '@/lib/workspace-resources';
import { keyAction } from '@/lib/keymap-store';
import { isTypingTarget } from './typing-target';
import { CLEAR, KIND_ICON, MediaPreview } from './MediaPreview';
import { PANE_BTN, PANE_ICON } from './dock-pane-bar';
import { Tooltip } from './Tooltip';
import { ViewerBar } from './ViewerBar';

/**
 * The source's keys while it is up (before the editor's own: these are the source monitor's): I / O mark, X lets the
 * marks go, `,` / `.` put the part marked on the film (by default; lib/keymap). Not while typing.
 */
function useSourceKeys(
  path: string, time: number, duration: number, onPlace: SourcePreviewProps['onPlace'], patch?: SourcePatch,
) {
  const [marks, setMarksState] = React.useState<SourceMarks>(() => marksOf(path));
  React.useEffect(() => { setMarksState(marksOf(path)); }, [path]);
  const setMarks = React.useCallback((next: SourceMarks) => { setMarksOf(path, next); setMarksState(next); }, [path]);
  const now = React.useRef({ time, duration, marks, patch });
  now.current = { time, duration, marks, patch };
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"]')) return;
      const { time: at, duration: dur, marks: m, patch: p } = now.current;
      const action = keyAction(e);
      /* on the file's own frame grid, as the film's marks are on the film's */
      const ms = Math.round(Math.min(dur, snapToFrame(at * 1000) / 1000) * 1000);
      let next: SourceMarks | null = null;
      if (action === 'mark-in') next = { inMs: ms, outMs: m.outMs != null && m.outMs > ms ? m.outMs : null };
      else if (action === 'mark-out') next = { inMs: m.inMs != null && m.inMs < ms ? m.inMs : null, outMs: ms };
      else if (action === 'clear-range') next = { inMs: null, outMs: null };
      else if ((action === 'insert-source' || action === 'overwrite-source') && onPlace) {
        e.preventDefault();
        e.stopPropagation();
        onPlace(action === 'insert-source' ? 'insert' : 'overwrite', rangeOfMarks(m, dur * 1000), p);
        return;
      } else return;
      e.preventDefault();
      e.stopPropagation();
      setMarks(next);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onPlace, setMarks]);
  return marks;
}

/**
 * Where the source is, as a line across the viewer: the part played filled, a knob while the pointer is over it or
 * dragging. Clicking anywhere on it goes there; dragging scrubs.
 */
function Scrubber({ time, duration, onSeek, label, marks }: { time: number; duration: number; onSeek: (sec: number) => void; label: string; marks?: SourceMarks }) {
  const [dragging, setDragging] = React.useState(false);
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * duration;
  };
  const part = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;
  /* the marks are held in the file's ms, the line works in seconds */
  const inSec = marks?.inMs != null ? marks.inMs / 1000 : null;
  const outSec = marks?.outMs != null ? marks.outMs / 1000 : null;
  return (
    <div
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={time}
      /* not focusable: the arrow keys stay the film's (its playhead is where `,` and `.` put the part marked) */
      className="group relative mx-3 flex h-3 shrink-0 cursor-pointer items-center"
      onPointerDown={(e) => { if (!(duration > 0)) return; e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); onSeek(at(e)); }}
      onPointerMove={(e) => { if (dragging) onSeek(at(e)); }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
    >
      <div className={`relative w-full overflow-hidden rounded-full bg-white/15 transition-[height] ${dragging ? 'h-1' : 'h-0.5 group-hover:h-1'}`}>
        <div className="absolute inset-y-0 left-0 bg-[var(--accent)]" style={{ width: `${part * 100}%` }} />
      </div>
      {/* the part marked with I and O: a band over the line, its ends standing up from it */}
      {marks && duration > 0 && (inSec != null || outSec != null) ? (() => {
        const from = Math.max(0, Math.min(1, (inSec ?? 0) / duration));
        const to = Math.max(0, Math.min(1, (outSec ?? duration) / duration));
        return (
          <span aria-hidden data-source-marks={`${inSec ?? ''}-${outSec ?? ''}`} className="pointer-events-none absolute inset-y-0" style={{ left: `${from * 100}%`, width: `${Math.max(0, to - from) * 100}%` }}>
            <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[var(--accent)] opacity-70" />
            {inSec != null ? <span className="absolute -top-0.5 bottom-[-2px] left-0 w-[2px] rounded-full bg-[var(--accent)]" /> : null}
            {outSec != null ? <span className="absolute -top-0.5 bottom-[-2px] right-0 w-[2px] rounded-full bg-[var(--accent)]" /> : null}
          </span>
        );
      })() : null}
      <span
        className={`pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-[var(--accent)] shadow transition-opacity ${dragging ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
        style={{ left: `${part * 100}%` }}
      />
    </div>
  );
}

/** The source's own transport: its scrub line, then the bar the film's viewer has (time, play, and its name). */
function SourceBar({ time, duration, playing, onToggle, onSeek, disabled, marks, onFullscreen }: {
  time: number; duration: number; playing: boolean; onToggle: () => void; onSeek: (sec: number) => void; disabled?: boolean;
  marks?: SourceMarks;
  onFullscreen: () => void;
}) {
  const t = useT();
  const marked = marks && (marks.inMs != null || marks.outMs != null)
    ? `${formatTimecode(marks.inMs ?? 0, { hours: false })} – ${formatTimecode(marks.outMs ?? duration * 1000, { hours: false })}`
    : null;
  return (
    <div className="shrink-0 pt-1">
      <Scrubber time={time} duration={disabled ? 0 : duration} onSeek={onSeek} label={t('media.scrub')} marks={marks} />
      <ViewerBar
        timeMs={time * 1000}
        totalMs={disabled ? 0 : duration * 1000}
        playing={playing}
        onPlayPause={onToggle}
        onFullscreen={onFullscreen}
        /* the part marked with I and O, while there is one (`,` and `.` put it on the film) */
        extra={marked ? <span data-source-range="" className="shrink-0 text-[11px] tabular-nums text-[var(--accent)]">{marked}</span> : undefined}
      />
    </div>
  );
}

/** The preview full screen, or back (the same button). */
function toggleFullscreen(el: HTMLElement | null) {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void el?.requestFullscreen?.().catch(() => {});
}

export interface SourcePreviewProps {
  file: WorkspaceResource;
  sources: MediaSources;
  onClose: () => void;
  /** Put the file on the film at its playhead: the part marked (null: all of it), inserted or over what is there. */
  onPlace?: (mode: 'insert' | 'overwrite', range: SourceRange | null, patch?: SourcePatch) => void;
  /** The V / A patches (lib/source-patch): the tracks the source monitor puts its picture and its sound on. */
  patch?: SourcePatch;
  patchTracks?: { video: readonly PatchTrack[]; audio: readonly PatchTrack[] };
  /** A patch pressed: that side's next track, or null for the placement's own rule. */
  onPatchChange?: (role: SourcePatchRole, patch: number | null) => void;
}

/**
 * The source monitor's V / A patches (plan M2-1): which track the picture and the sound of what is shown go to when
 * `,` or `.` puts it on the film. A press cycles that side's tracks and then off; off leaves the placement's own rule
 * to choose. A locked track can be patched (its head shows the lock) and the placement then refuses, rather than
 * writing to a track nobody asked for.
 */
function SourcePatchBar({ file, patch, tracks, onChange }: {
  file: WorkspaceResource;
  patch?: SourcePatch;
  tracks?: { video: readonly PatchTrack[]; audio: readonly PatchTrack[] };
  onChange?: (role: SourcePatchRole, patch: number | null) => void;
}) {
  const t = useT();
  return (
    <div data-source-patch-bar="" className="flex h-6 shrink-0 items-center gap-1.5 px-3 text-[11px] text-[var(--text-muted)]">
      {(['video', 'audio'] as const).map((role) => {
        const list = tracks?.[role] ?? [];
        const applies = patchApplies(file.kind, role);
        const current = patch?.[role] ?? null;
        const found = current == null ? undefined : list.find((track) => track.index === current);
        const label = current == null ? t('media.patch.off') : found?.label ?? String(current + 1);
        return (
          <button key={role} type="button" disabled={!applies || !onChange || !list.length}
            data-source-patch={role} data-source-patch-track={current ?? ''}
            data-source-patch-locked={found?.locked ? '' : undefined}
            aria-label={t(role === 'video' ? 'media.patch.video' : 'media.patch.audio')}
            title={t(role === 'video' ? 'media.patch.video' : 'media.patch.audio')}
            onClick={() => onChange?.(role, nextPatch(list, current))}
            className={`flex h-4 items-center gap-1 rounded-[6px] border px-1 tabular-nums transition-colors disabled:opacity-35 ${
              current != null ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border)] text-[var(--text-faint)]'}`}>
            <span className="font-medium">{role === 'video' ? 'V' : 'A'}</span>
            <span data-source-patch-label="">{label}</span>
          </button>
        );
      })}
      <span className="ml-auto truncate text-[10px] text-[var(--text-faint)]">{t('media.patch.hint')}</span>
    </div>
  );
}

/** A WebVTT's lines as they read (a transcript, a subtitle file): each one's time, and what it says. */
function VttLines({ url }: { url: string }) {
  const t = useT();
  const [lines, setLines] = React.useState<{ start: number; text: string }[] | null>(null);
  React.useEffect(() => {
    let current = true;
    setLines(null);
    fetch(url).then((r) => (r.ok ? r.text() : '')).then(
      (text) => { if (current) setLines(readVtt(text).cues.map((c) => ({ start: c.start, text: cuePlain(c.text) }))); },
      () => { if (current) setLines([]); },
    );
    return () => { current = false; };
  }, [url]);
  if (!lines) return null;
  if (!lines.length) return <p className="text-[12px] text-[var(--text-faint)]">{t('media.transcriptEmpty')}</p>;
  return (
    <ol className="flex flex-col gap-1.5">
      {lines.map((line, i) => (
        <li key={i} className="flex gap-2 text-[12px] leading-[17px]">
          <span className="shrink-0 tabular-nums text-[var(--text-faint)]">{clockOf(line.start)}</span>
          <span className="min-w-0 break-words text-[var(--text)]">{line.text}</span>
        </li>
      ))}
    </ol>
  );
}

/** Seconds as a line's time: 0:04, 1:12. */
import { durationClock as clockOf } from '@/lib/duration-clock';

/** A picture or a video laid out at its own shape (`fitted`), as large as the room around it allows (its cq units). */
const FIT = 'block shrink-0 object-contain';
const fitted = (shape: number | null): React.CSSProperties => (shape
  ? { ...CLEAR, aspectRatio: String(shape), width: `min(100cqw, calc(100cqh * ${shape}))`, height: 'auto' }
  : { width: '100%', height: '100%' });

import { AudioPreview } from './library/audio/AudioPreview';
import type { AuditionSource } from '@/lib/audition-source';

function AuditionPane({source}:{source:AuditionSource}) {
  const t = useT();
  const root = React.useRef<HTMLDivElement>(null);
  const player = React.useSyncExternalStore(source.subscribe,source.get,source.get);
  if (!player?.item) return null;
  const item = player.item;
  const message = player.error ? (player.error === 'timeout' ? 'previewTimeout' : 'previewFailed')
    : player.downloading ? (player.slow ? 'previewDownloadSlow' : 'previewDownloading')
      : player.loading ? (player.slow ? 'previewSlow' : 'previewLoading') : null;
  return <div ref={root} data-asset-preview-control="" data-audio-player={player.status}
    className="flex h-full min-h-0 flex-col bg-[var(--bg-viewer)] text-[var(--text)]">
    <div className="flex min-h-7 items-center gap-2 px-3 text-xs">
      {message && <button role="status" className="text-[var(--accent)]" onClick={() => player.toggle(item,item.playUrl)}>
        {t('assetDrawer.'+message)} · {t(player.error ? 'assetDrawer.previewRetry' : 'assetDrawer.previewCancel')}
      </button>}
      <button className="ml-auto px-2 text-base" onClick={player.close} aria-label={t('assetDrawer.closePreview')}>×</button>
    </div>
    <AudioPreview player={player} renderTransport={(toggle,from,to) =>
      <SourceBar time={player.time} duration={player.duration || (item.durationMs ?? 0)/1000}
        playing={player.playing} onToggle={toggle} onSeek={player.seek} disabled={player.loading || Boolean(player.error)}
        marks={from || to < (player.duration*1000)-1 ? {inMs:from,outMs:to} : undefined}
        onFullscreen={() => toggleFullscreen(root.current)} />} />
  </div>;
}

export function SourcePreview(props: SourcePreviewProps | {audition:AuditionSource}) {
  if ('audition' in props) return <AuditionPane source={props.audition} />;
  /* a web page is previewed on its own: its own timeline from 0, driven here through Studio's bridge. Each file is a
     preview of its own (keyed by its path): another one picked starts at 0, paused, with nothing of the last one's
     clock (a frame of its playback could land after a reset and carry its time over) */
  return props.file.kind === 'mg'
    ? <PagePreview key={props.file.path} {...props} />
    : <MediaPreviewPane key={props.file.path} {...props} />;
}

function MediaPreviewPane({ file, sources, onClose, onPlace, patch, patchTracks, onPatchChange }: SourcePreviewProps) {
  const t = useT();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const mediaRef = React.useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [time, setTime] = React.useState(0);
  const [duration, setDuration] = React.useState((file.durationMs ?? 0) / 1000);
  const [failed, setFailed] = React.useState(false);
  const timed = file.kind === 'video' || file.kind === 'audio';
  const src = sources.file(file);

  React.useEffect(() => { setPlaying(false); setTime(0); setFailed(false); setDuration((file.durationMs ?? 0) / 1000); }, [file.path, file.durationMs]);
  /* a still has no part to mark: `,` and `.` put it whole */
  const marks = useSourceKeys(file.path, timed ? time : 0, timed ? duration : 0, onPlace, patch);

  /* dragging the source onto the timeline: the part marked with I and O, or all of it (lib/source-marks) */
  const onDragStart = (e: React.DragEvent) => {
    if (!timed) return;
    const range = rangeOfMarks(marks, duration * 1000);
    setResourceDragData(e.dataTransfer, {
      path: file.path,
      name: file.name,
      kind: file.kind,
      ...(file.durationMs != null ? { durationMs: file.durationMs } : {}),
      ...(range ?? {}),
    });
    dragPicture(e);
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  const toggle = React.useCallback(() => {
    const media = mediaRef.current;
    if (!media) return;
    if (media.paused) { if (media.ended || media.currentTime >= media.duration - 0.05) media.currentTime = 0; void media.play().catch(() => {}); }
    else media.pause();
  }, []);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      /* space plays the source while it is up, not the film behind it */
      if (e.key === ' ' && timed) { e.preventDefault(); e.stopPropagation(); toggle(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, timed, toggle]);

  /* the playhead follows the media every frame while it plays (timeupdate is 4 Hz) */
  React.useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const step = () => { const m = mediaRef.current; if (m) setTime(m.currentTime); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  /* the picture's shape once known: it is then laid out at it (fitted), its clear ground on it alone */
  const [shape, setShape] = React.useState<number | null>(null);
  React.useEffect(() => setShape(null), [file.path]);
  const shapeOf = (w: number, h: number) => { if (w > 0 && h > 0) setShape(w / h); };
  const mediaEvents = {
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onEnded: () => setPlaying(false),
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration); },
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => setTime(e.currentTarget.currentTime),
    onError: () => setFailed(true),
  };

  return (
    <div ref={rootRef} className="absolute inset-0 z-20 flex flex-col bg-[var(--bg-panel)]">
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 py-2.5 [container-type:size]" onClick={timed ? toggle : undefined}>
        {failed ? (
          <p className="text-[13px] text-[var(--text-muted)]">{t('media.cannotPreview')}</p>
        ) : file.kind === 'video' ? (
          <video
            key={file.path}
            data-asset-preview-control=""
            ref={mediaRef}
            src={src}
            /* a poster that fails to load covers the first frame in black: only when there is one */
            poster={sources.poster?.(file)}
            playsInline
            /* picked to be seen: it plays from the start at once (the click that picked it lets the sound play) */
            autoPlay
            preload="auto"
            className={FIT}
            style={fitted(shape)}
            draggable={timed}
            onDragStart={onDragStart}
            onDragEnd={() => clearResourceDrag()}
            {...mediaEvents}
            onLoadedMetadata={(e) => { shapeOf(e.currentTarget.videoWidth, e.currentTarget.videoHeight); mediaEvents.onLoadedMetadata?.(e); }}
          />
        ) : file.kind === 'image' ? (
          <img data-asset-preview-control="" src={src} alt={file.name} className={FIT} style={fitted(shape)} onError={() => setFailed(true)}
            onLoad={(e) => shapeOf(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} />
        ) : file.kind === 'audio' ? (
          <div
            data-asset-preview-control=""
            className="relative h-[42%] w-full max-w-[920px] overflow-hidden rounded-[6px]"
            draggable={timed}
            onDragStart={onDragStart}
            onDragEnd={() => clearResourceDrag()}
          >
            <MediaPreview file={file} sources={sources} />
            {duration > 0 ? <span className="pointer-events-none absolute inset-y-0 w-px bg-white/90" style={{ left: `${(time / duration) * 100}%` }} /> : null}
            <audio key={file.path} ref={mediaRef} src={src} preload="auto" autoPlay {...mediaEvents} />
          </div>
        ) : /\.vtt$/i.test(file.name) ? (
          /* a subtitle or transcript file: its lines, as they read */
          <div data-asset-preview-control="" className="h-full w-full max-w-[640px] overflow-y-auto py-2">
            <p className="mb-3 truncate text-[13px] font-medium text-[var(--text)]">{file.name}</p>
            <VttLines url={src} />
          </div>
        ) : (
          /* a file Studio does not play: what it is, by its icon and name */
          <div className="flex min-w-0 flex-col items-center gap-2 text-center">
            {React.createElement(KIND_ICON[file.kind], { size: 40, strokeWidth: 1.4, className: 'text-[var(--text-muted)]' })}
            <span className="max-w-full truncate text-[13px] font-medium text-[var(--text)]">{file.name}</span>
            <p className="text-[13px] text-[var(--text-muted)]">{t('media.cannotPreview')}</p>
          </div>
        )}
      </div>
      {onPlace ? <SourcePatchBar file={file} patch={patch} tracks={patchTracks} onChange={onPatchChange} /> : null}
      {timed ? (
        <SourceBar
          time={time}
          duration={duration}
          playing={playing}
          onToggle={toggle}
          onSeek={(v) => { const m = mediaRef.current; if (m) m.currentTime = v; setTime(v); }}
          marks={marks}
          onFullscreen={() => toggleFullscreen(rootRef.current)}
        />
      ) : (
        <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-[12px] text-[var(--text-muted)]">
          <span className="min-w-0 flex-1 truncate">{file.w && file.h ? `${file.w} × ${file.h}` : ''}</span>
          <Tooltip label={t('viewer.fullscreen')}>
            <button type="button" aria-label={t('viewer.fullscreen')} onMouseDown={(e) => e.preventDefault()} onClick={() => toggleFullscreen(rootRef.current)} className={PANE_BTN}>
              <Expand size={PANE_ICON} />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

/** Clock readings asked of a page as it comes up: the one answered soonest says best where its clock is. */
const CLOCK_PINGS = 5;

/**
 * One web page on its own, the way the preview plays the film: on the film's origin (a page is its author's code; on
 * the editor's origin it could reach the editor), with Studio's bridge in it, driven by messages. Still, it is told the
 * moment to draw (seek t → frame(t)); playing, the line it plays on, and it draws its own frames from it, on the
 * project's frame grid (studio/server/bridge.js `play`): no message a frame, so a busy editor does not hold the picture.
 * A page clip of Saved plays as the film had it: laid out at its clip's size, with the changes made in it.
 */
function PagePreview({ file, sources, onClose, onPlace, patch, patchTracks, onPatchChange }: SourcePreviewProps) {
  const t = useT();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const seq = React.useRef(0);
  const surface = sources.pageSurface?.(file) ?? null;
  /* what a page without a size of its own is laid out at: its clip's size, else 1920 × 1080 as a page on its own */
  const laid = file.bundle?.size ?? { w: 1920, h: 1080 };
  const overrides = file.bundle?.overrides ?? null;
  const origin = React.useMemo(() => {
    try { return surface ? new URL(surface, window.location.href).origin : null; } catch { return null; }
  }, [surface]);
  const [size, setSize] = React.useState<{ w: number; h: number; duration: number } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [time, setTime] = React.useState(0);
  const [scale, setScale] = React.useState(1);
  /* playing draws each frame of the project's rate, as the film would draw the page, none between */
  const fps = exactRate(useTimecodeFps());
  const fpsRef = React.useRef(fps);
  fpsRef.current = fps;

  const post = React.useCallback((message: object) => {
    if (!origin) return;
    frameRef.current?.contentWindow?.postMessage({ source: 'openfilm-studio', ...message }, origin);
  }, [origin]);
  /* the picture at t: at the very end of a page with a duration its last frame (it draws below its duration) */
  const end = size?.duration ? size.duration - 1e-3 : Infinity;
  const draw = React.useCallback((at: number) => {
    post({ type: 'seek', seq: ++seq.current, t: Math.max(0, Math.min(at, end)) });
  }, [post, end]);
  /*
   * Playing: the line the page plays on (null while still), on this page's clock. The page's clock starts elsewhere
   * (another document, another process), so it is told the line by how far its clock is from this one, read with a
   * few pings and taken from the one answered soonest (the time a message takes is the error, a fraction of a
   * millisecond).
   */
  const line = React.useRef<Anchor | null>(null);
  const clock = React.useRef<{ offset: number; rtt: number } | null>(null);
  const tellPlay = React.useCallback(() => {
    const a = line.current;
    if (!a) return;
    post({ type: 'play', t: a.t, at: a.at + (clock.current?.offset ?? 0), rate: a.rate, fps: fpsRef.current });
  }, [post]);

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        source?: unknown; type?: unknown; duration?: unknown; width?: unknown; height?: unknown; origin?: unknown; ping?: unknown; now?: unknown;
      } | null;
      if (event.source !== frameRef.current?.contentWindow || event.origin !== origin || data?.source !== 'openfilm-film') return;
      if (data.type === 'error') { setFailed(true); return; }
      if (data.type === 'clock') {
        const rtt = performance.now() - Number(data.ping);
        if (!(rtt >= 0) || (clock.current && clock.current.rtt <= rtt)) return;
        clock.current = { offset: Number(data.now) - (Number(data.ping) + rtt / 2), rtt };
        /* playing on it: told the line again, on its clock as now read */
        tellPlay();
        return;
      }
      if (data.type !== 'ready') return;
      const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback);
      setSize({ w: num(data.width, laid.w), h: num(data.height, laid.h), duration: num(data.duration, 0) });
      if (overrides) post({ type: 'overrides', list: overrides });
      /* where its clock is: first by where each clock started, then by pings */
      clock.current = Number(data.origin) > 0 ? { offset: performance.timeOrigin - Number(data.origin), rtt: Infinity } : null;
      for (let i = 0; i < CLOCK_PINGS; i++) setTimeout(() => post({ type: 'clock', ping: performance.now() }), 40 * i);
      draw(0);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [draw, origin, post, tellPlay, laid.w, laid.h, overrides]);

  React.useEffect(() => {
    const box = boxRef.current;
    if (!box || !size) return;
    const fit = () => setScale(Math.min(box.clientWidth / size.w, box.clientHeight / size.h));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [size]);

  /* a page without a duration has no end: it plays over the length a drop on the timeline gives it */
  const duration = size ? size.duration || STILL_DROP_MS / 1000 : 0;
  /* a page without a duration has no part to mark: it goes with the length a drop gives it */
  const timedPage = Boolean(size?.duration);
  const marks = useSourceKeys(file.path, timedPage ? time : 0, timedPage ? duration : 0, onPlace, patch);
  const play = React.useCallback(() => {
    if (!size) return;
    const from = time >= duration - 0.05 ? 0 : time;
    line.current = { t: from, at: performance.now(), rate: 1 };
    tellPlay();
    setPlaying(true);
  }, [time, duration, size, tellPlay]);
  /* still at `at` (a pause, the end, a scrub): the page stops playing and draws that moment */
  const still = React.useCallback((at: number) => {
    line.current = null;
    setPlaying(false);
    setTime(at);
    draw(at);
  }, [draw]);
  /* stopped on the frame being shown: the timecode, the picture and a mark all mean that frame */
  const pause = React.useCallback(() => {
    const a = line.current;
    if (a) still(Math.min(duration, snapToFrame(anchorTime(a, performance.now()) * 1000) / 1000));
  }, [duration, still]);
  /* picked to be seen: it plays from the start once the page is ready (once: a pause stays a pause) */
  const started = React.useRef(false);
  React.useEffect(() => {
    if (!size || started.current) return;
    started.current = true;
    play();
  }, [size, play]);
  const toggle = React.useCallback(() => (playing ? pause() : play()), [playing, play, pause]);

  /* the page draws itself while it plays; the timecode and the scrub line follow its line here, to its end */
  React.useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const step = () => {
      const a = line.current;
      if (!a) return;
      const at = Math.min(anchorTime(a, performance.now()), duration);
      if (at >= duration) { still(duration); return; }
      setTime(at);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration, still]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggle(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, toggle]);

  return (
    <div ref={rootRef} className="absolute inset-0 z-20 flex flex-col bg-[var(--bg-panel)]">
      <div ref={boxRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 py-2.5" onClick={toggle}>
        {/* nothing to play it on (no surface for this page) is the same as a page that failed */}
        {failed || !surface ? <p className="text-[13px] text-[var(--text-muted)]">{t('media.cannotPreview')}</p> : (
          /* on a checkerboard: what the page leaves clear is seen to be clear (a page made to go over others) */
          <div data-asset-preview-control="" className="relative shrink-0 overflow-hidden" style={size ? { width: size.w * scale, height: size.h * scale, ...CLEAR } : { width: 1, height: 1, opacity: 0 }}>
            <iframe
              ref={frameRef}
              key={file.path}
              src={surface}
              title={file.name}
              className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
              /* the page's own color scheme, so the browser lays no opaque ground of its own under it */
              style={{ width: size?.w ?? laid.w, height: size?.h ?? laid.h, transform: `scale(${scale})`, colorScheme: 'normal' }}
            />
          </div>
        )}
      </div>
      {onPlace ? <SourcePatchBar file={file} patch={patch} tracks={patchTracks} onChange={onPatchChange} /> : null}
      <SourceBar
        time={time}
        duration={duration}
        playing={playing}
        onToggle={toggle}
        onSeek={still}
        disabled={!size}
        marks={marks}
        onFullscreen={() => toggleFullscreen(rootRef.current)}
      />
    </div>
  );
}
