/**
 * The translation of the prompt (C16): what was written and what it says in the other language, side by side, and
 * the translation is used only when it is taken. A translation model that is not set says so, and the page says
 * where to set one.
 *
 * The assistant is written (方案一 组 E; studio/server/ai/prompt.mjs): when it refuses, the page says why rather than
 * showing a translation that was never made.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { Card, CardActions, CardButton } from '@/components/Card';

export function TranslateReview({
  open,
  original,
  translated,
  via,
  error,
  onUse,
  onCancel,
}: {
  open: boolean;
  /** the prompt as it was written */
  original: string;
  /** the translation, when there is one */
  translated: string | null;
  /** which model said it */
  via?: string | null;
  /** why there is no translation */
  error?: string | null;
  /** the translation is taken back into the prompt */
  onUse: (next: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  React.useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, onCancel]);
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('ai.translate.title')}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-[640px]"
      >
        <Card title={t('ai.translate.title')} onClose={onCancel}>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <section className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">{t('ai.translate.original')}</span>
              <p
                data-ai-translate-original=""
                className="max-h-[220px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--bg-field)] p-2 text-[12px] leading-relaxed text-[var(--text)]"
              >
                {original}
              </p>
            </section>
            <section className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">{t('ai.translate.translated')}</span>
              <p
                data-ai-translate-result=""
                className="max-h-[220px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--bg-field)] p-2 text-[12px] leading-relaxed text-[var(--text)]"
              >
                {translated ?? ''}
              </p>
              {via ? <span className="text-[10.5px] text-[var(--text-faint)]">{via}</span> : null}
            </section>
          </div>
          {error ? <p className="mt-2 text-[11.5px] text-[var(--err)]" data-ai-translate-error="">{error}</p> : null}
          <CardActions>
            <CardButton weight="quiet" onClick={onCancel}>{t('ai.translate.cancel')}</CardButton>
            <CardButton
              weight="primary"
              data-ai-translate-use=""
              disabled={!translated}
              onClick={() => translated && onUse(translated)}
            >
              {t('ai.translate.use')}
            </CardButton>
          </CardActions>
        </Card>
      </div>
    </div>,
    document.body,
  );
}
