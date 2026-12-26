/**
 * What 内容解析 and AI 分镜 raise while the work behind them is not built (SPEC §4.1, §4.5).
 *
 * It says so rather than opening nothing: a button that stays pressed with no panel beside it reads as a bug,
 * and Escape would then close a layer nobody can see.
 */
import { useT } from '@/i18n';
import type { ToolbarDrawer } from '../../lib/audio-node/audio-toolbar-store.ts';

export interface NotWiredDrawerProps {
  drawer: ToolbarDrawer;
  onClose(): void;
}

export function NotWiredDrawer({ drawer, onClose }: NotWiredDrawerProps) {
  const t = useT();
  const words = t(`audioNode.action.${drawer}`);
  return (
    <aside
      role="dialog"
      aria-label={words}
      data-audio-node-drawer-panel=""
      className="flex h-full w-[360px] flex-col border-l border-[var(--border)] bg-[var(--bg-raised)] p-4"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <h2 className="text-[13px] font-medium text-[var(--text)]">{words}</h2>
      <p role="status" className="mt-3 rounded-[6px] bg-[var(--warn)]/10 px-2 py-1.5 text-[12px] text-[var(--warn)]">
        {t('audioNode.notWired')}
      </p>
      <div className="mt-auto flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="rounded-[6px] px-2 py-1 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
        >
          {t('audioNode.close')}
        </button>
      </div>
    </aside>
  );
}
