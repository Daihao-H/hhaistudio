/**
 * 「加入时间线」: the one button a made thing carries on the AI page (the five sound entries and the results strip).
 *
 * It only ever does something when the person clicks it: nothing here is called while a result lands. When the file is
 * not there — the result has no path yet, or the file was moved or deleted — it is disabled and its title says why, so
 * the person is not left with a click that does nothing.
 */
import { Check, Film, Loader2, Plus } from 'lucide-react';
import { useT } from '@/i18n';

export function AddToTimelineButton({ path, present, busy = false, done = false, compact = false, onAdd, className = '' }: {
  /** the file that would be put on the timeline */
  path?: string | null;
  /** whether that file is still there: `false` is known gone, `undefined` is not known yet (still offered) */
  present?: boolean;
  /** the click is being carried out */
  busy?: boolean;
  /** it has been put there */
  done?: boolean;
  /** a button of an icon alone, for a row of them */
  compact?: boolean;
  onAdd?: () => void | Promise<unknown>;
  className?: string;
}) {
  const t = useT();
  const label = t('ai.addTimeline.button');
  const reason = !path ? t('ai.addTimeline.noPath')
    : present === false ? t('ai.addTimeline.gone')
      : !onAdd ? t('ai.addTimeline.unavailable')
        : null;
  const off = Boolean(reason) || busy || done;
  return (
    <button
      type="button"
      onClick={() => { void onAdd?.(); }}
      disabled={off}
      title={reason ?? label}
      aria-label={label}
      data-ai-add-timeline=""
      className={compact
        ? `rounded-[6px] p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 ${className}`
        : `inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] border border-[var(--border)] px-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:cursor-default disabled:opacity-40 ${className}`}
    >
      {busy ? <Loader2 size={compact ? 13 : 12} className="animate-spin" />
        : done ? <Check size={compact ? 13 : 12} />
          : compact ? <Plus size={13} /> : <Film size={12} />}
      {compact ? null : <span>{label}</span>}
    </button>
  );
}
