/**
 * The FX badge on a timeline clip's info strip. Three states come straight from badge-state; hovering (or focusing)
 * previews the five-group popover, while a left click opens the clip's effect controls in the inspector straight away,
 * and the Menu key opens the shortcut menu. While a clip is dragged or its volume is being adjusted, the badge is
 * inert so it cannot steal the gesture.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { Popover } from '../Popover';
import { badgeInfoOf, badgeStateOf, type FxBadgeItem } from '@/lib/effects/badge-state.ts';
import type { EffectChain } from '@/lib/effects/model.ts';
import { FxBadgePopover } from './FxBadgePopover';

export function FxBadge({
  clip, chain, suppressed = false, compact = false, context, onNavigate, onOpenControls, onMenu,
}: {
  /** The document clip (src, style, box, volume, overrides, fx), read from film.html. */
  clip: Readonly<Record<string, unknown>>;
  chain: EffectChain;
  suppressed?: boolean;
  compact?: boolean;
  context?: { hasSourceEffect?: boolean };
  onNavigate?: (item: FxBadgeItem) => void;
  /** Left click: reveal this clip's effect controls at once (the hover card stays a preview only). */
  onOpenControls?: () => void;
  onMenu?: (event: React.MouseEvent) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const closeAt = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const info = React.useMemo(() => badgeInfoOf(clip, chain, context), [clip, chain, context]);
  const state = badgeStateOf(chain, context);
  const cancelClose = React.useCallback(() => {
    if (closeAt.current) { clearTimeout(closeAt.current); closeAt.current = null; }
  }, []);
  const scheduleClose = React.useCallback(() => {
    cancelClose();
    closeAt.current = setTimeout(() => setOpen(false), 180);
  }, [cancelClose]);
  React.useEffect(() => cancelClose, [cancelClose]);
  React.useEffect(() => { if (suppressed) { cancelClose(); setOpen(false); } }, [suppressed, cancelClose]);

  const label = state === 'source'
    ? t('effects.badge.source').replace('{count}', String(info.enabledCount))
    : state === 'active'
      ? t('effects.badge.active').replace('{count}', String(info.enabledCount))
      : t('effects.badge.none');

  const button = (
    <button
      type="button"
      data-fx-badge={state}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      onPointerEnter={() => { if (!suppressed) { cancelClose(); setOpen(true); } }}
      onPointerLeave={scheduleClose}
      onFocus={() => { if (!suppressed) setOpen(true); }}
      onClick={(event) => {
        event.stopPropagation();
        if (suppressed) return;
        /* a click is "edit these effects", not "show me the list": close the hover card and go to the controls */
        setOpen(false);
        onOpenControls?.();
      }}
      onBlur={scheduleClose}
      onKeyDown={(event) => {
        if (event.key === 'Menu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
          onMenu?.({
            clientX: rect.right,
            clientY: rect.bottom,
            preventDefault: () => undefined,
            stopPropagation: () => undefined,
          } as React.MouseEvent);
        } else if (event.key === 'Escape') {
          setOpen(false);
        }
      }}
      onContextMenu={(event) => onMenu?.(event)}
      className={`pointer-events-auto relative z-20 ml-auto flex h-[14px] shrink-0 items-center justify-center rounded-[3px] px-[3px] text-[8.5px] font-bold leading-none tracking-tight ${compact ? 'w-[12px] px-0' : ''} ${
        state === 'none' ? 'border border-white/35 bg-black/30 text-white/55'
          : 'bg-white text-[#161616] shadow-sm'
      } ${state === 'source' ? 'after:absolute after:inset-x-0 after:-bottom-[1px] after:h-[2px] after:bg-[var(--accent)]' : ''}`}
    >
      FX
    </button>
  );

  return (
    <Popover open={open && !suppressed} onOpenChange={setOpen} placement="auto" align="end" layer={10020}
      trigger={button}>
      <FxBadgePopover info={info}
        onPick={(item) => { setOpen(false); onNavigate?.(item); }}
        onPointerEnter={cancelClose}
        onPointerLeave={scheduleClose} />
    </Popover>
  );
}
