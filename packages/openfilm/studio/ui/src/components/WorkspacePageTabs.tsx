/** The workspace pages as a top-bar tab list, in the order the caller wants. The Edit / Audio / Deliver entries were
 * moved into the layout menu (their three editing structures); the top bar now keeps the Canvas and AI switches. */
import React from 'react';
import { Scissors, Send, Sparkles, Volume2, Workflow } from 'lucide-react';
import { useT } from '@/i18n';
import { WORKSPACE_PAGES, pageProfile, type WorkspacePage } from '@/lib/workspace-pages';

const ICONS: Record<WorkspacePage, React.ComponentType<{ size?: number; className?: string }>> = {
  canvas: Workflow, edit: Scissors, audio: Volume2, deliver: Send, ai: Sparkles,
};

export function WorkspacePageTabs({ page, onSelect, disabled = false, className = '', pages = WORKSPACE_PAGES }: {
  page: WorkspacePage; onSelect: (page: WorkspacePage) => void; disabled?: boolean; className?: string;
  /** Which pages appear here. Empty means nothing to draw (an empty tab list is a hole in the bar). */
  pages?: readonly WorkspacePage[];
}) {
  const t = useT();
  const root = React.useRef<HTMLDivElement>(null);
  const choose = (next: WorkspacePage) => { if (!disabled && pageProfile(next).enabled) onSelect(next); };
  const key = (event: React.KeyboardEvent<HTMLButtonElement>, current: WorkspacePage) => {
    const index = pages.indexOf(current);
    const next = event.key === 'ArrowRight' ? pages[(index + 1) % pages.length]
      : event.key === 'ArrowLeft' ? pages[(index - 1 + pages.length) % pages.length]
      : event.key === 'Home' ? pages[0]
      : event.key === 'End' ? pages[pages.length - 1] : null;
    if (!next) return;
    event.preventDefault(); event.stopPropagation();
    root.current?.querySelector<HTMLButtonElement>(`[data-workspace-page-tab="${next}"]`)?.focus();
    choose(next);
  };
  if (!pages.length) return null;
  return <div ref={root} role="tablist" aria-label={t('workspacePages.title')} data-workspace-page={page}
    className={`flex h-[32px] min-w-0 items-center gap-1 overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-1 py-[3px] ${className}`}>
    {pages.map((id) => {
      const active = id === page, profile = pageProfile(id), Icon = ICONS[id];
      const unavailable = disabled || !profile.enabled;
      return <button key={id} type="button" role="tab" data-workspace-page-tab={id} data-page-disabled={!profile.enabled || undefined}
        data-work-mode={id === 'canvas' || id === 'edit' ? id : undefined}
        aria-selected={active} aria-disabled={!profile.enabled || undefined} disabled={disabled} tabIndex={active ? 0 : -1}
        title={t(`workspacePages.${id}Tip`)} aria-label={t(`workspacePages.${id}`)}
        onClick={() => choose(id)} onKeyDown={(event) => key(event, id)}
        className={`flex h-[24px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]
          ${active ? 'bg-[var(--bg-panel)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}
          ${unavailable ? 'cursor-not-allowed opacity-50 hover:bg-transparent hover:text-[var(--text-muted)]' : ''}`}
        style={active ? { boxShadow: `inset 0 -2px 0 ${profile.accent}` } : undefined}>
        <span className="grid shrink-0 place-items-center" style={active ? { color: profile.accent } : undefined}><Icon size={15} /></span>
        <span>{t(`workspacePages.${id}`)}</span>
      </button>;
    })}
  </div>;
}
