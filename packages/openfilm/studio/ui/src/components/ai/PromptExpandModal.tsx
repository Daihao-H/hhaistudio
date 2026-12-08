/**
 * The big prompt editor (C15): the prompt box opens in a window of its own when it is double-clicked, so a long
 * prompt can be written without the small box. What is written here is used only when it is saved — closing the
 * window leaves the prompt as it was.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { Card, CardActions, CardButton } from '@/components/Card';

export function PromptExpandModal({
  open,
  prompt,
  onSave,
  onCancel,
}: {
  open: boolean;
  /** the prompt as it is now: the editor starts from it */
  prompt: string;
  /** the edited prompt is taken back */
  onSave: (next: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = React.useState(prompt);
  /* every time it opens it starts from the prompt as it is then, not from the last thing typed in it */
  React.useEffect(() => { if (open) setDraft(prompt); }, [open, prompt]);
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
        aria-label={t('ai.expand.title')}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[80dvh] w-full max-w-[720px] flex-col gap-3"
      >
        <Card title={t('ai.expand.title')} body={t('ai.expand.hint')} onClose={onCancel}>
          <textarea
            value={draft}
            data-ai-expand-text=""
            onChange={(event) => setDraft(event.target.value)}
            autoFocus
            className="mt-2 min-h-[240px] w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--bg-field)] px-3 py-2 text-[12.5px] leading-relaxed text-[var(--text)] outline-none transition focus-visible:border-[var(--accent)]"
          />
          <CardActions>
            <CardButton weight="quiet" onClick={onCancel}>{t('ai.expand.cancel')}</CardButton>
            <CardButton weight="primary" data-ai-expand-save="" onClick={() => onSave(draft)}>{t('ai.expand.save')}</CardButton>
          </CardActions>
        </Card>
      </div>
    </div>,
    document.body,
  );
}
