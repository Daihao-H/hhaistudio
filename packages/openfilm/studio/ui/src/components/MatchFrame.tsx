/**
 * The match frame, told beside the programme's own timecode: the footage's time and frame at the moment on screen.
 *
 * Without a clip under the playhead there is no source time to show, and the place says so instead of showing a
 * number that means nothing. When the footage's own frame rate is not known, its frames are counted at the project's
 * rate — the place says that too, rather than pretending.
 */
import { useT } from '@/i18n';
import { formatTimecode } from '@/lib/timecode';
import type { MatchFrame as MatchFrameValue } from '@/lib/match-frame';

export function MatchFrame({ match, hours = false }: { match: MatchFrameValue | null; hours?: boolean }) {
  const t = useT();
  if (!match) {
    return (
      <span
        data-match-frame="none"
        className="text-[11px] text-[var(--text-faint)]"
        title={t('preview.match.none')}
      >
        {t('preview.match.none')}
      </span>
    );
  }
  const assumed = match.assumedSourceFps;
  return (
    <span
      data-match-frame=""
      data-source-frame={match.sourceFrame}
      data-source-fps={match.sourceFps}
      data-assumed={assumed ? '1' : undefined}
      className="text-[11px] tabular-nums text-[var(--text-muted)]"
      title={assumed ? t('preview.match.assumed') : t('preview.match.source')}
    >
      {t('preview.match.sourceLabel')} {formatTimecode(match.sourceMs, { hours })}
    </span>
  );
}
