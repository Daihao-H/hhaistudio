/**
 * Two pictures, one over the other, with a divider between them (C21b): what was there before, and what is there
 * now. The divider is dragged with the pointer and moved with the arrow keys, so the two can be looked at closely
 * without a mouse.
 *
 * The picture before is the upper one and is cut to the side of the divider; the picture after is under it and is
 * whole. Both are drawn the same size and the same way (`object-contain`), so they line up.
 */
import React from 'react';
import { useT } from '@/i18n';

export interface CompareSliderProps {
  /** the picture before */
  before: string;
  /** the picture after */
  after: string;
  /** what the two are called, beside them */
  beforeLabel?: string;
  afterLabel?: string;
}

/** The cut of the upper picture: the part of it that is left to be seen. */
function clipAt(percent: number): string {
  return `inset(0 ${100 - percent}% 0 0)`;
}

/** The divider is moved by this much with one press of a key (and by ten with shift). */
const KEY_STEP = 2;

export function CompareSlider({ before, after, beforeLabel, afterLabel }: CompareSliderProps) {
  const t = useT();
  const [percent, setPercent] = React.useState(50);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const dragging = React.useRef(false);

  const moveTo = (clientX: number) => {
    const box = boxRef.current;
    if (!box) return;
    const width = box.getBoundingClientRect().width;
    if (!(width > 0)) return;
    const next = ((clientX - box.getBoundingClientRect().left) / width) * 100;
    setPercent(Math.min(100, Math.max(0, next)));
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    moveTo(event.clientX);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    moveTo(event.clientX);
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP * 5 : KEY_STEP;
    if (event.key === 'ArrowLeft') { setPercent((was) => Math.max(0, was - step)); event.preventDefault(); }
    else if (event.key === 'ArrowRight') { setPercent((was) => Math.min(100, was + step)); event.preventDefault(); }
    else if (event.key === 'Home') { setPercent(0); event.preventDefault(); }
    else if (event.key === 'End') { setPercent(100); event.preventDefault(); }
  };

  return (
    <div
      ref={boxRef}
      role="slider"
      tabIndex={0}
      aria-label={t('ai.compare.label')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      className="relative h-full w-full touch-none select-none overflow-hidden rounded-[8px] bg-[var(--bg-panel)]"
      data-ai-compare-slider={Math.round(percent)}
    >
      <img src={after} alt={afterLabel ?? t('ai.compare.after')} draggable={false} className="absolute inset-0 h-full w-full object-contain" />
      <img
        src={before}
        alt={beforeLabel ?? t('ai.compare.before')}
        draggable={false}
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
