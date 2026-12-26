/**
 * What a track's head has beside lock, hide and mute: solo (hear this track alone, in Studio only), the edge to
 * drag it taller or shorter by (lib/track-heights), and the programme's level on a sound track.
 */
import * as React from 'react';

import { useT } from '@/i18n';
import { channelLevel, fallTo, holdPeak, meterPosition, METER_FLOOR_DB, type HeldPeak } from '@/lib/audio-levels';
import { clampTrackHeight } from '@/lib/track-heights';
import type { MixSamples } from '@/editor/player';
import { Tooltip } from './Tooltip';

/** Solo: an S, in the accent while the track is soloed; ⌥-click soloes it alone. */
export function SoloButton({ on, onToggle }: { on: boolean; onToggle: (only: boolean) => void }) {
  const t = useT();
  const label = on ? t('editorTools.unsolo') : t('editorTools.solo');
  return (
    <Tooltip label={label}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        aria-pressed={on}
        data-track-solo={on ? '1' : '0'}
        onPointerDown={(e) => {
          /* no focus on press: Space plays (as the other head buttons) */
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          e.currentTarget.blur();
          onToggle(e.altKey);
        }}
        className="flex h-full w-full items-center justify-center rounded-[6px] outline-none transition-colors hover:bg-[var(--bg-hover)]"
      >
        {/* the letter alone, as the head's other switches: muted at rest, the accent when on */}
        <span
          className="text-[12px] font-semibold leading-none"
          style={{ color: on ? 'var(--accent)' : 'var(--text-muted)' }}
        >
          S
        </span>
      </button>
    </Tooltip>
  );
}

/**
 * The bottom edge of a track's head: dragged, the track gets taller or shorter (`onResize` as it goes, `done` at the
 * end); double-clicked, it goes back to its own height (null).
 */
export function TrackResizeHandle({ height, onResize }: {
  height: number;
  onResize: (height: number | null, done: boolean) => void;
}) {
  const t = useT();
  const start = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const y0 = e.clientY;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let last = height;
    const move = (ev: PointerEvent) => {
      const next = clampTrackHeight(height + ev.clientY - y0);
      if (next !== last) { last = next; onResize(next, false); }
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (last !== height) onResize(last, true);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={t('editorTools.resizeTrack')}
      title={t('editorTools.resizeTrack')}
      data-track-resize=""
      onPointerDown={start}
      onDoubleClick={(e) => { e.stopPropagation(); onResize(null, true); }}
      className="absolute inset-x-0 -bottom-[3px] z-10 h-[6px] cursor-row-resize touch-none"
    />
  );
}

/**
 * The programme's level on a sound track's head: a small bar, the peak and the RMS inside it.
 *
 * It is the **programme's** level — the whole film's mix (editor/player `levels()`), not this track's own: there is
 * no per-track level to read, and a bar that claimed to be one would be a lie. The bar says what it is
 * (`data-level-scope="program"`), and its title says it in words.
 *
 * The bar is drawn by writing two custom properties on its own element once a frame: no React state, so the timeline
 * is not rebuilt while the film plays.
 */
export function TrackLevelBar({ levels }: { levels?: () => MixSamples | null }) {
  const t = useT();
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let raf = 0;
    let last = performance.now();
    let shown = METER_FLOOR_DB;
    let held: HeldPeak & { shown: number } = { db: METER_FLOOR_DB, at: last, shown: METER_FLOOR_DB };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const elapsed = Math.min(1000, now - last);
      last = now;
      const samples = levels?.() ?? null;
      const level = samples ? channelLevel(samples[0]) : null;
      const peakDb = level ? level.peakDb : METER_FLOOR_DB;
      shown = fallTo(shown, peakDb, elapsed);
      held = holdPeak(held, shown, now);
      el.style.setProperty('--level-peak', String(meterPosition(held.shown)));
      el.style.setProperty('--level-rms', String(meterPosition(shown)));
      el.dataset.levelDb = peakDb.toFixed(1);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [levels]);
  return (
    <span
      ref={ref}
      data-level-scope="program"
      aria-label={t('editorTools.trackLevel')}
      title={t('editorTools.trackLevelHint')}
      className="pointer-events-none relative self-stretch w-[6px] shrink-0 overflow-hidden rounded-[6px] bg-[var(--bg-field)]"
    >
      <span className="absolute inset-x-0 bottom-0 bg-[var(--warn)]/60" style={{ height: 'calc(var(--level-peak, 0) * 100%)' }} />
      <span className="absolute inset-x-0 bottom-0 bg-[var(--accent)]" style={{ height: 'calc(var(--level-rms, 0) * 100%)' }} />
    </span>
  );
}

/**
 * The mark of a track a source is patched to: its picture or its sound. It is its own mark, apart from the ring of the
 * targeted track — a patch says where a source goes, the target says where the next placement goes.
 */
export function TrackPatchMark({ side }: { side: 'video' | 'audio' }) {
  const t = useT();
  const label = side === 'audio' ? t('editorTools.trackPatchAudio') : t('editorTools.trackPatchVideo');
  return (
    <Tooltip label={label}>
      <span
        data-lane-patch={side}
        aria-label={label}
        title={label}
        className="pointer-events-none flex h-full w-full items-center justify-center text-[10px] font-semibold leading-none text-[var(--accent)] self-stretch"
      >
        {side === 'audio' ? 'A' : 'V'}
      </span>
    </Tooltip>
  );
}
