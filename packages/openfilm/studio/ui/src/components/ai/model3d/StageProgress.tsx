/** 分阶段进度：一条百分比条 + 当前阶段与已用时间；阶段文案全部走 i18n。 */
import React from 'react';
import type { Model3DTaskKind, Model3DTaskState } from '@/api';
import { useT } from '@/i18n';
import { formatElapsed, stageKey, stagesOf } from '@/lib/model3d';

export function StageProgress({ task }: { task: Model3DTaskState }) {
  const t = useT();
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (task.state !== 'running') return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [task.state]);

  const stages: readonly string[] = stagesOf(task.kind as Model3DTaskKind);
  const ended = task.endedAt ?? now;
  const percent = Math.max(0, Math.min(100, Math.round(task.percent)));
  return (
    <div className="flex flex-col gap-1" data-model3d-progress={task.id} data-model3d-stage={task.stage}>
      <div className="flex items-center gap-2 text-[11.5px]">
        <span className="min-w-0 flex-1 truncate font-medium text-[var(--text)]">
          {task.state === 'running' ? t(stageKey(task.kind, task.stage)) : task.state === 'done' ? t('model3d.stage.done') : task.state === 'cancelled' ? t('model3d.cancelled') : t(`model3d.err.${task.errorCode ?? 'unknown'}`)}
        </span>
        <span className="shrink-0 tabular-nums text-[var(--text-muted)]">{percent}%</span>
        <span className="shrink-0 tabular-nums text-[var(--text-faint)]">
          {t('model3d.elapsed').replace('{time}', formatElapsed(ended - task.startedAt))}
        </span>
      </div>
      <div className="h-[4px] overflow-hidden rounded-full bg-[var(--bg-hover)]">
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="flex gap-1">
        {stages.map((stage) => {
          const at = stages.indexOf(stage);
          const current = stages.indexOf(task.stage);
          const done = task.state === 'done' || (current >= 0 && at < current);
          const live = task.state === 'running' && at === current;
          return (
            <span
              key={stage}
              title={t(stageKey(task.kind, stage))}
              className={`h-[2px] flex-1 rounded-full ${done ? 'bg-[var(--accent)]' : live ? 'bg-[var(--accent)]/60' : 'bg-[var(--border)]'}`}
            />
          );
        })}
      </div>
    </div>
  );
}
