/**
 * Two clips, one over the other, with a divider between them (C21b): what was there before, and what is there
 * now. Both play together — the one behind is kept where the one in front is, so the two can be looked at at the
 * same moment — and the divider is drawn and moved as the pictures' is.
 *
 * The clip in front is the one with the keys under it; the one behind is silent and is not touched, so the sound
 * of the two is the sound of the one in front.
 *
 * How exactly the two stay on the same frame was not measured against a real engine here: the one behind is put
 * where the one in front is whenever they are more than a fortieth of a second apart.
 */
import React from 'react';
import { useT } from '@/i18n';

export interface CompareVideoProps {
  /** the clip before */
  before: string;
  /** the clip after */
  after: string;
  /** what the two are called, beside them */
  beforeLabel?: string;
  afterLabel?: string;
}

/** The cut of the upper clip: the part of it that is left to be seen. */
function clipAt(percent: number): string {
  return `inset(0 ${100 - percent}% 0 0)`;
}

/** The divider is moved by this much with one press of a key (and by ten with shift). */
const KEY_STEP = 2;

/** The two are put on the same frame when they are further apart than this (a fortieth of a second). */
const SAME_FRAME = 0.04;

/** One frame, for the keys that step a frame forward or back. */
const FRAME = 1 / 25;

export function CompareVideo({ before, after, beforeLabel, afterLabel }: CompareVideoProps) {
  const t = useT();
  const [percent, setPercent] = React.useState(50);
  const frontRef = React.useRef<HTMLVideoElement>(null);
  const backRef = React.useRef<HTMLVideoElement>(null);

  /** The clip behind is put where the one in front is. */
  const sync = React.useCallback(() => {
    const front = frontRef.current;
    const back = backRef.current;
    if (!front || !back) return;
    if (Math.abs(back.currentTime - front.currentTime) > SAME_FRAME) back.currentTime = front.currentTime;
    back.playbackRate = front.playbackRate;
  }, []);

  const onPlay = () => {
    const back = backRef.current;
    if (!back) return;
    sync();
    void back.play().catch(() => { /* the browser will not let it play without a word; the one in front plays */ });
  };
  const onPause = () => {
    backRef.current?.pause();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP * 5 : KEY_STEP;
    if (event.key === 'ArrowLeft') { setPercent((was) => Math.max(0, was - step)); event.preventDefault(); }
    else if (event.key === 'ArrowRight') { setPercent((was) => Math.min(100, was + step)); event.preventDefault(); }
    else if (event.key === 'Home') { setPercent(0); event.preventDefault(); }
    else if (event.key === 'End') { setPercent(100); event.preventDefault(); }
    /* a frame forward or back: the one in front is moved, and the one behind follows */
    else if (event.key === '[' || event.key === ']') {
      const front = frontRef.current;
      if (!front) return;
      const to = Math.max(0, front.currentTime + (event.key === ']' ? FRAME : -FRAME));
      front.currentTime = to;
      sync();
      event.preventDefault();
    }
  };

  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={t('ai.compare.label')}
      onKeyDown={onKeyDown}
      className="relative h-full w-full touch-none select-none overflow-hidden rounded-[8px] bg-black"
      data-ai-compare-video={Math.round(percent)}
    >
      {/* the clip in front: the whole of it, with the keys under it */}
      <video
        ref={frontRef}
        src={after}
        controls
        playsInline
        preload="metadata"
        onPlay={onPlay}
        onPause={onPause}
        onTimeUpdate={sync}
        onSeeked={sync}
        onRateChange={sync}
        className="absolute inset-0 h-full w-full object-contain"
      />
      {/* the clip behind: silent, cut to the side of the divider, and not touched by the pointer */}
      <video
        ref={backRef}
        src={before}
        muted
        playsInline
        preload="metadata"
        pointer-events-none
        className="absolute inset-0 h-full w-full object-contain"
        style={{ clipPath: clipAt(percent) }}
      />
      {/* the divider: a line and a handle on it */}
      <div className="pointer-events-none absolute inset-y-0 w-px bg-[var(--text)] opacity-70" style={{ left: `${percent}%` }} />
      <div
        className="pointer-events-none absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--border)] bg-[var(--bg-raised)]"
        style={{ left: `${percent}%` }}
      />
      <span className="pointer-events-none absolute bottom-1 left-1 rounded-[6px] bg-[var(--bg-raised)] px-1 text-[11px] text-[var(--text-muted)]">
        {beforeLabel ?? t('ai.compare.before')}
      </span>
      <span className="pointer-events-none absolute bottom-1 right-1 rounded-[6px] bg-[var(--bg-raised)] px-1 text-[11px] text-[var(--text-muted)]">
        {afterLabel ?? t('ai.compare.after')}
      </span>
    </div>
  );
}
