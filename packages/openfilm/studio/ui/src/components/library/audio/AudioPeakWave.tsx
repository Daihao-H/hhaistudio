/**
 * A sound's waveform as a row-thin thumbnail, for the lists that read peaks from the server (`/api/saved/media?what=wave`,
 * the personal sound library's own peaks): bars in the faint ink, the part already played in the accent. Nothing is
 * asked until the box is on screen (IntersectionObserver), and peaks are kept per URL by lib/workspace-resources, so a
 * row scrolled away and back is drawn at once.
 *
 * Without peaks (it could not be read) a hairline stands in: the row keeps its height and still reads as a sound.
 */
import React from 'react';
import { loadWavePeaks, warmedWavePeaks } from '@/lib/workspace-resources';
import { normalizeWavePeaks } from '@/lib/waveform-columns';

/** bars across the row: enough to read a shape, few enough to draw every frame */
const BARS = 108;
/** how far below the window rows ask for their peaks, in px */
const AHEAD = '200px 0px';

export function AudioPeakWave({ url, className = '', played = 0 }: { url: string; className?: string; played?: number }) {
  const box = React.useRef<HTMLSpanElement>(null);
  const [peaks, setPeaks] = React.useState<number[] | null>(() => warmedWavePeaks(url) ?? null);

  React.useEffect(() => { setPeaks(warmedWavePeaks(url) ?? null); }, [url]);

  React.useEffect(() => {
    const el = box.current;
    if (!el || peaks) return undefined;
    let gone = false;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void loadWavePeaks(url, true).then((got) => {
        if (!gone && got?.length) setPeaks(got);
      });
    }, { rootMargin: AHEAD });
    observer.observe(el);
    return () => {
      gone = true;
      observer.disconnect();
    };
  }, [url, peaks]);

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

/** The peaks as `BARS` levels from 0 to 1: each bar is the loudest of the peaks it covers, against the loudest of all. */
function binsOf(peaks: number[] | null): number[] | null {
  if (!peaks || !peaks.length) return null;
  const norm = normalizeWavePeaks(peaks);
  let loudest = 0;
  for (const peak of norm) loudest = Math.max(loudest, Math.abs(peak));
  if (!loudest) return null;
  const span = norm.length / BARS;
  const bins: number[] = [];
  for (let bar = 0; bar < BARS; bar += 1) {
    const from = Math.floor(bar * span);
    const to = Math.max(from + 1, Math.floor((bar + 1) * span));
    let level = 0;
    for (let i = from; i < to && i < norm.length; i += 1) level = Math.max(level, Math.abs(norm[i]!));
    bins.push(Math.min(1, level / loudest));
  }
  return bins;
}

/** The peaks URL of a Saved file (the library's own paths name it by its path under `saved/`). */
export const savedWaveUrl = (path: string, version = 0) =>
  `/api/saved/media?what=wave&path=${encodeURIComponent(path)}&v=${version}`;

/** The peaks URL of one of the person's own sounds (studio/server/sfx-library.mjs scans and reads them); the local
    music library reads the same peaks through its own route. */
export const sfxWaveUrl = (id: string, scope: 'sfx' | 'music' = 'sfx') =>
  `${scope === 'music' ? '/api/music-library' : '/api/sfx-library'}/peaks?id=${encodeURIComponent(id)}`;
