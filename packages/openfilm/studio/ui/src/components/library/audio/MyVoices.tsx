/**
 * The voices this computer has made: each one copied from a sample of a voice, how long that sample was, and when it
 * was made — with a way to say a line with it.
 *
 * The list is the server's own (`GET /api/voices`, studio/server/local-voices.mjs), which keeps a voice as the folder
 * `~/.hhai-studio/voices/<id>/` with its `reference.wav`, its `meta.json` and its shape as numbers. `myVoiceOf` turns
 * one of those into what this list draws, so nothing else has to know the folder's names.
 *
 * **Hearing one back is not wired yet**: the server keeps the sample but serves no route for it
 * (`GET /api/voices/<id>/audio` is planned, not written), and `/api/saved/file` cannot read inside the voices folder.
 * So no play button is offered here rather than one that would fail — `onSpeak` is ready for it.
 */
import { Play, Plus, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import { secondsText } from '@/lib/audio-files';

export interface MyVoice {
  id: string;
  name: string;
  /** what made it, and how long its sample was */
  from: string;
  fromSeconds: number | null;
  /** when it was made */
  made: string;
  /** the engine that made it (`breeze`: a zero-shot voice Breeze reads from its sample at generation time) */
  engine?: string | null;
  /** where it can be heard (no route serves it yet: absent) */
  play?: string;
}

/** One voice of the server's library, as `GET /api/voices` answers it (src/voices.mjs `Voice`, plus its peaks). */
export interface ServerVoice {
  id: string;
  name: string;
  createdAt: string;
  duration?: number | null;
  durationSec?: number | null;
  engine?: string | null;
  model?: string | null;
  waveform?: number[];
}

/**
 * The server's voice as this list draws it. `from` is what made the voice rather than the sample's file name: every
 * voice's sample is `reference.wav`, so repeating that name on each row would say nothing.
 * @param voice one of `GET /api/voices`
 */
export function myVoiceOf(voice: ServerVoice): MyVoice {
  return {
    id: voice.id,
    name: voice.name,
    from: voice.model ?? voice.engine ?? '',
    fromSeconds: voice.duration ?? voice.durationSec ?? null,
    made: voice.createdAt ? voice.createdAt.slice(0, 10) : '',
    engine: voice.engine ?? null,
  };
}

export function MyVoices({ voices, onSpeak, onRemove, onMake, hearing }: {
  voices: MyVoice[];
  /** say a line with it, to hear it as it would be used */
  onSpeak?: (voice: MyVoice) => void;
  onRemove?: (voice: MyVoice) => void;
  /** make a new one (the clone mode) */
  onMake?: () => void;
  hearing?: string | null;
}) {
  const t = useT();
  if (!voices.length) {
    return (
      <div className="rounded-[8px] border border-dashed border-[var(--border)] px-3 py-3 text-[12px] leading-relaxed text-[var(--text-muted)]">
        <div>{t('audioWork.voices.none')}</div>
        {onMake ? (
          <button type="button" onClick={onMake}
            className="mt-1.5 inline-flex h-7 items-center gap-1 rounded-[6px] bg-[var(--bg-field)] px-2.5 text-[12px] font-medium text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
            <Plus size={12} />{t('audioWork.voices.make')}
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {voices.map((voice) => (
        <div key={voice.id} className="flex items-center gap-2 rounded-[8px] bg-[var(--bg-field)] px-2.5 py-1.5">
          {onSpeak ? (
            <button type="button" onClick={() => onSpeak(voice)} aria-label={t('audioWork.voices.hear')}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--bg-pressed)] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
              <Play size={11} fill="currentColor" />
            </button>
          ) : null}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-[var(--text)]">{voice.name}</span>
            <span className="block truncate text-[11px] text-[var(--text-faint)]">
              {[voice.from, voice.fromSeconds !== null ? secondsText(voice.fromSeconds) : '', voice.made].filter(Boolean).join(' · ')}
            </span>
          </span>
          {hearing === voice.id ? <span className="shrink-0 text-[11px] text-[var(--accent)]">{t('audioWork.voices.playing')}</span> : null}
          {onRemove ? (
            <button type="button" onClick={() => onRemove(voice)} aria-label={t('audioWork.voices.remove')}
              className="shrink-0 rounded-[6px] p-1 text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--err)]">
              <Trash2 size={13} />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
