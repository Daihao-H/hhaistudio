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
import type { LibraryScope } from './lib/api';

/** bars across the row: enough to read a shape, few enough to draw a window of them every frame */
const BARS = 96;
/** how far below the window a row's peaks are asked for, in px */
const AHEAD_PX = 200;
const AHEAD = `${AHEAD_PX}px 0px`;

export function LazyWaveform({ id, scope = 'sfx', className = '', played = 0 }: { id: string; scope?: LibraryScope; className?: string; played?: number }) {
  const box = React.useRef<HTMLSpanElement>(null);
  const [peaks, setPeaks] = React.useState<number[] | null>(null);

  /* the row's own sound: what the loader already holds, else null until it comes */
  React.useEffect(() => { setPeaks(peaksIn(peekAnalysis(id, scope))); }, [id, scope]);

  React.useEffect(() => {
    const el = box.current;
    if (!el || peaks) return undefined;
    let gone = false;
    let retry = 0;
    let started = false;
    let timer: number | undefined;
    let frame = 0;
    const stop = subscribePeaks(() => {
      const found = peaksIn(peekAnalysis(id, scope));
      if (!gone && found) setPeaks(found);
    }, scope);
    /* A row seen for the first time may have only a duration summary (an Eagle import, before its first waveform
       was worked out). Ask once, and if that answer carried no peaks, ask once more after the file has been read:
       the row must not stay a hairline for the rest of the session. */
    const ask = () => {
      void requestAnalyses([id], scope).then(() => {
        if (gone) return;
        const found = peaksIn(peekAnalysis(id, scope));
        if (found) {
          setPeaks(found);
          return;
        }
        if (retry === 0) {
          retry += 1;
          timer = window.setTimeout(ask, 1500);
        }
      });
    };
    /* A row already on screen is asked for after layout, without waiting for the observer's first callback:
       a drawer that slides open can otherwise leave the rows already in view unobserved until they are scrolled. */
    const inSight = () => {
      const at = el.getBoundingClientRect();
      return at.width > 0 && at.height > 0 && at.bottom > -AHEAD_PX && at.top < window.innerHeight + AHEAD_PX;
    };
    const start = () => {
      if (gone || started) return;
      started = true;
      ask();
    };
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      /* asked for, then taken to the front of the queue: what is in sight is served before what was scrolled past */
      start();
      prioritize([id], scope);
    }, { rootMargin: AHEAD });
    frame = window.requestAnimationFrame(() => {
      if (gone) return;
      if (inSight()) start();
      else observer.observe(el);
    });
    return () => {
      gone = true;
      stop();
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [id, scope, peaks]);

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
