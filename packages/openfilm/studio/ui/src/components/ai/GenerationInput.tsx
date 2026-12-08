/**
 * The middle column of the AI page (C12): what to make, what to make it from, and with which numbers. The
 * parameters follow the tab — a picture asks for a size and a count, a video asks for a length and a shape as
 * well — and the reference files are the ones the run is made from.
 */
import React from 'react';
import { Plus, X } from 'lucide-react';
import { useT } from '@/i18n';
import type { AIParamField, MediaKind } from '@/lib/ai-page';

export function GenerationInput({
  media,
  prompt,
  onPrompt,
  fields,
  params,
  onParam,
  refs,
  onAddRef,
  onRemoveRef,
  onExpand,
  children,
}: {
  /** the tab that is open now: it says which parameters are asked for */
  media: MediaKind;
  prompt: string;
  onPrompt: (next: string) => void;
  /** the parameters this tab asks for */
  fields: readonly AIParamField[];
  params: Readonly<Record<string, unknown>>;
  onParam: (key: string, value: unknown) => void;
  /** the reference files, as paths on this computer */
  refs: readonly string[];
  onAddRef: (path: string) => void;
  onRemoveRef: (path: string) => void;
  /** the big editor (C15) */
  onExpand: () => void;
  /** the tools row under the prompt (C13) */
  children?: React.ReactNode;
}) {
  const t = useT();
  const [refDraft, setRefDraft] = React.useState('');
  const addRef = () => {
    const path = refDraft.trim();
    if (!path) return;
    onAddRef(path);
    setRefDraft('');
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-ai-input="" data-ai-media={media}>
      <section className="flex min-h-0 flex-col gap-1.5">
        <label className="text-[11.5px] font-semibold text-[var(--text-muted)]" htmlFor="ai-prompt">{t('ai.input.prompt')}</label>
        <textarea
          id="ai-prompt"
          data-ai-prompt=""
          value={prompt}
          onChange={(event) => onPrompt(event.target.value)}
          onDoubleClick={onExpand}
          placeholder={t('ai.input.promptPlaceholder')}
          title={t('ai.input.promptHint')}
          rows={6}
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--bg-field)] px-3 py-2 text-[12.5px] leading-relaxed text-[var(--text)] outline-none transition placeholder:text-[var(--text-faint)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25"
        />
        {children}
      </section>
      <section className="flex shrink-0 flex-col gap-1.5">
        <span className="text-[11.5px] font-semibold text-[var(--text-muted)]">{t('ai.input.refs')}</span>
        {refs.length ? (
          <ul className="flex flex-col gap-1">
            {refs.map((one) => (
              <li key={one} className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2 py-1">
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--text-muted)]" title={one}>{one}</span>
                <button
                  type="button"
                  aria-label={t('ai.input.refsRemove')}
                  onClick={() => onRemoveRef(one)}
                  className="shrink-0 rounded p-0.5 text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--err)]"
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[11.5px] text-[var(--text-faint)]">{t('ai.input.refsEmpty')}</p>
        )}
        <div className="flex items-center gap-1.5">
          <input
            value={refDraft}
            onChange={(event) => setRefDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addRef(); } }}
            placeholder={t('ai.input.refsPlaceholder')}
            aria-label={t('ai.input.refsAdd')}
            data-ai-ref-input=""
            className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1 text-[11.5px] text-[var(--text)] outline-none transition placeholder:text-[var(--text-faint)] focus-visible:border-[var(--accent)]"
          />
          <button
            type="button"
            onClick={addRef}
            aria-label={t('ai.input.refsAdd')}
            className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-lg border border-[var(--border-strong)] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          >
            <Plus size={13} />
          </button>
        </div>
      </section>
      <section className="flex shrink-0 flex-col gap-1.5">
        <span className="text-[11.5px] font-semibold text-[var(--text-muted)]">{t('ai.input.params')}</span>
        <div className="grid grid-cols-2 gap-1.5">
          {fields.map((field) => (
            <label key={field.key} className="flex flex-col gap-0.5">
              <span className="text-[10.5px] text-[var(--text-faint)]">{t(field.labelKey)}</span>
              {field.kind === 'select' ? (
                <select
                  value={String(params[field.key] ?? '')}
                  data-ai-param={field.key}
                  onChange={(event) => onParam(field.key, event.target.value)}
                  className="h-[26px] rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-1.5 text-[11.5px] text-[var(--text)] outline-none focus-visible:border-[var(--accent)]"
                >
                  {(field.options ?? []).map((one) => <option key={one} value={one}>{one}</option>)}
                </select>
              ) : (
                <input
                  type="number"
                  value={String(params[field.key] ?? '')}
                  data-ai-param={field.key}
                  min={field.min}
                  max={field.max}
                  step={field.step ?? 1}
                  onChange={(event) => onParam(field.key, Number(event.target.value))}
                  className="h-[26px] rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-1.5 text-[11.5px] text-[var(--text)] outline-none focus-visible:border-[var(--accent)]"
                />
              )}
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}
