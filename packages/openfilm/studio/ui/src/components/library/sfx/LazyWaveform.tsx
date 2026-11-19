/**
 * A sound's waveform, read only once it comes into sight: as a row nears the window (IntersectionObserver, a little
 * ahead of it) its peaks are asked for — at the front of the queue, so a fast scroll serves what is now in sight first —
 * and until they come the row shows a hairline. Peaks live in ./lib/peaksLoader, shared by every row, so one scrolled
 * away and back is drawn at once and no row is ever read twice.
 *
 * Drawn as mirrored vertical bars in the drawer's faint ink: no new colors, no images, one small SVG a row.
 */
import React from 'react';
import { peekAnalysis, prioritize, requestAnalyses, subscribePeaks } from './lib/peaksLoader';

/** bars across the row: enough to read a shape, few enough to draw a window of them every frame */
const BARS = 96;
/** how far below the window a row's peaks are asked for, in px */
const AHEAD = '200px 0px';

export function LazyWaveform({ id, className = '', played = 0 }: { id: string; className?: string; played?: number }) {
  const box = React.useRef<HTMLSpanElement>(null);
  const [peaks, setPeaks] = React.useState<number[] | null>(null);

  /* the row's own sound: what the loader already holds, else null until it comes */
  React.useEffect(() => { setPeaks(peaksIn(peekAnalysis(id))); }, [id]);

  React.useEffect(() => {
    const el = box.current;
    if (!el || peaks) return undefined;
    let gone = false;
    const stop = subscribePeaks(() => {
      const found = peaksIn(peekAnalysis(id));
      if (!gone && found) setPeaks(found);
    });
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      /* asked for, then taken to the front of the queue: what is in sight is served before what was scrolled past */
      void requestAnalyses([id]);
      prioritize([id]);
    }, { rootMargin: AHEAD });
    observer.observe(el);
    return () => {
      gone = true;
      stop();
      observer.disconnect();
    };
  }, [id, peaks]);

  const bars = React.useMemo(() => binsOf(peaks), [peaks]);
  const lit = Math.max(0, Math.min(1, played)) * BARS;
  return (
    <span ref={box} aria-hidden className={`relative block w-full ${className}`}>
      {bars ? (
        <svg viewBox={`0 0 ${BARS} 100`} preserveAspectRatio="none" className="block h-full w-full">
          {bars.map((level, i) => {
            const tall = Math.max(2, level * 100);
            return <rect key={i} x={i + 0.15} y={(100 - tall) / 2} width={0.7} height={tall} rx={0.35}
              fill={i < lit ? 'var(--accent)' : 'var(--text-faint)'} />;
          })}
        </svg>
      ) : (
        <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[var(--text-faint)] opacity-40" />
      )}
    </span>
  );
}

/** What the loader holds of a sound, as peaks: a sound it has not read yet, or one with none, is null. */
function peaksIn(found: ReturnType<typeof peekAnalysis>): number[] | null {
  return found && found.peaks.length ? found.peaks : null;
}

/** The peaks as `BARS` levels from 0 to 1: each bar is the loudest of the peaks it covers, against the loudest of all. */
function binsOf(peaks: number[] | null): number[] | null {
  if (!peaks || !peaks.length) return null;
  let loudest = 0;
  for (const peak of peaks) loudest = Math.max(loudest, Math.abs(peak));
  if (!loudest) return null;
  const span = peaks.length / BARS;
  const bins: number[] = [];
  for (let bar = 0; bar < BARS; bar += 1) {
    const from = Math.floor(bar * span);
    const to = Math.max(from + 1, Math.floor((bar + 1) * span));
    let level = 0;
    for (let i = from; i < to && i < peaks.length; i += 1) level = Math.max(level, Math.abs(peaks[i]));
    bins.push(Math.min(1, level / loudest));
  }
  return bins;
}
