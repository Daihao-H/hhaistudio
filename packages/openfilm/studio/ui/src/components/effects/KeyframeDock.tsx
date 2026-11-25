/**
 * E-13: the keyframe strip at the top of the effects chain. It draws the frames of the parameter last touched (the
 * playhead included), and a click on one takes the playhead to that very frame. It is a view only: writing a frame is
 * the diamond next to the parameter, so the strip never becomes a second way to change the document.
 */
import { Diamond } from 'lucide-react';
import { useT } from '@/i18n';
import type { Keyframe } from '@/lib/effects/model.ts';

/** The frames are source seconds; taking the playhead to one is the panel's call, since it knows the film's clock. */
export function KeyframeDock({
  points, at, label, onSeek,
}: {
  points: readonly Keyframe[];
  /** The playhead's source second on this clip. */
  at: number;
  label: string;
  onSeek: (t: number) => void;
}) {
  const t = useT();
  if (!points.length) return null;
  const moments = [...points.map((point) => point.t), at];
  const first = Math.min(...moments);
  const last = Math.max(...moments);
  const span = last - first || 1;
  const pct = (value: number): number => ((value - first) / span) * 100;

  return (
    <div data-fx-keyframe-dock="" className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 py-1">
      <div className="flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
        <Diamond size={9} className="shrink-0 text-[var(--accent)]" />
        <span className="min-w-0 flex-1 truncate" title={t('effects.keyframe.dock')}>{label}</span>
        <span className="shrink-0 text-[var(--text-faint)]">{points.length}</span>
      </div>
      <div className="relative mt-1 h-4">
        <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-[var(--border-strong)]" />
        {/* the playhead: where a new frame would land, and where the clip's look currently reads */}
        <div data-fx-keyframe-playhead="" className="absolute top-0 h-4 w-px bg-[var(--text)]" style={{ left: `${pct(at)}%` }} />
        {points.map((point) => (
          <button key={point.t} type="button"
            aria-label={`${t('effects.keyframe.at')} ${point.t.toFixed(2)}s`}
            title={`${t('effects.keyframe.at')} ${point.t.toFixed(2)}s`}
            onClick={() => onSeek(point.t)}
            className="absolute top-1/2 flex h-4 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center text-[var(--accent)]"
            style={{ left: `${pct(point.t)}%` }}>
            <Diamond size={8} fill="currentColor" />
          </button>
        ))}
      </div>
    </div>
  );
}
