/**
 * The submit bar and the tasks (C18): what is made, with which seed, and what is going on. A run is stopped while
 * it is going, tried again when it failed, and run again with the same words whenever it is wanted.
 *
 * A task that is over says how it ended. A task that is running shows how far it has got — and only while it is
 * sampling: loading and decoding have no number to show, and a made-up 99% is worse than none.
 */
import { Loader2, Play, RefreshCw, Square } from 'lucide-react';
import { useT } from '@/i18n';
import type { AITask } from '@/api';

export function SubmitBar({
  tasks,
  seed,
  randomSeed,
  onSeed,
  onRandomSeed,
  onSubmit,
  onStop,
  onRetry,
  onRerun,
  busy = false,
  error = null,
  blocked = null,
}: {
  /** the tasks of this project, newest first */
  tasks: readonly AITask[];
  /** the seed the run starts from */
  seed: number;
  /** the seed is drawn for each run */
  randomSeed: boolean;
  onSeed: (next: number) => void;
  onRandomSeed: (next: boolean) => void;
  /** the run is started */
  onSubmit: () => void;
  /** the run that is going on is stopped */
  onStop: (task: AITask) => void;
  /** a task that failed is tried again */
  onRetry: (task: AITask) => void;
  /** the same words are run again */
  onRerun: () => void;
  busy?: boolean;
  error?: string | null;
  /** why the run cannot be started yet (no card, no prompt) */
  blocked?: string | null;
}) {
  const t = useT();
  const running = tasks.find((one) => one.state === 'queued' || one.state === 'preparing' || one.state === 'running');
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t border-[var(--border)] pt-2" data-ai-submit="">
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={randomSeed}
            data-ai-random-seed=""
            onChange={(event) => onRandomSeed(event.target.checked)}
            className="h-3 w-3 accent-[var(--accent)]"
          />
          {t('ai.submit.randomSeed')}
        </label>
        <input
          type="number"
          value={seed}
          disabled={randomSeed}
          data-ai-seed=""
          aria-label={t('ai.submit.seed')}
          onChange={(event) => onSeed(Number(event.target.value))}
          className="h-[24px] w-[92px] rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-1.5 text-[11.5px] tabular-nums text-[var(--text)] outline-none transition focus-visible:border-[var(--accent)] disabled:opacity-50"
        />
        <button
          type="button"
          onClick={onSubmit}
          disabled={busy || Boolean(blocked)}
          data-ai-submit-button=""
          title={blocked ?? t('ai.submit.submit')}
          className="ml-auto flex h-[26px] items-center gap-1.5 rounded-lg bg-[var(--primary)] px-2.5 text-[12px] font-semibold text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)] disabled:pointer-events-none disabled:opacity-50"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
          {t('ai.submit.submit')}
        </button>
        <button
          type="button"
          onClick={onRerun}
          disabled={busy}
          data-ai-rerun=""
          title={t('ai.submit.rerun')}
          className="flex h-[26px] items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-50"
        >
          <RefreshCw size={12} />
          {t('ai.submit.rerun')}
        </button>
      </div>
      {blocked ? <p className="text-[11px] text-[var(--text-faint)]" data-ai-submit-blocked="">{blocked}</p> : null}
      {error ? <p className="text-[11.5px] text-[var(--err)]" data-ai-submit-error="">{error}</p> : null}
      <div className="flex max-h-[132px] flex-col gap-1 overflow-y-auto">
        {tasks.length ? tasks.map((one) => {
          const live = one.state === 'queued' || one.state === 'preparing' || one.state === 'running';
          return (
            <div key={one.taskId} className="flex items-center gap-1.5 rounded-lg bg-[var(--bg-field)] px-2 py-1" data-ai-task={one.taskId} data-ai-task-state={one.state}>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text)]">
                {t(`ai.submit.${one.state}`)}
                {one.progress !== null && one.progress !== undefined ? ` ${Math.round(one.progress)}%` : ''}
                {one.error ? ` · ${one.error}` : ''}
              </span>
              {live ? (
                <button
                  type="button"
                  onClick={() => onStop(one)}
                  aria-label={t('ai.submit.stop')}
                  data-ai-stop={one.taskId}
                  className="shrink-0 rounded p-0.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                >
                  <Square size={11} />
                </button>
              ) : null}
              {one.state === 'failed' || one.state === 'canceled' || one.state === 'timeout' ? (
                <button
                  type="button"
                  onClick={() => onRetry(one)}
                  aria-label={t('ai.submit.retry')}
                  data-ai-retry={one.taskId}
                  className="shrink-0 rounded p-0.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                >
                  <RefreshCw size={11} />
                </button>
              ) : null}
            </div>
          );
        }) : (
          <p className="px-1 text-[11.5px] text-[var(--text-faint)]">{t('ai.submit.noTasks')}</p>
        )}
      </div>
      {running ? (
        <span className="sr-only" aria-live="polite">{t(`ai.submit.${running.state}`)}</span>
      ) : null}
    </div>
  );
}
