/**
 * A list drawn a window at a time: only the rows in sight, and a few either side, are in the page, so a list of tens of
 * thousands scrolls as smoothly as one of ten. Rows are of one height (`rowHeight`), which is what lets the window's
 * place be arithmetic rather than measurement — no row is ever measured.
 *
 * The list keeps its own scroller of a fixed `height` (the panel measures the room it has); the rows are placed inside
 * a box as tall as all of them, so the scrollbar is honest. As the last rows come into reach `onNearEnd` is called: that
 * is where the next page is asked for.
 */
import React from 'react';

export interface VirtualListProps<T> {
  /** everything the list holds so far, in order */
  items: readonly T[];
  /** a row's height in px, the same for every row */
  rowHeight: number;
  /** how tall the list's box is, in px */
  height: number;
  render: (item: T, index: number) => React.ReactNode;
  /** rows drawn clear of the window, either side, so a fast scroll does not show blank */
  overscan?: number;
  /** rows from the end at which the next page is asked for */
  reach?: number;
  onNearEnd?: () => void;
  className?: string;
}

export function VirtualList<T>({
  items, rowHeight, height, render, overscan = 6, reach = 8, onNearEnd, className = '',
}: VirtualListProps<T>) {
  const box = React.useRef<HTMLDivElement>(null);
  const [top, setTop] = React.useState(0);
  const count = items.length;
  const step = Math.max(1, rowHeight);
  /* read through a ref: the ask is the caller's, and its identity changing must not re-run the check */
  const ask = React.useRef(onNearEnd);
  ask.current = onNearEnd;

  React.useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let frame = 0;
    const read = () => {
      frame = 0;
      setTop(el.scrollTop);
    };
    /* a scroll comes many times a frame: read once, at the frame's end */
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      el.removeEventListener('scroll', onScroll);
    };
  }, []);

  /* near the end: the next page. A page that arrives before the end is reached leaves this quiet; the caller decides
     whether it is already asking (its own flag), so a scroll that stays near the end asks once per page. */
  React.useEffect(() => {
    if (!count || height <= 0) return;
    if (top + height >= (count - reach) * step) ask.current?.();
  }, [top, height, count, step, reach]);

  const first = Math.max(0, Math.floor(top / step) - overscan);
  const last = Math.min(count, Math.ceil((top + height) / step) + overscan);
  const rows: React.ReactNode[] = [];
  for (let index = first; index < last; index += 1) {
    rows.push(
      <div key={index} style={{ position: 'absolute', top: index * step, left: 0, right: 0, height: rowHeight }}>
        {render(items[index], index)}
      </div>,
    );
  }

  return (
    <div ref={box} data-sfx-scroller="" className={`overflow-y-auto ${className}`} style={{ height }}>
      <div style={{ position: 'relative', height: count * step }}>{rows}</div>
    </div>
  );
}
