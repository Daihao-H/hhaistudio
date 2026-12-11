/**
 * The AI page's sound section: the voice, music and sound-effect workbenches the assets drawer used to hold, and the
 * Seed Audio workbench that has moved here from it. Each kind has the entries it is made with — 生成 for all three,
 * and 在线搜索 beside music — and opening one shows the panel that already exists (AudioWorkbench, AiGeneratePanel,
 * OnlineMusicPanel, SeedAudioPanel); nothing here makes its own request.
 */
import React from 'react';
import { ArrowLeft, AudioLines, Mic2, Music, Search, Sparkles, Waves } from 'lucide-react';
import { useT } from '@/i18n';
import { usePlayer } from '@/components/library/AudioList';
import type { AudioPreviewItem } from '@/components/library/audio/AudioPreview';
import { AudioWorkbench } from '@/components/library/audio/AudioWorkbench';
import { OnlineMusicPanel } from '@/components/library/audio/OnlineMusicPanel';
import { AiGeneratePanel } from '@/components/library/sfx/AiGeneratePanel';
import { SeedAudioPanel } from '@/components/library/seed-audio/SeedAudioPanel';
import type { AiAddToTimeline, AiTimelineMedia } from '@/lib/ai-deliver';

type AudioEntry = 'voice' | 'music' | 'sfx' | 'seed';
type AudioAction = 'generate' | 'online';

const ROWS: ReadonlyArray<{
  id: AudioEntry;
  Icon: React.ComponentType<{ size?: number; className?: string }>;
  label: string;
  hint: string;
  actions: readonly AudioAction[];
}> = [
  { id: 'voice', Icon: Mic2, label: 'assetDrawer.cat_voice', hint: 'ai.audio.voiceHint', actions: ['generate'] },
  { id: 'music', Icon: Music, label: 'assetDrawer.cat_music', hint: 'ai.audio.musicHint', actions: ['generate', 'online'] },
  { id: 'sfx', Icon: AudioLines, label: 'assetDrawer.cat_sfx', hint: 'ai.audio.sfxHint', actions: ['generate'] },
  { id: 'seed', Icon: Waves, label: 'ai.audio.seedAudio', hint: 'ai.audio.seedHint', actions: ['generate'] },
];

export function AudioSection({ projectId, projectFolder, onAddToTimeline }: {
  projectId: string;
  /** the project's own folder: what the panels make lands in it */
  projectFolder?: string | null;
  /** 「加入时间线」: the project's own insertion, asked by the person's click alone */
  onAddToTimeline?: AiAddToTimeline;
}) {
  const t = useT();
  /* the workbenches' rows and their source viewer share one preview player, as they do in the assets drawer */
  const player = usePlayer<AudioPreviewItem>(() => {});
  const [open, setOpen] = React.useState<{ entry: AudioEntry; action: AudioAction } | null>(null);
  const row = open ? ROWS.find((one) => one.id === open.entry) ?? null : null;
  /* the five entries hand their made file to the page with the kind of thing it is; without a page to hand it to, the
     panels are given none and their buttons are not drawn */
  const addToTimeline = (make: AiTimelineMedia['make']) => (onAddToTimeline
    ? (path: string, durationMs?: number) => {
      void onAddToTimeline({ path, make, ...(durationMs ? { durationMs } : {}) });
    }
    : undefined);

  if (!open || !row) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4" data-ai-audio-section="">
        <div className="flex items-center gap-2">
          <Sparkles size={14} className="text-[var(--accent)]" />
          <span className="text-[13px] font-semibold text-[var(--text)]">{t('ai.audio.title')}</span>
        </div>
        <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">{t('ai.audio.hint')}</p>
        <div className="mt-4 grid grid-cols-1 gap-2.5 @[640px]:grid-cols-2">
          {ROWS.map(({ id, Icon, label, hint, actions }) => (
            <div key={id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3" data-ai-audio-entry={id}>
              <div className="flex items-center gap-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--bg-field)] text-[var(--text)]">
                  <Icon size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-[var(--text)]">{t(label)}</div>
                  <div className="truncate text-[11px] text-[var(--text-faint)]">{t(hint)}</div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {actions.map((action) => (
                  <button
                    key={action}
                    type="button"
                    onClick={() => setOpen({ entry: id, action })}
                    data-ai-audio-open={`${id}:${action}`}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium transition ${
                      action === 'generate'
                        ? 'border border-[var(--generate-border)] bg-[var(--generate-bg)] text-[var(--generate-fg)] hover:opacity-90'
                        : 'border border-[var(--border)] text-[var(--text)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {action === 'generate' ? <Sparkles size={12} /> : <Search size={12} />}
                    {t(action === 'generate' ? 'aiAudio.generate' : 'ai.audio.onlineSearch')}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const RowIcon = row.Icon;
  const panel = open.entry === 'voice' ? (
    <AudioWorkbench domain="tts" audioPlayer={player} folder={projectFolder} projectId={projectId} onAdd={addToTimeline('tts')} />
  ) : open.entry === 'music' && open.action === 'online' ? (
    <OnlineMusicPanel folder={projectFolder ?? undefined} projectId={projectId} onAdd={addToTimeline('music')} />
  ) : open.entry === 'music' ? (
    <AiGeneratePanel verb="music" folder={projectFolder ?? undefined} projectId={projectId} onAdd={addToTimeline('music')} />
  ) : open.entry === 'sfx' ? (
    <AiGeneratePanel verb="sfx" folder={projectFolder ?? undefined} projectId={projectId} onAdd={addToTimeline('sfx')} />
  ) : (
    <SeedAudioPanel folder={projectFolder} projectId={projectId} onAdd={addToTimeline('seed-audio')} automaticInsert={false} notify={false} />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-ai-audio-panel={`${open.entry}:${open.action}`}>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 py-1.5">
        <button
          type="button"
          onClick={() => setOpen(null)}
          data-ai-audio-back=""
          className="flex h-[24px] items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          <ArrowLeft size={13} />
          {t('ai.audio.back')}
        </button>
        <RowIcon size={13} className="text-[var(--accent)]" />
        <span className="text-[12.5px] font-semibold text-[var(--text)]">{t(row.label)}</span>
        {open.action === 'online' ? <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-faint)]">{t('ai.audio.onlineSearch')}</span> : null}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{panel}</div>
    </div>
  );
}
