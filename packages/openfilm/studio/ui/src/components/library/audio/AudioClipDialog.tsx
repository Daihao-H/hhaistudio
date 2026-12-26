/**
 * A sound's preview: its waveform, play / pause, and the part of it to put in the film. A box dragged across the
 * waveform picks that part (either direction), the two handles fine-tune its ends, and "清除" / "整段" put the whole
 * back (the whole is what it starts as); the part's length is said as it changes. "拖到时间轴" carries that part alone:
 * the drag says a trim (`inMs` / `outMs`) and the part's length, so the landing preview, the written clip's `time` and
 * the block's length all agree (lib/resource-drag, lib/asset-timeline).
 *
 * Used by every list that shows a sound: the AI panel's own (AiGeneratePanel), the workbench's results
 * (AudioResultList), the person's sound library (SfxRow) and the library's music (MusicCard).
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { GripVertical, Pause, Play, X } from 'lucide-react';
import { useT } from '@/i18n';
import { clearResourceDrag, dragPicture, setResourceDragData, type ResourceDragItem } from '@/lib/resource-drag';
import { AudioPeakWave } from './AudioPeakWave';

/** What the preview shows and what a drag carries from it. */
export interface AudioClipSource {
  name: string;
  /** an <audio src> */
  playUrl: string;
  /** peaks as `{ peaks: number[] }` (Saved, the person's own sounds) */
  peaksUrl?: string;
  /** a waveform picture used as a mask (the library's built-in music) */
  waveImageUrl?: string;
  /** the probed length, before the audio says its own */
  durationMs?: number;
  /** what a drag hands the timeline: path, kind, `bring`, `saved`, size… the trim is added here */
  dragBase: ResourceDragItem;
}

/** The shortest part that can be picked, in ms. */
const MIN_PART_MS = 100;
/** How far a press must travel, in px, before it is a box across the waveform rather than a click. */
const CLICK_SLOP_PX = 2;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const fmt = (ms: number) => {
  const sec = Math.max(0, ms) / 1000;
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}.${Math.floor((sec % 1) * 10)}`;
};

/**
 * A box dragged across the waveform, as the part it marks: either direction (the ends are taken as min/max), inside
 * the sound, and never shorter than `MIN_PART_MS`. Whole milliseconds, so the part is exact to a thousandth of a second.
 */
export function partFromBox(anchorMs: number, toMs: number, lengthMs: number): { inMs: number; outMs: number } {
  if (lengthMs <= 0) return { inMs: 0, outMs: 0 };
  const least = Math.min(MIN_PART_MS, lengthMs);
  const start = clamp(Math.min(anchorMs, toMs), 0, Math.max(0, lengthMs - least));
  const end = clamp(Math.max(anchorMs, toMs), 0, lengthMs);
  return {
    inMs: Math.round(start),
    outMs: Math.round(Math.min(lengthMs, Math.max(end, start + least))),
  };
}

export function AudioClipDialog({ source, onClose }: { source: AudioClipSource | null; onClose: () => void }) {
  const t = useT();
  const audio = React.useRef<HTMLAudioElement | null>(null);
  const track = React.useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [timeMs, setTimeMs] = React.useState(0);
  const [lengthMs, setLengthMs] = React.useState(0);
  const [inMs, setInMs] = React.useState(0);
  const [outMs, setOutMs] = React.useState(0);
  /* which handle a pointer holds: 'in', 'out', or null while it only seeks or boxes */
  const grabbing = React.useRef<'in' | 'out' | null>(null);
  /* a press on the bare track that may become a box: where it began and whether it has moved past a hair */
  const band = React.useRef<{ pointerId: number; fromPx: number; fromMs: number; moved: boolean } | null>(null);
  /* true while a box is being dragged: the part lights up stronger, so the drag is seen */
  const [boxing, setBoxing] = React.useState(false);

  const length = lengthMs || source?.durationMs || 0;

  /* a new sound starts over: the whole of it picked, nothing played, no drag left over from the last */
  React.useEffect(() => {
    if (!source) return;
    const known = source.durationMs && source.durationMs > 0 ? source.durationMs : 0;
    setPlaying(false);
    setTimeMs(0);
    setLengthMs(known);
    setInMs(0);
    setOutMs(known);
    grabbing.current = null;
    band.current = null;
    setBoxing(false);
  }, [source?.playUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!source) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [source, onClose]);

  React.useEffect(() => () => { audio.current?.pause(); }, []);

  if (!source) return null;

  const msAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return 0;
    return clamp(((clientX - box.left) / box.width) * length, 0, length);
  };
  const seekTo = (ms: number) => {
    const el = audio.current;
    setTimeMs(ms);
    if (el) el.currentTime = ms / 1000;
  };
  const setPart = (which: 'in' | 'out', ms: number) => {
    if (which === 'in') setInMs(clamp(ms, 0, Math.max(0, (outMs || length) - MIN_PART_MS)));
    else setOutMs(clamp(ms, (inMs || 0) + MIN_PART_MS, length));
  };
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (playing) { el.pause(); setPlaying(false); return; }
    /* always from the picked part: hearing it is hearing what will be put in */
    if (timeMs >= outMs || timeMs < inMs) seekTo(inMs);
    void el.play().then(() => setPlaying(true), () => setPlaying(false));
  };
  const whole = () => { setInMs(0); setOutMs(length); };

  const part = Math.max(0, outMs - inMs);
  const base = source.dragBase;
  const dragItem: ResourceDragItem = {
    ...base, durationMs: Math.max(1, Math.round(part)), inMs: Math.round(inMs), outMs: Math.round(outMs),
  };
  const left = length ? (inMs / length) * 100 : 0;
  const width = length ? (part / length) * 100 : 100;
  const played = length ? Math.min(1, timeMs / length) : 0;

  return createPortal(
    /* the shade lets pointers through on purpose: the whole point is to drag the part out onto the timeline behind it,
       and a drop is hit-tested — an overlay that took the pointer would swallow every drop. Esc and × close it. */
    <div role="presentation" data-audio-clip-dialog=""
      className="pointer-events-none fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/45 p-6">
      <div role="dialog" aria-modal="true" aria-label={source.name} data-audio-clip-length={Math.round(length)}
        className="pointer-events-auto w-full max-w-[520px] rounded-[16px] bg-[var(--bg-raised)] p-4 shadow-2xl ring-1 ring-[var(--border)]">
        <audio ref={audio} src={source.playUrl} preload="metadata"
          onLoadedMetadata={(e) => {
            const sec = e.currentTarget.duration;
            if (!Number.isFinite(sec) || sec <= 0) return;
            const ms = Math.round(sec * 1000);
            setLengthMs(ms);
            setOutMs((cur) => (cur > 0 ? Math.min(cur, ms) : ms));
          }}
          onDurationChange={(e) => {
            /* the same knowing, when it comes by this door instead (a stream that reports late) */
            const sec = e.currentTarget.duration;
            if (!Number.isFinite(sec) || sec <= 0) return;
            setLengthMs((cur) => (cur > 0 ? cur : Math.round(sec * 1000)));
          }}
          onTimeUpdate={(e) => {
            const ms = e.currentTarget.currentTime * 1000;
            setTimeMs(ms);
            if (outMs > 0 && ms >= outMs) { e.currentTarget.pause(); setPlaying(false); }
          }}
          onEnded={() => setPlaying(false)} className="hidden" />

        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--text)]">{source.name}</span>
          <button type="button" onClick={onClose} aria-label={t('audioClip.close')}
            className="grid h-6 w-6 place-items-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={13} />
          </button>
        </div>

        <div ref={track} data-audio-clip-track="" data-audio-clip-boxing={boxing ? '' : undefined}
          className={`relative mt-3 h-[72px] w-full select-none overflow-hidden rounded-[8px] bg-[var(--bg-field)] ${boxing ? 'cursor-ew-resize' : 'cursor-crosshair'}`}
          onPointerDown={(e) => {
            if (e.button !== 0 || grabbing.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const ms = msAt(e.clientX);
            seekTo(ms);
            /* the press only boxes once it moves: a click just seeks and leaves the part as it was */
            band.current = length > 0 ? { pointerId: e.pointerId, fromPx: e.clientX, fromMs: ms, moved: false } : null;
          }}
          onPointerMove={(e) => {
            const held = grabbing.current;
            if (held) {
              const ms = msAt(e.clientX);
              setPart(held, ms);
              if (held === 'in') seekTo(ms);
              return;
            }
            const pressed = band.current;
            if (!pressed || pressed.pointerId !== e.pointerId) return;
            if (!pressed.moved) {
              if (Math.abs(e.clientX - pressed.fromPx) < CLICK_SLOP_PX) return;
              pressed.moved = true;
              setBoxing(true);
              /* picking a part is not listening to one: nothing plays while the box is dragged */
              audio.current?.pause();
              setPlaying(false);
            }
            /* the box marks its part as it grows, whichever way it is dragged */
            const picked = partFromBox(pressed.fromMs, msAt(e.clientX), length);
            setInMs(picked.inMs);
            setOutMs(picked.outMs);
          }}
          onPointerUp={(e) => {
            grabbing.current = null;
            const pressed = band.current;
            if (!pressed || pressed.pointerId !== e.pointerId) return;
            band.current = null;
            setBoxing(false);
            /* a click (no box): seek where it was let go, as it always has */
            if (!pressed.moved) seekTo(msAt(e.clientX));
          }}
          onPointerCancel={() => { grabbing.current = null; band.current = null; setBoxing(false); }}
          onLostPointerCapture={() => { band.current = null; setBoxing(false); }}>
          {source.peaksUrl ? <AudioPeakWave url={source.peaksUrl} played={played} className="pointer-events-none absolute inset-2" />
            : source.waveImageUrl ? (
              <span aria-hidden className="pointer-events-none absolute inset-2"
                style={{
                  WebkitMaskImage: `url(${source.waveImageUrl})`, maskImage: `url(${source.waveImageUrl})`,
                  WebkitMaskSize: '100% 100%', maskSize: '100% 100%',
                  background: `linear-gradient(to right, var(--accent) ${played * 100}%, var(--text-faint) ${played * 100}%)`,
                }} />
            ) : <span aria-hidden className="pointer-events-none absolute inset-x-2 top-1/2 h-px -translate-y-1/2 bg-[var(--text-faint)] opacity-40" />}
          {/* the part picked: lit, its ends held; brighter while a box is being dragged */}
          <span aria-hidden data-audio-clip-part=""
            className="pointer-events-none absolute inset-y-0 ring-1 ring-[var(--accent)]"
            style={{
              left: `${left}%`, width: `${width}%`,
              background: `color-mix(in srgb, var(--accent) ${boxing ? 28 : 16}%, transparent)`,
            }} />
          <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-[var(--accent)]" style={{ left: `${left}%` }} />
          <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-[var(--accent)]" style={{ left: `${left + width}%` }} />
          {/* the playhead */}
          <span aria-hidden className="pointer-events-none absolute inset-y-0 w-[2px] bg-[var(--text)]/70" style={{ left: `${played * 100}%` }} />
          {/* the handles sit inside the track (the box clips what leaves it): their grab area stays reachable */}
          <button type="button" aria-label={t('audioClip.in')} data-audio-clip-handle="in"
            onPointerDown={(e) => { e.stopPropagation(); grabbing.current = 'in'; e.currentTarget.setPointerCapture(e.pointerId); }}
            className="absolute inset-y-0 w-3 cursor-ew-resize" style={{ left: `${left}%` }}>
            <span className="absolute inset-y-2 left-0 w-1 rounded-full bg-[var(--accent)]" />
          </button>
          <button type="button" aria-label={t('audioClip.out')} data-audio-clip-handle="out"
            onPointerDown={(e) => { e.stopPropagation(); grabbing.current = 'out'; e.currentTarget.setPointerCapture(e.pointerId); }}
            className="absolute inset-y-0 w-3 cursor-ew-resize" style={{ left: `calc(${left + width}% - 0.75rem)` }}>
            <span className="absolute inset-y-2 right-0 w-1 rounded-full bg-[var(--accent)]" />
          </button>
        </div>

        <div className="mt-2 flex items-center gap-2 text-[11px] tabular-nums text-[var(--text-muted)]">
          <button type="button" onClick={toggle} aria-label={playing ? t('audioClip.pause') : t('audioClip.play')}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-pressed)] text-[var(--text)] hover:bg-[var(--bg-hover)]">
            {playing ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
          </button>
          <span>{fmt(timeMs)} / {fmt(length)}</span>
          <span data-audio-clip-range="" className="ml-auto text-[var(--text)]">
            {length > 0
              ? t('audioClip.range').replace('{a}', fmt(inMs)).replace('{b}', fmt(outMs)).replace('{n}', (part / 1000).toFixed(1))
              : t('audioClip.loading')}
          </span>
          <button type="button" onClick={whole} data-audio-clip-clear=""
            className="rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            {t('audioClip.clear')}
          </button>
          <button type="button" onClick={whole}
            className="rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            {t('audioClip.whole')}
          </button>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <span className="min-w-0 flex-1 text-[11px] leading-snug text-[var(--text-faint)]">{t('audioClip.hint')}</span>
          <div
            /* nothing can be picked before the sound says how long it is: the drag waits for that */
            draggable={length > 0}
            role="button"
            tabIndex={0}
            aria-disabled={length <= 0}
            data-audio-clip-drag=""
            title={t('audioClip.dragToTimeline')}
            onDragStart={(e) => {
              setResourceDragData(e.dataTransfer, dragItem);
              dragPicture(e);
              e.dataTransfer.effectAllowed = 'copyMove';
            }}
            onDragEnd={() => clearResourceDrag()}
            className="inline-flex h-8 shrink-0 cursor-grab items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--on-accent)] active:cursor-grabbing">
            <GripVertical size={13} />{t('audioClip.dragToTimeline')}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
