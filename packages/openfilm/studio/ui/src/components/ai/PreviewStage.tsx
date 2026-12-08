/**
 * The big preview stage on the AI page's right (C19): what was made, shown as large as the column is — a picture, a
 * clip with its controls, a sound with them — with the badges of what it is (the platform the run went to, the card
 * it was made from) and the state of the task that made it.
 *
 * The state is said as it is: a run the server has not taken up yet says it is waiting (the engine is not always
 * there, and a made-up progress would be worse than none), and a percentage is shown only when the server gave one.
 */
import React from 'react';
import { Sparkles, X } from 'lucide-react';
import { useT } from '@/i18n';
import { api, type AITask, type CanvasMade } from '@/api';
import { aiDeliverKindOf, aiDeliverSameKind } from '@/lib/ai-deliver';
import { CompareSlider } from './CompareSlider';
import { CompareVideo } from './CompareVideo';

/** Two results put side by side: the one before, and the one after. */
export interface AiComparePair {
  before: CanvasMade;
  after: CanvasMade;
}

export interface PreviewStageProps {
  projectId: string;
  /** the result shown; none yet when nothing has been made */
  made: CanvasMade | null;
  /** the task that made it, when the page knows which one it was */
  task?: AITask | null;
  /** the platform the run went to */
  platform?: string | null;
  /** the card it was made from */
  workflow?: string | null;
  /** two results compared side by side, instead of the one */
  compare?: AiComparePair | null;
  /** the comparison is closed */
  onCloseCompare?: () => void;
}

/** The address of a made file: the server serves it from the project it was noted in. */
function fileUrl(projectId: string, made: CanvasMade): string {
  return api.canvasMadeFile(projectId, made);
}

/**
 * A word of a table that is not in the table comes back as its own path; the raw name is better than the path.
 */
function wordOr(t: (path: string) => string, path: string, fallback: string): string {
  const said = t(path);
  return said === path ? fallback : said;
}

export function PreviewStage({ projectId, made, task, platform, workflow, compare, onCloseCompare }: PreviewStageProps) {
  const t = useT();
  const [broken, setBroken] = React.useState(false);
  React.useEffect(() => { setBroken(false); }, [made?.path, compare?.after.path]);

  /* the comparison: two of the same kind, or nothing to compare */
  const before = compare?.before;
  const after = compare?.after;
  const pairKind = before && after ? aiDeliverKindOf(before.path) : null;
  const canCompare = Boolean(before && after) && aiDeliverSameKind(before!, after!);

  const badge = (
    <div className="flex min-h-0 shrink-0 flex-wrap items-center gap-1.5">
      {platform ? (
        <span className="rounded-md border border-[var(--border)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]" data-ai-preview-platform={platform}>
          {wordOr(t, `ai.platforms.${platform}`, platform)}
        </span>
      ) : null}
      {workflow ? (
        <span className="max-w-[180px] truncate rounded-md border border-[var(--border)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]" data-ai-preview-workflow={workflow}>
          {workflow}
        </span>
      ) : null}
      {task ? (
        <span className="rounded-md border border-[var(--border)] bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]" data-ai-preview-task={task.state}>
          {t(`ai.submit.${task.state}`)}
          {task.progress !== null && task.progress !== undefined ? ` ${Math.round(task.progress)}%` : ''}
        </span>
      ) : null}
      {compare ? (
        <button
          type="button"
          onClick={onCloseCompare}
          className="flex h-[20px] items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-raised)] px-1.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <X size={11} />
          {t('ai.result.compareClose')}
        </button>
      ) : null}
    </div>
  );

  if (compare && before && after) {
    if (!canCompare) {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-4 text-center" data-ai-preview-stage="">
          {badge}
          <p className="max-w-[320px] text-[12px] leading-relaxed text-[var(--text-muted)]">{t('ai.result.compareKinds')}</p>
        </div>
      );
    }
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-3" data-ai-preview-stage="">
        {badge}
        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
          {pairKind === 'video' ? (
            <CompareVideo before={fileUrl(projectId, before)} after={fileUrl(projectId, after)} />
          ) : (
            <CompareSlider before={fileUrl(projectId, before)} after={fileUrl(projectId, after)} />
          )}
        </div>
      </div>
    );
  }

  if (!made) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-4 text-center" data-ai-preview-stage="">
        {badge}
        <Sparkles size={22} className="text-[var(--text-faint)]" />
        <p className="max-w-[320px] text-[12px] leading-relaxed text-[var(--text-muted)]">{t('ai.preview.empty')}</p>
      </div>
    );
  }

  const kind = aiDeliverKindOf(made.path);
  const src = fileUrl(projectId, made);
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-3" data-ai-preview-stage="">
      {badge}
      {broken ? (
        <p className="max-w-[320px] text-[12px] leading-relaxed text-[var(--text-muted)]">{t('ai.preview.broken')}</p>
      ) : kind === 'image' ? (
        <img src={src} alt={made.prompt ?? made.path} onError={() => setBroken(true)} className="max-h-full min-h-0 max-w-full object-contain" data-ai-preview-image={made.path} />
      ) : kind === 'video' ? (
        <video src={src} controls onError={() => setBroken(true)} className="max-h-full min-h-0 max-w-full object-contain" data-ai-preview-video={made.path} />
      ) : kind === 'audio' ? (
        <audio src={src} controls onError={() => setBroken(true)} className="w-full max-w-[420px]" data-ai-preview-audio={made.path} />
      ) : (
        <p className="max-w-[320px] text-[12px] leading-relaxed text-[var(--text-muted)]">{t('ai.preview.broken')}</p>
      )}
      {made.prompt ? (
        <p className="max-w-[420px] truncate text-[11.5px] text-[var(--text-muted)]" title={made.prompt}>{made.prompt}</p>
      ) : null}
    </div>
  );
}
