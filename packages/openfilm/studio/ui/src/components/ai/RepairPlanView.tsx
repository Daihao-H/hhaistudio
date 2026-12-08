/**
 * 补齐计划（C23，方案一 组 D）：体检之后该做哪几步。
 *
 * 计划的每一步是服务端的（studio/server/ai/repair.mjs 的 POST /api/ai/deps/repair-plan）：
 * 本机有的相似模型排在下载前面（免下载），python 包那一步**只显示不执行**。
 * 「执行」这一下服务端只做它能安全做的（把本机已有的模型绑过去），其余把命令给出来 ——
 * 这一点在页面上写明白，不假装一键就装好了。
 */
import { CheckCircle2, CircleDashed, Play, TriangleAlert } from 'lucide-react';
import { useT } from '@/i18n';
import type { RepairJob, RepairPlan, RepairStep } from '@/api';

const STEP_KEY: Record<RepairStep['kind'], string> = {
  'install-node': 'ai.deps.step.installNode',
  'pip-requirements': 'ai.deps.step.pip',
  'bind-local-model': 'ai.deps.step.bind',
  'download-model': 'ai.deps.step.download',
  'restart-comfy': 'ai.deps.step.restart',
};

export function RepairPlanView({
  plan,
  job = null,
  onExecute,
  busy = false,
  error = null,
}: {
  plan: RepairPlan | null;
  /** how the repair went (after it was asked for) */
  job?: RepairJob | null;
  /** do it: the server asks to be confirmed first */
  onExecute?: () => void;
  busy?: boolean;
  error?: string | null;
}) {
  const t = useT();
  if (!plan) {
    return error ? <p className="text-[11.5px] text-[var(--err)]" data-ai-repair-error="">{error}</p> : null;
  }
  const detail = (step: RepairStep): string => {
    if (step.kind === 'install-node') return `${step.repo}（${step.name}）`;
    if (step.kind === 'pip-requirements') return `pip install ${step.file}`;
    if (step.kind === 'bind-local-model') return `${step.from} → ${step.to}`;
    if (step.kind === 'download-model') return `${step.url} → ${step.dest}`;
    return t('ai.deps.step.restartHint');
  };
  return (
    <div className="flex flex-col gap-1.5" data-ai-repair="">
      <ul className="flex flex-col gap-1">
        {plan.steps.map((step, at) => (
          <li key={`${at}-${step.kind}`} className="rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2" data-ai-repair-step={step.kind}>
            <div className="flex items-center gap-1.5">
              <CircleDashed size={12} className="shrink-0 text-[var(--text-faint)]" />
              <span className="text-[11.5px] font-semibold text-[var(--text)]">{t(STEP_KEY[step.kind])}</span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]" title={detail(step)}>{detail(step)}</p>
          </li>
        ))}
      </ul>
      {plan.warnings.length ? (
        <ul className="flex flex-col gap-0.5 text-[11.5px] text-[var(--text-muted)]" data-ai-repair-warnings="">
          {plan.warnings.map((one, at) => (
            <li key={`${at}-${one}`} className="flex items-start gap-1">
              <TriangleAlert size={12} className="mt-0.5 shrink-0 text-[var(--warn)]" />
              <span className="min-w-0">{one}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {onExecute ? (
        <button
          type="button"
          onClick={onExecute}
          disabled={busy}
          data-ai-repair-execute=""
          className="flex h-[26px] self-start items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-2 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
        >
          <Play size={12} />
          {busy ? t('ai.deps.doing') : t('ai.deps.execute')}
        </button>
      ) : null}
      {job ? (
        <div className="flex flex-col gap-0.5" data-ai-repair-job={job.state}>
          {job.steps.map((one, at) => (
            <div key={`${at}-${one.kind}`} className="flex items-start gap-1 text-[11.5px] text-[var(--text-muted)]">
              <CheckCircle2 size={12} className={one.state === 'done' ? 'mt-0.5 shrink-0 text-[var(--ok)]' : 'mt-0.5 shrink-0 text-[var(--text-faint)]'} />
              <span className="min-w-0">{one.detail}</span>
            </div>
          ))}
        </div>
      ) : null}
      {error ? <p className="text-[11.5px] text-[var(--err)]" data-ai-repair-error="">{error}</p> : null}
    </div>
  );
}
