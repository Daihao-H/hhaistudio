/**
 * Which model a kind of audio work is made with, and where that model stands: on, coming, not installed, or not to be
 * used (with the reason). It is the same list Settings → Services → Local services shows (lib/local-models), read
 * here so the workbench can say it before the person starts something that would fail.
 *
 * The voice kinds (tts, clon) are not in that list: they are the engines on this computer, asked on their own
 * (`GET /api/local-models/voices`), because there is nothing to download for them — either the engine can run here or
 * it cannot, and the row says which.
 *
 * A model that is not ready says where to make it ready: one click to Settings → Services → Local services.
 */
import { Check, CircleAlert, Download, Settings2 } from 'lucide-react';
import { useT } from '@/i18n';
import { localStatusOf, useLocalModels, useVoiceEngines, voiceStatusOf, type LocalKind } from '@/lib/local-models';

/** The kinds that are engines on this computer rather than models of the library. */
const isVoice = (kind: LocalKind): kind is 'tts' | 'clon' => kind === 'tts' || kind === 'clon';

export function AudioModelBar({ kind, onOpenSettings }: { kind: LocalKind; onOpenSettings?: () => void }) {
  const t = useT();
  const { models } = useLocalModels();
  const engines = useVoiceEngines();
  const view = isVoice(kind) ? voiceStatusOf(engines, kind) : localStatusOf(models, kind);
  const ready = view.status === 'ready';

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
      <span className="text-[var(--text-faint)]">{t('audioWork.model.label')}</span>
      {view.name ? <span className="min-w-0 truncate font-medium text-[var(--text)]">{view.name}</span> : null}
      {ready ? (
        <span className="inline-flex items-center gap-1 font-medium text-[var(--ok)]"><Check size={12} />{t('audioWork.model.ready')}</span>
      ) : view.status === 'installing' ? (
        <span className="inline-flex items-center gap-1.5 text-[var(--accent)]">
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--bg-pressed)]"><span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.round((view.progress ?? 0) * 100)}%` }} /></span>
          {t('audioWork.model.installing').replace('{n}', String(Math.round((view.progress ?? 0) * 100)))}
        </span>
      ) : view.status === 'unknown' ? (
        <span className="text-[var(--text-muted)]">{t('audioWork.model.unknown')}</span>
      ) : (
        <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
          {view.status === 'unavailable' ? <CircleAlert size={12} /> : <Download size={12} />}
          {view.status === 'unavailable' ? t('audioWork.model.unavailable') : t('audioWork.model.missing')}
        </span>
      )}
      {view.reason && view.reason !== 'none' && view.reason !== 'notRead' ? (
        <span className="text-[var(--text-faint)]">{t(`audioWork.model.reason.${view.reason}`)}</span>
      ) : null}
      {ready || !onOpenSettings ? null : (
        <button type="button" onClick={onOpenSettings}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-[var(--accent)] transition hover:bg-[var(--bg-hover)]">
          <Settings2 size={12} />{t('audioWork.model.goSettings')}
        </button>
      )}
    </div>
  );
}
