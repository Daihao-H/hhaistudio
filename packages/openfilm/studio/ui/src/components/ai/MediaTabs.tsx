/**
 * The AI page's four workspaces (C06): picture, video, sound and 3D modelling. Each tab has its own cards and asks
 * for its own parameters; the tab a project was left on is remembered (方案二 D-S5). The tabs run down the left edge
 * as a vertical segmented control, so the page's content keeps the room on their right.
 */
import React from 'react';
import { Box, FileAudio, FileVideo, Image as ImageIcon } from 'lucide-react';
import { useT } from '@/i18n';
import type { MediaTab } from '@/lib/ai-page';

const TABS: ReadonlyArray<{ kind: MediaTab; Icon: React.ComponentType<{ size?: number }> }> = [
  { kind: 'image', Icon: ImageIcon },
  { kind: 'video', Icon: FileVideo },
  { kind: 'audio', Icon: FileAudio },
  { kind: '3d', Icon: Box },
];

export function MediaTabs({
  media,
  onChange,
  disabled = false,
}: {
  /** the tab that is open now */
  media: MediaTab;
  onChange: (next: MediaTab) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <div
      role="tablist"
      aria-label={t('ai.tabs.label')}
      data-ai-media-tabs=""
      className="flex h-full w-[78px] shrink-0 flex-col gap-1 border-r border-[var(--border)] bg-[var(--bg-panel)] p-1.5"
    >
      <div className="flex flex-col gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-field)] p-[3px]">
        {TABS.map(({ kind, Icon }) => {
          const active = kind === media;
          return (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={disabled}
              data-ai-media-tab={kind}
              onClick={() => onChange(kind)}
              className={`flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-[11.5px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-50 ${
                active
                  ? 'bg-[var(--bg-panel)] text-[var(--text)] shadow-sm'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
              }`}
            >
              <Icon size={14} />
              <span className="truncate">{t(`ai.tabs.${kind}`)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
