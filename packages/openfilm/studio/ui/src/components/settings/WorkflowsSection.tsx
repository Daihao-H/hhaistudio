/**
 * The ComfyUI workflows a project holds (was the AI page's own column, now a settings section).
 *
 * Imported workflows belong to one project (`.film/ai/workflows`): they can be imported, deleted, dependency-checked
 * and run from here while a project is open. With no project open (`projectId` undefined or empty), nothing here may
 * fall back to whichever project the server opened last: import, delete, dependency check and run are all disabled,
 * and the server's HTTP boundary also refuses an explicit empty `projectId`.
 *
 * Everything is the server's (`studio/server/ai/workflows.mjs`, `ai/repair.mjs`, `ai/index.mjs` prepare/generate/task):
 * this panel only asks and shows. The canvas Upscale and 3D Model nodes run their own built-in jobs, not these cards.
 */
import React from 'react';
import { useT } from '@/i18n';
import { api, type AIPlatform, type DepReport, type RepairJob, type RepairPlan } from '@/api';
import { aiInputsFor, aiPlatformsOf, aiTabId, aiTaskEnded, type AIWorkflow } from '@/lib/ai-page';
import { DependencyCheck } from '../ai/DependencyCheck';
import { MyWorkflows, type MyWorkflowRunAsk, type MyWorkflowRunState } from '../ai/MyWorkflows';
import { RepairPlanView } from '../ai/RepairPlanView';
import { SettingsGroup, SettingsPage, settingsError } from './ui';

const errorText = (why: unknown) => (why instanceof Error ? why.message : String(why));

export function WorkflowsSection({ projectId }: { projectId?: string }) {
  const t = useT();
  const hasProject = Boolean(projectId && projectId.trim());
  const [rows, setRows] = React.useState<AIWorkflow[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [warnings, setWarnings] = React.useState<readonly string[]>([]);
  const [report, setReport] = React.useState<DepReport | null>(null);
  const [plan, setPlan] = React.useState<RepairPlan | null>(null);
  const [job, setJob] = React.useState<RepairJob | null>(null);
  /** which workflow the report under the list is about (its name in the panel's own heading) */
  const [checking, setChecking] = React.useState<string | null>(null);
  const [runStates, setRunStates] = React.useState<Record<string, MyWorkflowRunState>>({});
  const activeRuns = React.useRef(new Map<string, { cancelled: boolean; taskIds: Set<string> }>());

  React.useEffect(() => {
    let alive = true;
    setReport(null); setPlan(null); setJob(null); setChecking(null); setError(null); setWarnings([]);
    if (!hasProject || !projectId) {
      /* never list another project's imported cards when none is open */
      setRows([]);
      return () => { alive = false; };
    }
    api.aiWorkflows(undefined, projectId).then((list) => { if (alive) setRows(list); }, (why) => {
      if (!alive) return;
      setRows([]);
      setError(errorText(why));
    });
    return () => { alive = false; };
  }, [projectId, hasProject]);

  /* stop polling (and cancel server tasks still running) when the project changes or this section unmounts */
  React.useEffect(() => {
    const held = activeRuns.current;
    return () => {
      for (const entry of held.values()) {
        entry.cancelled = true;
        for (const id of entry.taskIds) void api.aiCancelTask(id).catch(() => {});
      }
      held.clear();
      setRunStates({});
    };
  }, [projectId]);

  /* the imported ones only: a built-in card is the app's, not this project's to delete */
  const mine = React.useMemo(() => (hasProject ? (rows ?? []).filter((one) => one.custom ?? one.id.startsWith('custom:')) : []), [rows, hasProject]);

  const importWorkflow = async (body: { json: string; file: string }) => {
    if (!projectId || !hasProject) { setError(t('settings.workflows.needProject')); return; }
    setBusy(true); setError(null); setWarnings([]);
    try {
      const answer = await api.aiWorkflowImport({ json: body.json, projectId });
      setWarnings(answer.warnings ?? []);
      setRows((was) => [...(was ?? []), answer.workflow]);
    } catch (why) {
      setError(errorText(why));
    } finally { setBusy(false); }
  };

  const deleteWorkflow = async (workflow: AIWorkflow) => {
    if (!projectId || !hasProject) { setError(t('settings.workflows.needProject')); return; }
    setError(null);
    try {
      await api.aiWorkflowDelete(workflow.id, projectId);
      setRows((was) => (was ?? []).filter((one) => one.id !== workflow.id));
      if (checking === workflow.id) { setChecking(null); setReport(null); setPlan(null); setJob(null); }
    } catch (why) {
      setError(errorText(why));
    }
  };

  const checkDeps = async (workflow: AIWorkflow) => {
    if (!projectId || !hasProject) { setError(t('settings.workflows.needProject')); return; }
    setChecking(workflow.id);
    setBusy(true); setError(null); setPlan(null); setJob(null);
    try {
      /* an imported one carries its own json; one without is asked for by its id (repair.mjs reads its file) */
      setReport(await api.aiDepsInspect({ workflow: workflow.json ?? workflow.id, projectId }));
    } catch (why) {
      setReport(null);
      setError(errorText(why));
    } finally { setBusy(false); }
  };

  const runWorkflow = async (workflow: AIWorkflow, ask: MyWorkflowRunAsk) => {
    if (!projectId || !hasProject) { setError(t('settings.workflows.needProject')); return; }
    if (activeRuns.current.has(workflow.id)) return;
    const pid = projectId;
    const entry = { cancelled: false, taskIds: new Set<string>() };
    activeRuns.current.set(workflow.id, entry);
    const patchRun = (patch: Partial<MyWorkflowRunState>) => setRunStates((prev) => ({
      ...prev,
      [workflow.id]: { ...(prev[workflow.id] ?? { running: false }), ...patch },
    }));
    patchRun({ running: true, label: t('ai.mine.running'), paths: [], error: null });
    const inputs = aiInputsFor(workflow, ask.params, ask.prompt);
    const platform: AIPlatform = aiPlatformsOf(workflow).find((one) => one === 'local-comfyui') ?? 'local-comfyui';
    const tabId = aiTabId();
    try {
      const prepared = await api.aiPrepare(workflow.id, { projectId: pid, tabId, platform, inputs, refs: ask.refs });
      if (entry.cancelled) {
        await api.aiCancelPrepare(workflow.id, { token: prepared.token, projectId: pid, tabId }).catch(() => {});
        return;
      }
      const made = await api.aiGenerate({ token: prepared.token, projectId: pid, tabId, workflowId: workflow.id, platform, inputs, refs: ask.refs });
      const taskIds = made.taskIds?.length ? made.taskIds : [made.taskId];
      for (const id of taskIds) entry.taskIds.add(id);
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (entry.cancelled) return;
        const tasks = await Promise.all(taskIds.map((id) => api.aiTask(id)));
        if (entry.cancelled) return;
        const open = tasks.filter((one) => !aiTaskEnded(one));
        if (open.length) {
          const label = open.map((one) => `${one.state}${one.stage ? ` · ${one.stage}` : ''}${one.progress != null ? ` ${Math.round(one.progress)}%` : ''}`).join(' · ');
          patchRun({ running: true, label });
          continue;
        }
        const paths = [...new Set(tasks.flatMap((one) => (one.state === 'done' ? one.resultPaths ?? [] : [])))];
        const errors = tasks.filter((one) => one.state !== 'done').map((one) => one.error || one.state);
        patchRun({ running: false, paths, error: errors.length ? errors.join('；') : null });
        return;
      }
    } catch (why) {
      if (!entry.cancelled) patchRun({ running: false, paths: [], error: errorText(why) });
    } finally {
      if (activeRuns.current.get(workflow.id) === entry) activeRuns.current.delete(workflow.id);
    }
  };

  const cancelRun = (workflow: AIWorkflow) => {
    const entry = activeRuns.current.get(workflow.id);
    if (entry) {
      entry.cancelled = true;
      for (const id of entry.taskIds) void api.aiCancelTask(id).catch(() => {});
    }
    activeRuns.current.delete(workflow.id);
    setRunStates((prev) => ({ ...prev, [workflow.id]: { running: false, label: t('ai.mine.cancelled'), error: null } }));
  };

  const refreshIndex = async () => {
    setBusy(true); setError(null);
    try { await api.aiDepsRefreshIndex(); } catch (why) { setError(errorText(why)); } finally { setBusy(false); }
  };

  const makePlan = async () => {
    if (!report || !hasProject) return;
    setBusy(true); setError(null);
    try { setPlan(await api.aiDepsRepairPlan({ report })); } catch (why) { setError(errorText(why)); } finally { setBusy(false); }
  };

  const runRepair = async () => {
    if (!plan || !hasProject) return;
    setBusy(true); setError(null);
    try {
      const asked = await api.aiDepsRepairExecute({ planId: plan.planId, confirm: true });
      setJob(await api.aiDepsRepairJob(asked.jobId));
    } catch (why) { setError(errorText(why)); } finally { setBusy(false); }
  };

  return (
    <SettingsPage note={t('settings.workflows.note')}>
      <SettingsGroup title={t('settings.workflows.mine')} footnote={t('settings.workflows.mineHint')}>
        {!hasProject ? (
          <p role="status" data-workflows-need-project="" className="rounded-[8px] border border-[var(--border)] bg-[var(--bg-field)] px-3 py-2 text-[13px] leading-relaxed text-[var(--text-muted)]">
            {t('settings.workflows.needProject')}
          </p>
        ) : null}
        {error ? <p className={settingsError}>{error}</p> : null}
        <MyWorkflows
          workflows={mine}
          onImport={(body) => void importWorkflow(body)}
          onDelete={(workflow) => void deleteWorkflow(workflow)}
          onCheck={(workflow) => void checkDeps(workflow)}
          busy={busy}
          error={null}
          warnings={warnings}
          canEdit={hasProject}
          projectId={projectId}
          runs={runStates}
          onRun={(workflow, ask) => void runWorkflow(workflow, ask)}
          onCancelRun={cancelRun}
        />
        {checking ? (
          <DependencyCheck
            report={report}
            loading={busy}
            error={null}
            busy={busy}
            onRefresh={() => void refreshIndex()}
            onPlan={() => void makePlan()}
          />
        ) : null}
        {plan ? <RepairPlanView plan={plan} job={job} busy={busy} error={null} onExecute={() => void runRepair()} /> : null}
      </SettingsGroup>
    </SettingsPage>
  );
}
