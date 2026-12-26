/**
 * The star beside the prompt (C14): the main click improves the prompt, and the little arrow opens the two it
 * does — improve it, or write one from the reference files. While the assistant is at work the star says so and
 * does not answer twice.
 *
 * The assistant is written (方案一 组 E; studio/server/ai/prompt.mjs): when it refuses, the page says why — no model,
 * no key — rather than pretending the prompt was improved.
 */
import React from 'react';
import { ChevronDown, Sparkles } from 'lucide-react';
import { useT } from '@/i18n';

export function SparkleMenu({
  busy = false,
  onOptimize,
  onReverse,
  disabled = false,
  single = false,
}: {
  /** the assistant is at work */
  busy?: boolean;
  onOptimize: () => void;
  onReverse: () => void;
  disabled?: boolean;
  /** Only the main "optimize" button: a style box has no reference file to write a prompt from. The menu and the
   *  default two-item behaviour of PromptTools are untouched when this is left false. */
  single?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={root} className="relative" data-ai-sparkle="" data-ai-sparkle-single={single || undefined}>
      <div className="flex items-center">
        <button
          type="button"
          disabled={disabled || busy}
          data-ai-sparkle-main=""
          onClick={onOptimize}
          title={busy ? t('ai.sparkle.busy') : t('ai.tools.optimize')}
          aria-label={t('ai.tools.optimize')}
          aria-busy={busy || undefined}
          className={`flex h-[22px] items-center gap-1 ${single ? 'rounded-[6px]' : 'rounded-l-md'} px-1.5 text-[12px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-50`}
        >
          <Sparkles size={12} className={busy ? 'animate-pulse' : undefined} />
          {busy ? t('ai.sparkle.busy') : t('ai.tools.optimize')}
        </button>
        {single ? null : (
          <button
            type="button"
            disabled={disabled || busy}
            aria-haspopup="menu"
            aria-expanded={open}
            data-ai-sparkle-menu=""
            onClick={() => setOpen((was) => !was)}
            aria-label={t('ai.sparkle.label')}
            className="flex h-[22px] items-center rounded-r-md border-l border-[var(--border)] px-0.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-50"
          >
            <ChevronDown size={11} />
          </button>
        )}
      </div>
      {open && !single ? (
        <div
          role="menu"
          className="absolute left-0 top-[26px] z-30 min-w-[180px] overflow-hidden rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-raised)] py-1 shadow-[var(--shadow-lg)]"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => { setOpen(false); onOptimize(); }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
          >
            <Sparkles size={12} className="shrink-0 text-[var(--text-muted)]" />
            {t('ai.tools.optimize')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { setOpen(false); onReverse(); }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
          >
            <Sparkles size={12} className="shrink-0 text-[var(--text-muted)]" />
            {t('ai.tools.reverse')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
