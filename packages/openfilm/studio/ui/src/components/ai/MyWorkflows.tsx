/**
 * The person's own workflows (C10): the ones they imported, kept in this project as `.film/ai/workflows/<id>.json`.
 * Importing is a JSON file of their own; no key is ever kept in it (方案二 D-S2).
 *
 * The dependency check hangs here (C22): a card that needs a node or a model this computer has not got says so
 * and offers to put it right. That check is written (`studio/server/ai/repair.mjs`): the button asks for the report
 * and offers the steps that would put it right.
 *
 * Each imported card also has a "Run" entry here (in the settings section): a small form for prompt, its parameters
 * and optional reference files, run by the server's card-id routes (`ai/workflows/:id/prepare` → `ai/generate` →
 * `ai/tasks/:taskId`), showing the task's real state, error and landed result files.
 */
import React from 'react';
import { FileJson, Loader2, Play, Trash2 } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { aiParamsFor, aiParamsOf, type AIWorkflow } from '@/lib/ai-page';

export interface MyWorkflowRunState {
  running: boolean;
  label?: string;
  paths?: string[];
  error?: string | null;
}

export interface MyWorkflowRunAsk {
  prompt: string;
  params: Record<string, unknown>;
  refs: string[];
}

const BTN = 'flex h-[26px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-2 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50';
const FIELD = 'h-7 w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg-field)] px-1.5 text-[12px] text-[var(--text)] outline-none focus:border-[var(--border-strong)]';
const AREA = 'w-full resize-y rounded-md border border-[var(--border)] bg-[var(--bg-field)] px-2 py-1.5 text-[12px] leading-snug text-[var(--text)] outline-none focus:border-[var(--border-strong)]';

function RunForm({ workflow, busy, canEdit, running, onRun }: {
  workflow: AIWorkflow;
  busy: boolean;
  canEdit: boolean;
  running: boolean;
  onRun: (ask: MyWorkflowRunAsk) => void;
}) {
  const t = useT();
  const fields = React.useMemo(() => aiParamsFor(workflow.media, workflow), [workflow]);
  const [prompt, setPrompt] = React.useState('');
  const [params, setParams] = React.useState<Record<string, unknown>>(() => aiParamsOf(workflow, workflow.media));
  const [refsText, setRefsText] = React.useState('');

  return (
    <form
      data-ai-workflow-run-form={workflow.id}
      className="mt-2 flex flex-col gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] p-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canEdit || busy || running) return;
        onRun({ prompt, params, refs: refsText.split(/\r?\n/).map((one) => one.trim()).filter(Boolean) });
      }}
    >
      <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
        {t('ai.input.prompt')}
        <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t('ai.input.promptPlaceholder')} className={AREA} />
      </label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {fields.map((field) => (
          <label key={field.key} className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
            {t(field.labelKey)}
            {field.kind === 'select' ? (
              <select value={String(params[field.key] ?? '')} onChange={(e) => setParams((prev) => ({ ...prev, [field.key]: e.target.value }))} className={FIELD}>
                {(field.options ?? []).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
              </select>
            ) : field.kind === 'number' ? (
              <input
                type="number" value={String(params[field.key] ?? '')} min={field.min} max={field.max} step={field.step}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setParams((prev) => ({ ...prev, [field.key]: e.target.value !== '' && Number.isFinite(n) ? n : e.target.value }));
                }}
                className={FIELD}
              />
            ) : (
              <input type="text" value={String(params[field.key] ?? '')} onChange={(e) => setParams((prev) => ({ ...prev, [field.key]: e.target.value }))} className={FIELD} />
            )}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-[12px] text-[var(--text-muted)]">
        {t('ai.mine.refsLabel')}
        <textarea rows={2} value={refsText} onChange={(e) => setRefsText(e.target.value)} placeholder="assets/image/ref.png" className={AREA} />
      </label>
      <div className="flex items-center justify-end">
        <button type="submit" disabled={!canEdit || busy || running} data-ai-workflow-run-submit={workflow.id} className={BTN}>
          <Play size={11} />{t('ai.mine.run')}
        </button>
      </div>
    </form>
  );
}

function RunResults({ projectId, paths }: { projectId?: string; paths: readonly string[] }) {
  if (!paths.length) return null;
  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-2">
        {paths.map((path) => {
          const url = projectId ? api.canvasMadeFile(projectId, { path, make: 'image', at: 0 }) : undefined;
          const name = path.split('/').pop() ?? path;
          return /\.(png|jpe?g|webp|gif|avif)$/i.test(path) && url ? (
            <a key={path} href={url} download={name} title={path} className="block">
              <img src={url} alt={path} className="h-20 w-28 rounded-[6px] border border-[var(--border)] object-cover" />
            </a>
          ) : (
            <a key={path} href={url} download={name} title={path} className="rounded-[6px] border border-[var(--border)] px-2 py-1 text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
              {name}
            </a>
          );
        })}
      </div>
      <p className="break-all text-[11px] leading-snug text-[var(--text-faint)]">{paths.join('\n')}</p>
    </div>
  );
}

export function MyWorkflows({
  workflows,
  onImport,
  onDelete,
  onCheck,
  busy = false,
  error = null,
  warnings = [],
  canEdit = true,
  projectId,
  runs = {},
  onRun,
  onCancelRun,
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
  /** false when no project is open: import/delete/check/run all stay off so nothing touches another project's files */
  canEdit?: boolean;
  projectId?: string;
  runs?: Readonly<Record<string, MyWorkflowRunState>>;
  onRun?: (workflow: AIWorkflow, ask: MyWorkflowRunAsk) => void;
  onCancelRun?: (workflow: AIWorkflow) => void;
}) {
  const t = useT();
  const picker = React.useRef<HTMLInputElement>(null);
  const [readError, setReadError] = React.useState<string | null>(null);
  const [openRun, setOpenRun] = React.useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file || !canEdit) return;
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
          disabled={busy || !canEdit}
          onClick={() => picker.current?.click()}
          className={BTN}
        >
          <FileJson size={13} />
          {t('ai.mine.import')}
        </button>
        <input
          ref={picker}
          type="file"
          accept="application/json,.json"
          disabled={!canEdit}
          className="hidden"
          data-ai-import-input=""
          onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ''; }}
        />
      </div>
      <p className="shrink-0 text-[11px] leading-snug text-[var(--text-muted)]">{t('ai.mine.importHint')}</p>
      {readError || error ? (
        <p className="shrink-0 text-[12px] text-[var(--err)]" data-ai-import-error="">{readError ?? error}</p>
      ) : null}
      {warnings.length ? (
        <ul className="shrink-0 text-[12px] text-[var(--text-muted)]" data-ai-import-warnings="">
          {warnings.map((one, at) => <li key={`${at}-${one}`} className="truncate">· {one}</li>)}
        </ul>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
        {workflows.length ? workflows.map((one) => {
          const state = runs[one.id];
          return (
            <div key={one.id} className="flex shrink-0 flex-col gap-2 rounded-[16px] border border-[var(--border)] bg-[var(--bg-panel)] p-2.5" data-ai-workflow-row={one.id}>
              <div className="flex items-start gap-1.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-[var(--text)]">{one.name}</div>
                  {one.summary ? <div className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-[var(--text-muted)]">{one.summary}</div> : null}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {onRun ? (
                      <button
                        type="button"
                        disabled={!canEdit || busy}
                        data-ai-workflow-run={one.id}
                        aria-expanded={openRun === one.id}
                        onClick={() => setOpenRun((was) => (was === one.id ? null : one.id))}
                        className="rounded-[6px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      >
                        {t('ai.mine.run')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy || !canEdit}
                      data-ai-dependency-check={one.id}
                      onClick={() => onCheck(one)}
                      className="rounded-[6px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50"
                    >
                      {t('ai.mine.check')}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={t('ai.mine.delete')}
                  data-ai-delete={one.id}
                  disabled={busy || !canEdit}
                  onClick={() => onDelete(one)}
                  className="shrink-0 rounded-[6px] p-1 text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--err)] disabled:opacity-50"
                >
                  <Trash2 size={13} />
                </button>
              </div>
              {openRun === one.id && onRun ? (
                <RunForm workflow={one} busy={busy} canEdit={canEdit} running={Boolean(state?.running)} onRun={(ask) => onRun(one, ask)} />
              ) : null}
              {state ? (
                <div className="rounded-[8px] border border-[var(--border)] px-2 py-1.5 text-[12px]" data-ai-workflow-run-state={one.id}>
                  {state.running ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 text-[var(--text-muted)]">
                        <Loader2 size={12} className="shrink-0 animate-spin" />
                        <span className="truncate">{state.label || t('ai.mine.running')}</span>
                      </span>
                      {onCancelRun ? (
                        <button type="button" onClick={() => onCancelRun(one)} className="shrink-0 rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                          {t('ai.mine.cancel')}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {!state.running && state.error ? <p className="break-words text-[var(--err)]">{state.error}</p> : null}
                  {!state.running && state.paths ? <RunResults projectId={projectId} paths={state.paths} /> : null}
                </div>
              ) : null}
            </div>
          );
        }) : (
          <p className="px-1 py-3 text-[12px] text-[var(--text-muted)]">{t('ai.mine.empty')}</p>
        )}
      </div>
    </div>
  );
}
