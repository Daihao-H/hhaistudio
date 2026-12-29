import * as React from 'react';
import { fetchLocalProgress } from '../lib/local-models';

/**
 * 一条真进度：出图、出视频、出歌、音效、配音、超分共用同一个样子。
 *
 * 原则跟 MossImagePanel 一致：**只有引擎真给了百分比才画百分比**，其余阶段画流动条（不确定进度），
 * 而不是按秒数编一个越走越慢的假数字。`note` 是引擎自己说的话（「正在加载模型」「已生成 3.5 / 10 s」）。
 */
export interface GenProgressProps {
  /** 0–100 的真实百分比；null 表示引擎没报（流动条） */
  pct: number | null;
  /** 阶段文案；空串时显示 fallback */
  note?: string;
  /** 已用秒数；null 不显示 */
  seconds?: number | null;
  fallback?: string;
  /** 右侧的取消按钮（有就画） */
  onCancel?: () => void;
  cancelLabel?: string;
  className?: string;
}

export function GenProgress({ pct, note, seconds, fallback, onCancel, cancelLabel, className }: GenProgressProps) {
  const shown = typeof pct === 'number' && Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : null;
  const text = note && note.trim() ? note.trim() : fallback ?? '';
  return (
    <div className={['mt-1.5', className ?? ''].join(' ').trim()} data-gen-progress="">
      <div className="flex items-center gap-2">
        <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
          {typeof seconds === 'number' && Number.isFinite(seconds) ? `${Math.max(0, Math.floor(seconds))} s` : ''}
          {shown === null ? '' : ` · ${Math.round(shown)}%`}
        </span>
        {onCancel ? (
          <button type="button" onClick={onCancel} className="ml-auto text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]">
            {cancelLabel ?? '取消'}
          </button>
        ) : null}
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--border)]" role="progressbar"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown === null ? undefined : Math.round(shown)}>
        {shown === null
          ? <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--primary)]" />
          : <div className="h-full bg-[var(--primary)] transition-[width] duration-300" style={{ width: `${shown}%` }} />}
      </div>
      {text ? <p className="mt-1 truncate text-[11px] text-[var(--text-faint)]" title={text}>{text}</p> : null}
    </div>
  );
}

/**
 * 跑一次生成时每隔 `ms` 毫秒读一次真进度（`/api/local-models/transcribe-progress/<taskId>`）。
 * 任务没登记/网络抖动都当作「这一轮没有新进度」；`active` 变 false 就停表。
 */
export function useGenerationProgress(taskId: string | null, active: boolean, ms = 1000) {
  const [progress, setProgress] = React.useState<{ pct: number; note: string } | null>(null);
  React.useEffect(() => {
    if (!taskId || !active) return undefined;
    let stopped = false;
    const tick = () => {
      void fetchLocalProgress(taskId).then((one) => {
        if (stopped || !one) return;
        setProgress({ pct: one.pct, note: one.note ?? '' });
      }).catch(() => { /* 下一轮再问 */ });
    };
    tick();
    const timer = setInterval(tick, ms);
    return () => { stopped = true; clearInterval(timer); };
  }, [taskId, active, ms]);
  return progress;
}
