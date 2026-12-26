/**
 * The drops that waited for the agent's turn: a bar at the corner of the timeline says how many, and the panel it opens
 * says which, where they will go, and why one of them cannot. The person applies them in order (one edit) or drops them.
 */
import { type AgentCollabKey } from '@/lib/agent-collab-text';
import type { StageProblem, StagedItem } from '@/lib/staging-queue';

const PROBLEM_KEY: Record<StageProblem, AgentCollabKey> = {
  external: 'queueExternal',
  'not-clip': 'queueNotClip',
  'missing-media': 'queueMissingMedia',
  'missing-track': 'queueMissingTrack',
  'locked-track': 'queueLockedTrack',
  'bad-time': 'queueBadTime',
};

function clock(ms: number): string {
  const whole = Math.max(0, Math.round(ms));
  const minutes = Math.floor(whole / 60000);
  const seconds = Math.floor((whole % 60000) / 1000);
  const tenths = Math.floor((whole % 1000) / 100);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

export interface StagingQueueProps {
  items: StagedItem[];
  problems: Map<string, StageProblem>;
  text: (key: AgentCollabKey) => string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** No ids: the whole queue. */
  onApply: (ids?: string[]) => void;
  /** No ids: the whole queue. */
  onDiscard: (ids?: string[]) => void;
}

export function StagingQueue({ items, problems, text, open, onOpenChange, onApply, onDiscard }: StagingQueueProps) {
  if (!items.length) return null;
  return (
    <div className="pointer-events-auto absolute bottom-2 left-2 z-40" data-staging-queue>
      <button type="button" data-staging-queue-toggle onClick={() => onOpenChange(!open)}
        className="flex items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1 text-[11px] text-[var(--text)] shadow-sm hover:bg-[var(--bg-hover)]">
        <span className="inline-block size-1.5 rounded-full bg-sky-500" />
        <span className="font-medium">{text('queueTitle')}</span>
        <span className="tabular-nums opacity-60">×{items.length}</span>
      </button>
      {open ? (
        <div className="mt-1 w-80 rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] p-2 text-xs text-[var(--text)] shadow-lg" data-staging-queue-panel>
          <div className="mb-1 text-[11px] opacity-60">{text('queueHint')}</div>
          <ol className="max-h-48 overflow-auto">
            {items.map((item) => {
              const problem = problems.get(item.id);
              return (
                <li key={item.id} className="flex items-center gap-2 py-0.5" data-staging-item={item.path}>
                  <span className="min-w-0 flex-1 truncate" title={item.path}>{item.name}</span>
                  <span className="shrink-0 tabular-nums opacity-60">{clock(item.atMs)}</span>
                  {problem ? <span className="shrink-0 text-red-500" data-staging-problem={problem}>{text(PROBLEM_KEY[problem])}</span> : null}
                  <button type="button" className="shrink-0 rounded-[6px] px-1 hover:bg-[var(--bg-hover)]" onClick={() => onApply([item.id])}>{text('queueApplyOne')}</button>
                  <button type="button" className="shrink-0 rounded-[6px] px-1 opacity-60 hover:bg-[var(--bg-hover)]" onClick={() => onDiscard([item.id])}>{text('queueDiscard')}</button>
                </li>
              );
            })}
          </ol>
          <div className="mt-2 flex items-center justify-end gap-2">
            <button type="button" className="rounded-[6px] px-2 py-0.5 opacity-70 hover:bg-[var(--bg-hover)]" onClick={() => onDiscard()}>{text('queueDiscardAll')}</button>
            <button type="button" className="rounded-[6px] bg-sky-600 px-2 py-0.5 text-white hover:bg-sky-500" onClick={() => onApply()}>{text('queueApplyAll')}</button>
            <button type="button" className="rounded-[6px] px-2 py-0.5 opacity-60 hover:bg-[var(--bg-hover)]" onClick={() => onOpenChange(false)}>{text('queueClose')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
