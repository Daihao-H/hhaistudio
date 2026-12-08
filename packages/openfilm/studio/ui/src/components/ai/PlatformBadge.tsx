/**
 * The platform a card runs on (C09): the ComfyUI beside Studio, a mirror of it, or a cloud runner of the same
 * workflow. The badge says which one it is and lets another be chosen; a card that cannot run somewhere does not
 * offer it. One ComfyUI serves every card (方案一 组 C): only the platform changes, never the launcher.
 */
import React from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '@/i18n';
import type { Platform } from '@/lib/ai-page';

export function PlatformBadge({
  platform,
  platforms,
  onChange,
  disabled = false,
  className = '',
}: {
  /** the platform the run is on now */
  platform: Platform;
  /** the platforms this card may run on */
  platforms: readonly Platform[];
  onChange: (next: Platform) => void;
  disabled?: boolean;
  className?: string;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  /* a click outside closes the list: the badge is a small thing, it should not stay open over the cards */
  React.useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', key); };
  }, [open]);
  const others = platforms.filter((one) => one !== platform);
  return (
    <div ref={root} className={`relative ${className}`} data-ai-platform={platform}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup={others.length ? 'listbox' : undefined}
        aria-expanded={others.length ? open : undefined}
        onClick={() => others.length && setOpen((was) => !was)}
        title={t(`ai.platforms.${platform}`)}
        className="flex h-[22px] max-w-full items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-field)] px-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50"
      >
        <span className="truncate">{t(`ai.platforms.${platform}`)}</span>
        {others.length ? <ChevronDown size={12} className="shrink-0" /> : null}
      </button>
      {open && others.length ? (
        <div
          role="listbox"
          data-ai-platform-menu=""
          className="absolute left-0 top-[26px] z-30 min-w-[150px] overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-raised)] py-1 shadow-[var(--shadow-lg)]"
        >
          {others.map((one) => (
            <button
              key={one}
              type="button"
              role="option"
              aria-selected={one === platform}
              onClick={() => { setOpen(false); onChange(one); }}
              className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
            >
              <span className="truncate">{t(`ai.platforms.${one}`)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
