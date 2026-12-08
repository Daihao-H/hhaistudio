/**
 * The prompt's own tools (C13), in the order ADX has them: how many characters it is, put the card's own words
 * back, the star (which improves the prompt or writes one from the reference — C14), the translation (C16), and
 * keeping the prompt for later (C17).
 */
import { BookmarkPlus, Languages, RotateCcw } from 'lucide-react';
import { useT } from '@/i18n';
import { SparkleMenu } from './SparkleMenu';

export function PromptTools({
  chars,
  onRestore,
  onOptimize,
  onReverse,
  onTranslate,
  onSave,
  busy = false,
  saved = false,
}: {
  /** how many characters the prompt has */
  chars: number;
  /** the card's own words put back */
  onRestore: () => void;
  onOptimize: () => void;
  onReverse: () => void;
  onTranslate: () => void;
  /** the prompt kept for later (C17) */
  onSave: () => void;
  /** the assistant is at work: the buttons that would ask it again are held */
  busy?: boolean;
  /** the prompt was just kept */
  saved?: boolean;
}) {
  const t = useT();
  const plain = 'flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:pointer-events-none disabled:opacity-50';
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1" data-ai-prompt-tools="">
      <span className="rounded-md bg-[var(--bg-field)] px-1.5 py-0.5 text-[11px] tabular-nums text-[var(--text-faint)]" data-ai-prompt-chars="">
        {t('ai.tools.chars').replace('{n}', String(chars))}
      </span>
      <button type="button" onClick={onRestore} title={t('ai.tools.restore')} className={plain}>
        <RotateCcw size={12} />
        {t('ai.tools.restore')}
      </button>
      <SparkleMenu busy={busy} onOptimize={onOptimize} onReverse={onReverse} />
      <button type="button" onClick={onTranslate} disabled={busy} title={t('ai.tools.translate')} className={plain}>
        <Languages size={12} />
        {t('ai.tools.translate')}
      </button>
      <button type="button" onClick={onSave} disabled={busy} title={t('ai.tools.save')} className={plain} data-ai-save-prompt="">
        <BookmarkPlus size={12} />
        {saved ? t('ai.tools.saved') : t('ai.tools.save')}
      </button>
    </div>
  );
}
