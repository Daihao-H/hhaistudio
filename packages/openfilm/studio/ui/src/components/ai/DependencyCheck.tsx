/**
 * 依赖体检（C22，方案一 组 D）：导入的工作流要用哪些节点与模型，这台机器上有没有。
 *
 * 三栏：缺哪些插件 / 缺哪些模型 / 本机有没有能顶上的模型（免下载）。
 * 报告是服务端的答案（studio/server/ai/repair.mjs 的 POST /api/ai/deps/inspect）：
 * 这里只把它画出来，并把「刷新节点索引」「做补齐计划」两个动作递出去。
 *
 * **诚实**：没有配索引来源时，服务端说的是「离线：仅比对本机已装节点」—— 这里照它说的显示，
 * 不假装查过全世界的节点。网盘地址也是服务端给的（`netdiskUrl`），不在这个文件里写死。
 */
import React from 'react';
import { AlertTriangle, RefreshCw, Wrench } from 'lucide-react';
import { useT } from '@/i18n';
import type { DepReport } from '@/api';

export function DependencyCheck({
  report,
  loading = false,
  error = null,
  onRefresh,
  onPlan,
  busy = false,
}: {
  /** the report as the server answered it; null: not asked yet */
  report: DepReport | null;
  loading?: boolean;
  error?: string | null;
  /** ask the index sources again */
  onRefresh?: () => void;
  /** make the plan that puts it right */
  onPlan?: () => void;
  busy?: boolean;
}) {
  const t = useT();
  if (!report) {
    return (
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-2.5 text-[11.5px] text-[var(--text-muted)]" data-ai-deps="empty">
        {loading ? t('ai.deps.checking') : (error ?? t('ai.deps.notYet'))}
      </div>
    );
  }
  const similar = report.missingModels.filter((one) => one.localSimilar);
  const notice = report.noticeCode === 'offline' ? t('ai.deps.offline') : report.notice;
  const column = (title: string, body: React.ReactNode, count: number) => (
    <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2" data-ai-deps-column={title}>
      <div className="mb-1 flex items-center justify-between gap-1">
        <span className="truncate text-[11.5px] font-semibold text-[var(--text)]">{title}</span>
        <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{count}</span>
      </div>
      {body}
    </div>
  );
  const list = (items: string[]) => (
    items.length
      ? (
        <ul className="flex flex-col gap-0.5">
          {items.map((one, at) => <li key={`${at}-${one}`} className="truncate text-[11.5px] text-[var(--text-muted)]" title={one}>· {one}</li>)}
        </ul>
      )
      : <p className="text-[11.5px] text-[var(--text-faint)]">{t('ai.deps.nothing')}</p>
  );
  return (
    <div className="flex flex-col gap-2" data-ai-deps="">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text)]">
          <Wrench size={12} />
          {t('ai.deps.title')}
        </span>
        {onRefresh ? (
          <button
            type="button"
            onClick={onRefresh}
            disabled={busy}
            data-ai-deps-refresh=""
            className="flex h-[24px] items-center gap-1 rounded-md border border-[var(--border)] px-1.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50"
          >
            <RefreshCw size={11} />
            {busy ? t('ai.deps.refreshing') : t('ai.deps.refresh')}
          </button>
        ) : null}
      </div>
      {notice ? (
        <p className="flex items-start gap-1 text-[11.5px] text-[var(--text-muted)]" data-ai-deps-notice="">
          <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[var(--warn)]" />
          {notice}
        </p>
      ) : null}
      {error ? <p className="text-[11.5px] text-[var(--err)]" data-ai-deps-error="">{error}</p> : null}
      <div className="grid grid-cols-3 gap-1.5">
        {column(t('ai.deps.nodes'), list(report.missingNodes.map((one) => (one.repo ? `${one.name} — ${one.repo}` : one.name))), report.missingNodes.length)}
        {column(t('ai.deps.models'), list(report.missingModels.map((one) => one.fileName)), report.missingModels.length)}
        {column(t('ai.deps.similar'), list(similar.map((one) => `${one.fileName} — ${one.localSimilar?.name ?? ''}`)), similar.length)}
      </div>
      {report.unsupportedApiNodes.length ? (
        <p className="text-[11.5px] text-[var(--text-muted)]" data-ai-deps-unsupported="">
          {t('ai.deps.unsupported')}：{report.unsupportedApiNodes.join('、')}
        </p>
      ) : null}
      {onPlan ? (
        <button
          type="button"
          onClick={onPlan}
          disabled={busy}
          data-ai-deps-plan=""
          className="h-[26px] self-start rounded-lg border border-[var(--border-strong)] px-2 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
        >
          {busy ? t('ai.deps.planning') : t('ai.deps.plan')}
        </button>
      ) : null}
    </div>
  );
}
