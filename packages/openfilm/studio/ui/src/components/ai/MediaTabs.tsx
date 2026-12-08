/**
 * The AI page's three workspaces (C06): picture, video, sound. Each tab has its own cards and asks for its own
 * parameters; the tab a project was left on is remembered (方案二 D-S5).
 */
import React from 'react';
import { FileAudio, FileVideo, Image as ImageIcon } from 'lucide-react';
import { useT } from '@/i18n';
import type { MediaKind } from '@/lib/ai-page';

const TABS: ReadonlyArray<{ kind: MediaKind; Icon: React.ComponentType<{ size?: number }> }> = [
  { kind: 'image', Icon: ImageIcon },
  { kind: 'video', Icon: FileVideo },
  { kind: 'audio', Icon: FileAudio },
];

export function MediaTabs({
  media,
  onChange,
  disabled = false,
}: {
  /** the tab that is open now */
  media: MediaKind;
  onChange: (next: MediaKind) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <div
      role="tablist"
      aria-label={t('ai.tabs.label')}
      data-ai-media-tabs=""
      className="flex h-[30px] shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-field)] p-[3px]"
    >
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
            className={`flex h-full min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1 text-[12px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-50 ${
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
  );
}
