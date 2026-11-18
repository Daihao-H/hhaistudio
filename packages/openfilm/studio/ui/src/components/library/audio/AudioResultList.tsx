/**
 * What a piece of audio work made: one list for every kind of it, so a music, a sound effect and a voice are read the
 * same way. Each row is heard, put on the film, saved, looked at, and — when it failed — said why, with a try again.
 *
 * A run that is still going shows how far it is and can be stopped; one that is done can be heard; one that failed
 * says the reason the server gave (not "it failed"), so the person can act on it.
 */
import React from 'react';
import { CircleAlert, Download, ExternalLink, Heart, Pause, Play, Plus, RefreshCw, Square } from 'lucide-react';
import { useT } from '@/i18n';

export type AudioResultState = 'running' | 'done' | 'failed';

export interface AudioResultItem {
  id: string;
  name: string;
  /** the file it made, in the project (what goes on the film) */
  path?: string;
  /** where it is to be heard (a file of Saved) */
  play?: string;
  state: AudioResultState;
  /** how far it is, 0..1, while it comes */
  progress?: number;
  /** why it failed, in the server's own words */
  error?: string;
  /** what it was made with: the model, the mode, the length */
  summary?: string;
  /** the file it was made from (a reference, a voice) */
  from?: string;
}

export function AudioResultList({ items, favorites = [], onFavorite, onAdd, onDownload, onRetry, onCancel, onDetails }: {
  items: AudioResultItem[];
  /** the ones kept (a heart), kept by the caller */
  favorites?: readonly string[];
  onFavorite?: (id: string) => void;
  /** put it on the film at the playhead */
  onAdd?: (item: AudioResultItem) => void;
  /** save it out of the project */
  onDownload?: (item: AudioResultItem) => void;
  /** try it again, with the same words */
  onRetry?: (item: AudioResultItem) => void;
  /** stop a run that is going */
  onCancel?: (item: AudioResultItem) => void;
  /** what it was made with, in full */
  onDetails?: (item: AudioResultItem) => void;
}) {
  const t = useT();
  const [hearing, setHearing] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  const audio = React.useRef<HTMLAudioElement>(null);

  const hear = (item: AudioResultItem) => {
    const el = audio.current;
    if (!el || !item.play) return;
    if (hearing === item.id) { el.pause(); setHearing(null); return; }
    el.src = `/api/saved/file?path=${encodeURIComponent(item.play)}`;
    void el.play().then(() => setHearing(item.id), () => setHearing(null));
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <audio ref={audio} onEnded={() => setHearing(null)} className="hidden" />
      {items.length ? (
        <div className="flex flex-col gap-1.5">
          {items.map((item) => (
            <div key={item.id} className="rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-2">
              <div className="flex items-center gap-2">
                {item.state === 'done' && item.play ? (
                  <button type="button" onClick={() => hear(item)} aria-label={t('audioWork.result.play')}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-pressed)] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
                    {hearing === item.id ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
                  </button>
                ) : item.state === 'running' ? (
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-pressed)] text-[var(--accent)]"><RefreshCw size={12} className="animate-spin" /></span>
                ) : (
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-pressed)] text-[var(--err)]"><CircleAlert size={12} /></span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-[var(--text)]">{item.name}</span>
                  {item.summary ? <span className="block truncate text-[11px] text-[var(--text-faint)]">{item.summary}</span> : null}
                </span>
                <span className="flex shrink-0 items-center gap-0.5">
                  {item.state === 'done' ? (
                    <>
                      {onAdd ? (
                        <button type="button" onClick={() => onAdd(item)} aria-label={t('audioWork.result.addToFilm')} title={t('audioWork.result.addToFilm')}
                          className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Plus size={13} /></button>
                      ) : null}
                      {onDownload ? (
                        <button type="button" onClick={() => onDownload(item)} aria-label={t('audioWork.result.download')} title={t('audioWork.result.download')}
                          className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Download size={13} /></button>
                      ) : null}
                      {onFavorite ? (
                        <button type="button" onClick={() => onFavorite(item.id)} aria-label={t('audioWork.result.favorite')} title={t('audioWork.result.favorite')}
                          aria-pressed={favorites.includes(item.id)}
                          className={`rounded-md p-1 transition hover:bg-[var(--bg-hover)] ${favorites.includes(item.id) ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}><Heart size={13} fill={favorites.includes(item.id) ? 'currentColor' : 'none'} /></button>
                      ) : null}
                      {onDetails ? (
                        <button type="button" onClick={() => { setOpen(open === item.id ? null : item.id); onDetails(item); }} aria-label={t('audioWork.result.details')} title={t('audioWork.result.details')}
                          className={`rounded-md p-1 transition hover:bg-[var(--bg-hover)] ${open === item.id ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}><ExternalLink size={13} /></button>
                      ) : null}
                    </>
                  ) : item.state === 'running' && onCancel ? (
                    <button type="button" onClick={() => onCancel(item)} aria-label={t('audioWork.result.cancel')} title={t('audioWork.result.cancel')}
                      className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Square size={12} fill="currentColor" /></button>
                  ) : item.state === 'failed' && onRetry ? (
                    <button type="button" onClick={() => onRetry(item)} aria-label={t('audioWork.result.retry')} title={t('audioWork.result.retry')}
                      className="rounded-md p-1 text-[var(--accent)] transition hover:bg-[var(--bg-hover)]"><RefreshCw size={13} /></button>
                  ) : null}
                </span>
              </div>
              {item.state === 'running' ? (
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--bg-pressed)]">
                  <div className="h-full rounded-full bg-[var(--accent)] transition-[width]" style={{ width: `${Math.round((item.progress ?? 0) * 100)}%` }} />
                </div>
              ) : null}
              {item.state === 'failed' && item.error ? (
                <div className="mt-1.5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-[var(--err)]">{item.error}</div>
              ) : null}
              {open === item.id && item.from ? (
                <div className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                  {t('audioWork.result.from')}: {item.from}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="py-3 text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.result.none')}</p>
      )}
    </div>
  );
}
