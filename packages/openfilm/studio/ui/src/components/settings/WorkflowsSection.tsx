/**
 * The ComfyUI workflows a project can run (was the AI page's own column, now a settings section).
 *
 * The AI page is gone (its cards are on the canvas as nodes now), but the workflows themselves are still the thing
 * the canvas nodes, the upscale cards and the 3D section run — so importing one, deleting it and checking what it
 * needs of this computer live here, next to the models the check looks for.
 *
 * Everything is the server's (`studio/server/ai/workflows.mjs`, `ai/repair.mjs`): this panel only asks and shows.
 */
import React from 'react';
import { useT } from '@/i18n';
import { api, type DepReport, type RepairJob, type RepairPlan } from '@/api';
import type { AIWorkflow } from '@/lib/ai-page';
import { DependencyCheck } from '../ai/DependencyCheck';
import { MyWorkflows } from '../ai/MyWorkflows';
import { RepairPlanView } from '../ai/RepairPlanView';
import { SettingsGroup, SettingsPage, settingsError } from './ui';

const errorText = (why: unknown) => (why instanceof Error ? why.message : String(why));

export function WorkflowsSection({ projectId }: { projectId?: string }) {
  const t = useT();
  const [rows, setRows] = React.useState<AIWorkflow[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [warnings, setWarnings] = React.useState<readonly string[]>([]);
  const [report, setReport] = React.useState<DepReport | null>(null);
  const [plan, setPlan] = React.useState<RepairPlan | null>(null);
  const [job, setJob] = React.useState<RepairJob | null>(null);
  /** which workflow the report under the list is about (its name in the panel's own heading) */
  const [checking, setChecking] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    api.aiWorkflows(undefined, projectId).then((list) => { if (alive) setRows(list); }, (why) => {
      if (!alive) return;
      setRows([]);
      setError(errorText(why));
    });
    return () => { alive = false; };
  }, [projectId]);

  /* the imported ones only: a built-in card is the app's, not this project's to delete */
  const mine = React.useMemo(() => (rows ?? []).filter((one) => one.custom ?? one.id.startsWith('custom:')), [rows]);

  const importWorkflow = async (body: { json: string; file: string }) => {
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
    setChecking(workflow.id);
    setBusy(true); setError(null); setPlan(null); setJob(null);
    try {
      /* an imported one carries its own json; one without is asked for by its id */
      setReport(await api.aiDepsInspect({ workflow: workflow.json ?? workflow.id, projectId: projectId ?? '' }));
    } catch (why) {
      setReport(null);
      setError(errorText(why));
    } finally { setBusy(false); }
  };

  const refreshIndex = async () => {
    setBusy(true); setError(null);
    try { await api.aiDepsRefreshIndex(); } catch (why) { setError(errorText(why)); } finally { setBusy(false); }
  };

  const makePlan = async () => {
    if (!report) return;
    setBusy(true); setError(null);
    try { setPlan(await api.aiDepsRepairPlan({ report })); } catch (why) { setError(errorText(why)); } finally { setBusy(false); }
  };

  const runRepair = async () => {
    if (!plan) return;
    setBusy(true); setError(null);
    try {
      const asked = await api.aiDepsRepairExecute({ planId: plan.planId, confirm: true });
      setJob(await api.aiDepsRepairJob(asked.jobId));
    } catch (why) { setError(errorText(why)); } finally { setBusy(false); }
  };

  return (
    <SettingsPage note={t('settings.workflows.note')}>
      <SettingsGroup title={t('settings.workflows.mine')} footnote={t('settings.workflows.mineHint')}>
        {error ? <p className={settingsError}>{error}</p> : null}
        <MyWorkflows
          workflows={mine}
          onImport={(body) => void importWorkflow(body)}
          onDelete={(workflow) => void deleteWorkflow(workflow)}
          onCheck={(workflow) => void checkDeps(workflow)}
          busy={busy}
          error={null}
          warnings={warnings}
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
