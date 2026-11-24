/**
 * The badge's hover card. Every row comes from badge-state (which in turn reads the registry); this component only
 * draws the five groups and reports a click so ProjectView can select the clip and reveal the right inspector tab.
 */
import { useT } from '@/i18n';
import type { FxBadgeInfo, FxBadgeItem, FxBadgeSection } from '@/lib/effects/badge-state.ts';

const GROUP_KEY: Record<FxBadgeSection, string> = {
  'video-fixed': 'effects.badge.group.videoFixed',
  'video-standard': 'effects.badge.group.videoStandard',
  'audio-fixed': 'effects.badge.group.audioFixed',
  'audio-standard': 'effects.badge.group.audioStandard',
  source: 'effects.badge.group.source',
};

export function FxBadgePopover({
  info, onPick, onPointerEnter, onPointerLeave,
}: {
  info: FxBadgeInfo;
  onPick?: (item: FxBadgeItem) => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}) {
  const t = useT();
  return (
    <div
      data-fx-popover=""
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className="w-[224px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-panel)] p-1.5 text-[var(--text)] shadow-xl"
    >
      {info.groups.map((group) => (
        <div key={group.section} className="mb-1 last:mb-0">
          <div className="flex h-5 items-center justify-between px-1 text-[9.5px] font-semibold uppercase tracking-wide text-[var(--text-faint)]">
            <span className="truncate">{t(GROUP_KEY[group.section])}</span>
            <span className="tabular-nums">{group.items.length}</span>
          </div>
          {group.items.length ? group.items.map((item) => (
            <button key={`${group.section}:${item.id}`} type="button" onClick={() => onPick?.(item)}
              aria-label={t(item.labelKey)} aria-pressed={item.enabled}
              className={`flex w-full items-center gap-1.5 rounded-[4px] px-1.5 py-1 text-left text-[11px] hover:bg-[var(--bg-hover)] ${item.enabled ? 'text-[var(--text)]' : 'text-[var(--text-muted)] line-through'}`}>
              <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${item.enabled ? 'bg-[var(--accent)]' : 'bg-[var(--text-faint)]'}`} />
              <span className="min-w-0 flex-1 truncate">{t(item.labelKey)}</span>
              {!item.enabled ? <span className="shrink-0 text-[9px] text-[var(--text-faint)]">{t('effects.badge.disabled')}</span> : null}
            </button>
          )) : <div className="px-1.5 pb-0.5 text-[10px] text-[var(--text-faint)]">—</div>}
        </div>
      ))}
    </div>
  );
}
