/**
 * What a piece of audio work made: one list for every kind of it, so a music, a sound effect and a voice are read the
 * same way. Each row is heard, put on the film, saved, looked at, and — when it failed — said why, with a try again.
 *
 * A run that is still going shows how far it is and can be stopped; one that is done can be heard; one that failed
 * says the reason the server gave (not "it failed"), so the person can act on it.
 *
 * The list also keeps its own shape (lib/audio-result-folders): the person's folders, the automatic ones (music, sound
 * effects, voices, and what could not be told apart), which section is folded, and which rows were put away. A row put
 * away leaves the list only — the file stays on disk. A row dragged from here carries what the preview's drag carries.
 */
import React from 'react';
import { ChevronDown, CircleAlert, Download, ExternalLink, FolderPlus, Heart, Pause, Pencil, Play, Plus, RefreshCw, Square, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import {
  addFolder, assignResult, groupResults, hideResult, removeFolder, renameFolder, resultKeyOf, toggleSection,
  type AudioDomain, type ResultFolders, type ResultSection,
} from '@/lib/audio-result-folders';
import { clearResourceDrag, dragPicture, setResourceDragData } from '@/lib/resource-drag';
import { AudioPeakWave, savedWaveUrl } from './AudioPeakWave';
import { AudioClipDialog, type AudioClipSource } from './AudioClipDialog';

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
  /** what it was made as: put in the automatic section of its kind, whatever its name says */
  verb?: AudioDomain;
}

/** How long a first click on the bin waits for the second, in ms. */
const CONFIRM_MS = 3000;

const FIELD = 'h-6 min-w-0 flex-1 rounded-md bg-[var(--bg-field)] px-1.5 text-[11.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const SMALL = 'rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';

export function AudioResultList({ items, folders, onFoldersChange, favorites = [], onFavorite, onAdd, onDownload, onRetry, onCancel, onDetails }: {
  items: AudioResultItem[];
  /** the shape this project's list keeps: its folders, assignments, folded sections and rows put away */
  folders: ResultFolders;
  onFoldersChange: (next: ResultFolders) => void;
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
  /* the done one being previewed: its part picked there is what a drag puts in the film */
  const [clip, setClip] = React.useState<AudioClipSource | null>(null);
  /* the row whose bin waits for the second click */
  const [confirming, setConfirming] = React.useState<string | null>(null);
  const confirmTimer = React.useRef<number | null>(null);
  /* the row being dragged, and the section its pointer is over */
  const [dragging, setDragging] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  /* a folder being named: at the top, or in place of one's own name */
  const [creating, setCreating] = React.useState(false);
  const [madeName, setMadeName] = React.useState('');
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [renameName, setRenameName] = React.useState('');
  const audio = React.useRef<HTMLAudioElement>(null);

  React.useEffect(() => () => { if (confirmTimer.current) window.clearTimeout(confirmTimer.current); }, []);

  const preview = (item: AudioResultItem) => {
    if (!item.play) return;
    setClip({
      name: item.name,
      playUrl: `/api/saved/file?path=${encodeURIComponent(item.play)}`,
      peaksUrl: savedWaveUrl(item.play),
      /* a file already in the project is dropped as itself; one only in Saved is dropped as its Saved copy */
      dragBase: item.path
        ? { path: item.path, name: item.name, kind: 'audio' }
        : { path: item.play, name: item.name, kind: 'audio', saved: item.play },
    });
  };

  const hear = (item: AudioResultItem) => {
    const el = audio.current;
    if (!el || !item.play) return;
    if (hearing === item.id) { el.pause(); setHearing(null); return; }
    el.src = `/api/saved/file?path=${encodeURIComponent(item.play)}`;
    void el.play().then(() => setHearing(item.id), () => setHearing(null));
  };

  const disarm = (key: string) => {
    if (confirming !== key) return;
    if (confirmTimer.current) { window.clearTimeout(confirmTimer.current); confirmTimer.current = null; }
    setConfirming(null);
  };

  /* the bin: the first click arms it for a moment, the second puts the row away (the file is not touched) */
  const bin = (item: AudioResultItem) => {
    const key = resultKeyOf(item);
    if (confirming === key) {
      if (confirmTimer.current) { window.clearTimeout(confirmTimer.current); confirmTimer.current = null; }
      setConfirming(null);
      if (hearing === item.id) { audio.current?.pause(); setHearing(null); }
      if (open === item.id) setOpen(null);
      onFoldersChange(hideResult(folders, key));
      return;
    }
    setConfirming(key);
    if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
    confirmTimer.current = window.setTimeout(() => { setConfirming(null); confirmTimer.current = null; }, CONFIRM_MS);
  };

  /* a row dragged to the timeline carries the same as the preview's drag: the project's file as itself, one only in
     Saved as its Saved copy */
  const startDrag = (e: React.DragEvent<HTMLDivElement>, item: AudioResultItem) => {
    const payload = item.path
      ? { path: item.path, name: item.name, kind: 'audio' as const }
      : item.play
        ? { path: item.play, name: item.name, kind: 'audio' as const, saved: item.play }
        : null;
    if (!payload) { e.preventDefault(); return; }
    setResourceDragData(e.dataTransfer, payload);
    dragPicture(e);
    e.dataTransfer.effectAllowed = 'copyMove';
    setDragging(resultKeyOf(item));
  };

  /* a header takes a result dragged from this list: into a folder, or back to its automatic section */
  const overSection = (e: React.DragEvent<HTMLDivElement>, id: string) => {
    if (!dragging) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (over !== id) setOver(id);
  };

  const dropOnSection = (e: React.DragEvent<HTMLDivElement>, section: ResultSection<AudioResultItem>) => {
    if (!dragging) return;
    e.preventDefault();
    onFoldersChange(assignResult(folders, dragging, section.folder?.id ?? null));
    setDragging(null);
    setOver(null);
  };

  const makeFolder = () => {
    const next = addFolder(folders, madeName);
    if (next !== folders) onFoldersChange(next);
    setCreating(false);
    setMadeName('');
  };

  const commitRename = (id: string) => {
    const next = renameFolder(folders, id, renameName);
    if (next !== folders) onFoldersChange(next);
    setRenaming(null);
    setRenameName('');
  };

  const sections = groupResults(items, folders);
  const shown = sections.reduce((n, section) => n + section.items.length, 0);

  const row = (item: AudioResultItem) => {
    const key = resultKeyOf(item);
    const armed = confirming === key;
    const draggable = item.state === 'done' && Boolean(item.path || item.play);
    return (
      <div key={item.id} draggable={draggable} data-result-row={key}
        onDragStart={(e) => startDrag(e, item)}
        onDragEnd={() => { clearResourceDrag(); setDragging(null); setOver(null); }}
        onMouseLeave={() => disarm(key)}
        className="group rounded-lg border border-[var(--border)] bg-[var(--bg-field)] px-2.5 py-2">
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
          <button type="button" onClick={() => preview(item)} disabled={item.state !== 'done' || !item.play}
            title={item.state === 'done' && item.play ? t('audioClip.dragToTimeline') : undefined}
            className="min-w-0 flex-1 text-left disabled:cursor-default">
            <span className="block truncate text-[12.5px] font-medium text-[var(--text)]">{item.name}</span>
            {item.summary ? <span className="block truncate text-[11px] text-[var(--text-faint)]">{item.summary}</span> : null}
            {item.state === 'done' && item.play ? <AudioPeakWave url={savedWaveUrl(item.play)} className="mt-1 h-3" /> : null}
          </button>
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
            {item.state === 'running' ? null : (
              <button type="button" onClick={() => bin(item)} data-result-bin={key}
                aria-label={armed ? t('audioWork.result.confirmRemove') : t('audioWork.result.remove')}
                title={armed ? t('audioWork.result.confirmRemove') : t('audioWork.result.remove')}
                className={`inline-flex items-center gap-1 rounded-md p-1 transition hover:bg-[var(--bg-hover)] ${armed
                  ? 'text-[var(--err)] opacity-100'
                  : 'text-[var(--text-muted)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}>
                <Trash2 size={13} />
                {armed ? <span className="whitespace-nowrap text-[11px] text-[var(--err)]">{t('audioWork.result.confirmRemove')}</span> : null}
              </button>
            )}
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
    );
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <audio ref={audio} onEnded={() => setHearing(null)} className="hidden" />
      {shown ? (
        <div className="flex flex-col gap-2">
          {/* a folder of the person's own, named in place (no window.prompt: the desktop shell has none) */}
          {creating ? (
            <form className="flex items-center gap-1"
              onSubmit={(e) => { e.preventDefault(); makeFolder(); }}>
              <input autoFocus value={madeName} onChange={(e) => setMadeName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setCreating(false); setMadeName(''); } }}
                placeholder={t('audioWork.result.folder.name')} aria-label={t('audioWork.result.folder.name')} className={FIELD} />
              <button type="submit" className={SMALL}>{t('audioWork.result.folder.create')}</button>
              <button type="button" onClick={() => { setCreating(false); setMadeName(''); }} className={SMALL}>{t('audioWork.result.folder.cancel')}</button>
            </form>
          ) : (
            <div className="flex justify-end">
              <button type="button" onClick={() => { setCreating(true); setMadeName(''); }} data-result-new-folder
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                <FolderPlus size={12} />{t('audioWork.result.folder.new')}
              </button>
            </div>
          )}
          {sections.map((section) => {
            const folded = folders.collapsed.includes(section.id);
            const hot = over === section.id;
            return (
              <section key={section.id} data-result-section={section.id} className="flex flex-col gap-1.5">
                <div
                  data-result-section-head={section.id}
                  onDragOver={(e) => overSection(e, section.id)}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    setOver((cur) => (cur === section.id ? null : cur));
                  }}
                  onDrop={(e) => dropOnSection(e, section)}
                  className={`group/sec flex items-center gap-1 rounded-md px-1 py-0.5 transition ${hot ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}>
                  <button type="button" onClick={() => onFoldersChange(toggleSection(folders, section.id))}
                    aria-expanded={!folded}
                    aria-label={t(folded ? 'audioWork.result.folder.expand' : 'audioWork.result.folder.collapse')}
                    className="grid h-5 w-5 shrink-0 place-items-center rounded text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                    <ChevronDown size={12} className={`transition-transform ${folded ? '-rotate-90' : ''}`} />
                  </button>
                  {renaming === section.id ? (
                    <input autoFocus value={renameName} onChange={(e) => setRenameName(e.target.value)}
                      onBlur={() => commitRename(section.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); commitRename(section.id); }
                        else if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); setRenameName(''); }
                      }}
                      aria-label={t('audioWork.result.folder.name')} className={FIELD} />
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-[var(--text-muted)]">
                      {section.folder?.name ?? t(`audioWork.result.folder.${section.auto ?? 'other'}`)}
                    </span>
                  )}
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">{section.items.length}</span>
                  {section.folder ? (
                    <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover/sec:opacity-100 focus-within:opacity-100">
                      <button type="button" onClick={() => { setRenaming(section.id); setRenameName(section.folder!.name); }}
                        aria-label={t('audioWork.result.folder.rename')} title={t('audioWork.result.folder.rename')}
                        className="rounded p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Pencil size={11} /></button>
                      <button type="button" onClick={() => onFoldersChange(removeFolder(folders, section.id))}
                        aria-label={t('audioWork.result.folder.remove')} title={t('audioWork.result.folder.remove')}
                        className="rounded p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--err)]"><Trash2 size={11} /></button>
                    </span>
                  ) : null}
                </div>
                {folded ? null : (
                  <div className="flex flex-col gap-1.5">
                    {section.items.map((item) => row(item))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <p className="py-3 text-[11.5px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.result.none')}</p>
      )}
      <AudioClipDialog source={clip} onClose={() => setClip(null)} />
    </div>
  );
}
