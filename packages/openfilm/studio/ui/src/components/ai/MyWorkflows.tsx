/**
 * The person's own workflows (C10): the ones they imported, kept in this project as `.film/ai/workflows/<id>.json`.
 * Importing is a JSON file of their own; no key is ever kept in it (方案二 D-S2).
 *
 * The dependency check hangs here (C22): a card that needs a node or a model this computer has not got says so
 * and offers to put it right. That check is written (`studio/server/ai/repair.mjs`): the button asks for the report
 * and offers the steps that would put it right.
 */
import React from 'react';
import { FileJson, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import type { AIWorkflow } from '@/lib/ai-page';

export function MyWorkflows({
  workflows,
  onImport,
  onDelete,
  onCheck,
  busy = false,
  error = null,
  warnings = [],
}: {
  /** the workflows this project holds, imported ones only */
  workflows: readonly AIWorkflow[];
  /** a workflow JSON is asked for: `{ json, file }` — the file's name and what is in it */
  onImport: (body: { json: string; file: string }) => void;
  onDelete: (workflow: AIWorkflow) => void;
  /** the dependency check (C22): the report comes from the server's `ai/deps/inspect` */
  onCheck: (workflow: AIWorkflow) => void;
  busy?: boolean;
  error?: string | null;
  warnings?: readonly string[];
}) {
  const t = useT();
  const picker = React.useRef<HTMLInputElement>(null);
  const [readError, setReadError] = React.useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setReadError(null);
    try {
      const json = await file.text();
      onImport({ json, file: file.name });
    } catch {
      setReadError(t('ai.mine.importFailed'));
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-ai-my-workflows="">
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => picker.current?.click()}
          className="flex h-[26px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-2 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
        >
          <FileJson size={13} />
          {t('ai.mine.import')}
        </button>
        <input
          ref={picker}
          type="file"
          accept="application/json,.json"
          className="hidden"
          data-ai-import-input=""
          onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ''; }}
        />
      </div>
      <p className="shrink-0 text-[11px] leading-snug text-[var(--text-muted)]">{t('ai.mine.importHint')}</p>
      {readError || error ? (
        <p className="shrink-0 text-[11.5px] text-[var(--err)]" data-ai-import-error="">{readError ?? error}</p>
      ) : null}
      {warnings.length ? (
        <ul className="shrink-0 text-[11.5px] text-[var(--text-muted)]" data-ai-import-warnings="">
          {warnings.map((one, at) => <li key={`${at}-${one}`} className="truncate">· {one}</li>)}
        </ul>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
        {workflows.length ? workflows.map((one) => (
          <div key={one.id} className="flex shrink-0 items-start gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] font-semibold text-[var(--text)]">{one.name}</span>
              {one.summary ? <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-[var(--text-muted)]">{one.summary}</span> : null}
              <button
                type="button"
                data-ai-dependency-check={one.id}
                onClick={() => onCheck(one)}
                className="mt-1.5 rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              >
                {t('ai.mine.check')}
              </button>
            </span>
            <button
              type="button"
              aria-label={t('ai.mine.delete')}
              data-ai-delete={one.id}
              onClick={() => onDelete(one)}
              className="shrink-0 rounded-md p-1 text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--err)]"
            >
              <Trash2 size={13} />
            </button>
          </div>
        )) : (
          <p className="px-1 py-3 text-[12px] text-[var(--text-muted)]">{t('ai.mine.empty')}</p>
        )}
      </div>
    </div>
  );
}
