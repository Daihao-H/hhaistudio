/**
 * One audio preview for local music, local sfx and generated audio. The viewer owns the waveform,
 * playhead and selected part; the transport below it owns play / pause / seek. No second audio
 * element or clipping dialog is involved. A click auditions, the right button boxes a part, the
 * handles trim it. Dragging the selection to the timeline carries its trim.
 */
import React from 'react';
import { GripVertical } from 'lucide-react';
import { useT } from '@/i18n';
import { clearResourceDrag, dragPicture, setResourceDragData, type ResourceDragItem } from '@/lib/resource-drag';
import type { Playable } from '@/lib/library-player';
import { useAssetPlaybackKey, type Player } from '../AudioList';
import { DenseWaveform } from '../../MediaPreview';
import { loadWavePeaks, warmedWavePeaks } from '@/lib/workspace-resources';
import { normalizeWavePeaks } from '@/lib/waveform-columns';
import { partFromBox } from './AudioClipDialog';

export interface AudioPreviewItem extends Playable {
  name: string;
  playUrl: string;
  peaksUrl: string;
  sourceLabel: string;
  dragBase: ResourceDragItem;
}

const MIN_PART_MS = 100;
const CLICK_SLOP_PX = 2;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function AudioPreview({ player, renderTransport }: {
  renderTransport: (toggle: () => void, inMs: number, outMs: number) => React.ReactNode;
  player: Player<AudioPreviewItem>;
}) {
  const t = useT();
  const item = player.item;
  const track = React.useRef<HTMLDivElement>(null);
  const grabbing = React.useRef<'in' | 'out' | null>(null);
  const band = React.useRef<{ pointerId: number; fromPx: number; fromMs: number; moved: boolean; kind: 'box' | 'scrub' } | null>(null);
  const [inMs, setInMs] = React.useState(0);
  const [outMs, setOutMs] = React.useState(0);
  const [boxing, setBoxing] = React.useState(false);
  /* the same dense peaks the media pane draws (one column per pixel); the rows keep their own thin AudioPeakWave */
  const [rawPeaks, setRawPeaks] = React.useState<number[] | null>(() => item ? warmedWavePeaks(item.peaksUrl) ?? null : null);
  const peaks = React.useMemo(() => (rawPeaks?.length ? normalizeWavePeaks(rawPeaks) : null), [rawPeaks]);

  React.useEffect(() => {
    if (!item?.peaksUrl) { setRawPeaks(null); return undefined; }
    let alive = true;
    setRawPeaks(warmedWavePeaks(item.peaksUrl) ?? null);
    void loadWavePeaks(item.peaksUrl).then((got) => { if (alive && got?.length) setRawPeaks(got); });
    return () => { alive = false; };
  }, [item?.peaksUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const lengthMs = Math.round(((player.duration || (item?.durationMs ?? 0) / 1000) || 0) * 1000);
  const timeMs = player.time * 1000;

  React.useEffect(() => {
    setInMs(0);
    setOutMs(item?.durationMs ?? 0);
    grabbing.current = null;
    band.current = null;
    setBoxing(false);
  }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (lengthMs > 0) setOutMs((current) => current > 0 ? Math.min(current, lengthMs) : lengthMs);
    setInMs((current) => clamp(current, 0, Math.max(0, lengthMs - MIN_PART_MS)));
  }, [lengthMs]);

  /* A single click auditions from that moment; the right button boxes what a drag carries. */
  const playSelection = () => {
    if (!item) return;
    if (outMs > inMs && (timeMs >= outMs || timeMs < inMs)) player.seek(inMs / 1000);
    player.toggle(item, item.playUrl);
  };
  useAssetPlaybackKey(Boolean(item), playSelection);
  if (!item) return null;

  const msAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return 0;
    return clamp(((clientX - box.left) / box.width) * lengthMs, 0, lengthMs);
  };
  const seekTo = (ms: number) => player.seek(ms / 1000);
  const auditionAt = (ms: number) => {
    player.seek(ms / 1000);
    if (!player.playing && !player.loading) player.toggle(item, item.playUrl);
  };
  const whole = () => { setInMs(0); setOutMs(lengthMs); };
  const part = Math.max(0, outMs - inMs);
  const left = lengthMs ? (inMs / lengthMs) * 100 : 0;
  const width = lengthMs ? (part / lengthMs) * 100 : 100;
  const played = lengthMs ? clamp(timeMs / lengthMs, 0, 1) : 0;
  const dragItem: ResourceDragItem = {
    ...item.dragBase,
    durationMs: Math.max(1, Math.round(part)),
    inMs: Math.round(inMs),
    outMs: Math.round(outMs),
  };

  const artwork = (
    <div className="flex h-full min-h-0 w-full flex-col justify-center gap-3 overflow-y-auto p-4" data-asset-preview-control="" data-source-waveform={item.id}>
      <div className="min-w-0 text-center">
        <div className="truncate text-[15px] font-semibold leading-tight text-[var(--text)]" title={item.name}>{item.name}</div>
        <div className="mt-1 text-[11px] text-[var(--text-muted)]">{item.sourceLabel}</div>
      </div>

      <div
        ref={track}
        data-audio-clip-track=""
        data-audio-clip-boxing={boxing ? '' : undefined}
        className={`relative h-[128px] w-full shrink-0 select-none overflow-hidden rounded-[8px] bg-[#1a2744] ${boxing ? 'cursor-ew-resize' : 'cursor-pointer'}`}
        onPointerDown={(event) => {
          if (grabbing.current || lengthMs <= 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          /* the right button starts a box (no seek); the left one seeks and scrubs */
          if (event.button === 2) {
            band.current = { pointerId: event.pointerId, fromPx: event.clientX, fromMs: msAt(event.clientX), moved: false, kind: 'box' };
          } else if (event.button === 0) {
            const ms = msAt(event.clientX);
            seekTo(ms);
            band.current = { pointerId: event.pointerId, fromPx: event.clientX, fromMs: ms, moved: false, kind: 'scrub' };
          } else {
            band.current = null;
          }
        }}
        onPointerMove={(event) => {
          const held = grabbing.current;
          if (held) {
            const ms = msAt(event.clientX);
            if (held === 'in') setInMs(clamp(ms, 0, Math.max(0, outMs - MIN_PART_MS)));
            else setOutMs(clamp(ms, inMs + MIN_PART_MS, lengthMs));
            seekTo(ms);
            return;
          }
          const pressed = band.current;
          if (!pressed || pressed.pointerId !== event.pointerId) return;
          if (!pressed.moved) {
            if (Math.abs(event.clientX - pressed.fromPx) < CLICK_SLOP_PX) return;
            pressed.moved = true;
            if (pressed.kind === 'box') {
              setBoxing(true);
              if (player.playing) player.pause();
            }
          }
          if (pressed.kind === 'box') {
            const picked = partFromBox(pressed.fromMs, msAt(event.clientX), lengthMs);
            setInMs(picked.inMs);
            setOutMs(picked.outMs);
          } else {
            /* the left drag scrubs: the playhead follows the pointer and the sound keeps its own state */
            seekTo(msAt(event.clientX));
          }
        }}
        onPointerUp={(event) => {
          grabbing.current = null;
          const pressed = band.current;
          if (!pressed || pressed.pointerId !== event.pointerId) return;
          band.current = null;
          setBoxing(false);
          /* only an un-moved left press auditions; a scrub release keeps whatever was playing */
          if (pressed.kind === 'scrub' && !pressed.moved) auditionAt(msAt(event.clientX));
        }}
        onPointerCancel={() => { grabbing.current = null; band.current = null; setBoxing(false); }}
        onLostPointerCapture={() => { grabbing.current = null; band.current = null; setBoxing(false); }}
        onContextMenu={(event) => {
          /* the right button belongs to the box selection: no system menu over the waveform */
          event.preventDefault();
        }}
      >
        <DenseWaveform peaks={peaks} />
        <span
          aria-hidden
          data-audio-clip-part=""
          className="pointer-events-none absolute inset-y-0 ring-1 ring-[var(--accent)]"
          style={{
            left: `${left}%`, width: `${width}%`,
            background: `color-mix(in srgb, var(--accent) ${boxing ? 28 : 16}%, transparent)`,
          }}
        />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-[var(--accent)]" style={{ left: `${left}%` }} />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-[var(--accent)]" style={{ left: `${left + width}%` }} />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 w-[2px] bg-[var(--text)]/70" style={{ left: `${played * 100}%` }} />
        <button
          type="button"
          aria-label={t('audioClip.in')}
          data-audio-clip-handle="in"
          onPointerDown={(event) => { event.stopPropagation(); grabbing.current = 'in'; event.currentTarget.setPointerCapture(event.pointerId); }}
          className="absolute inset-y-0 w-3 cursor-ew-resize"
          style={{ left: `${left}%` }}
        >
          <span className="absolute inset-y-2 left-0 w-1 rounded-full bg-[var(--accent)]" />
        </button>
        <button
          type="button"
          aria-label={t('audioClip.out')}
          data-audio-clip-handle="out"
          onPointerDown={(event) => { event.stopPropagation(); grabbing.current = 'out'; event.currentTarget.setPointerCapture(event.pointerId); }}
          className="absolute inset-y-0 w-3 cursor-ew-resize"
          style={{ left: `calc(${left + width}% - 0.75rem)` }}
        >
          <span className="absolute inset-y-2 right-0 w-1 rounded-full bg-[var(--accent)]" />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-[var(--text-muted)]">
        <span data-audio-clip-range="" className="min-w-0 flex-1 truncate">
          {lengthMs > 0
            ? t('audioClip.range')
              .replace('{a}', (inMs / 1000).toFixed(1))
              .replace('{b}', (outMs / 1000).toFixed(1))
              .replace('{n}', (part / 1000).toFixed(1))
            : t('audioClip.loading')}
        </span>
        <button type="button" onClick={whole} className="rounded-[6px] px-1.5 py-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          {t('audioClip.whole')}
        </button>
        <div
          draggable={lengthMs > 0}
          role="button"
          tabIndex={0}
          aria-disabled={lengthMs <= 0}
          data-audio-clip-drag=""
          title={t('audioClip.dragToTimeline')}
          onDragStart={(event) => {
            setResourceDragData(event.dataTransfer, dragItem);
            dragPicture(event);
            event.dataTransfer.effectAllowed = 'copyMove';
          }}
          onDragEnd={() => clearResourceDrag()}
          className="inline-flex h-8 shrink-0 cursor-grab items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--on-accent)] active:cursor-grabbing"
        >
          <GripVertical size={13} />{t('audioClip.dragToTimeline')}
        </div>
      </div>
      <div className="shrink-0 text-center text-[11px] leading-snug text-[var(--text-faint)]">{t('audioClip.previewHint')}</div>
    </div>
  );

  return (
    <>
      <div className="min-h-0 flex-1">{artwork}</div>
      {renderTransport(playSelection, inMs, outMs)}
    </>
  );
}
