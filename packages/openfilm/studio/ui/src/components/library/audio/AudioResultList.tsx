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
import { ChevronDown, CircleAlert, Download, ExternalLink, FolderPlus, Heart, Pause, Pencil, Play, RefreshCw, Square, Trash2, X } from 'lucide-react';
import { useT } from '@/i18n';
import {
  addFolder, assignResult, groupResults, hideResult, removeFolder, renameFolder, resultKeyOf, toggleSection,
  type AudioDomain, type ResultFolders, type ResultSection,
} from '@/lib/audio-result-folders';
import { canDragOutFiles, clearResourceDrag, dragPicture, exportFilesToFolder, setResourceDragData, startNativeFileDrag } from '@/lib/resource-drag';
import { SelectionModel } from '@/lib/selection';
import { AudioPeakWave, savedWaveUrl } from './AudioPeakWave';
import type { AudioPreviewItem } from './AudioPreview';
import type { Player } from '../AudioList';
import { AddToTimelineButton } from '../../ai/AddToTimelineButton';
import { useMediaPresence } from '../../ai/media-presence';
import type { AudioOrigin } from '@/lib/audio-node/audio-node-meta';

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
  /** how long the made file is, in ms: a drag onto the timeline puts the clip down at its real length */
  durationMs?: number;
  /** the exact request that made this file, written onto the clip as `data-audio` when added to the film */
  origin?: AudioOrigin;
}

/** How long a first click on the bin waits for the second, in ms. */
const CONFIRM_MS = 3000;

const FIELD = 'h-6 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]';
const SMALL = 'rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';

export function AudioResultList({ domain, audioPlayer, items, folders, onFoldersChange, favorites = [], onFavorite, onAdd, projectId, onDownload, onRetry, onCancel, onDetails }: {
  domain: AudioDomain;
  audioPlayer: Player<AudioPreviewItem>;
  items: AudioResultItem[];
  /** the shape this project's list keeps: its folders, assignments, folded sections and rows put away */
  folders: ResultFolders;
  onFoldersChange: (next: ResultFolders) => void;
  /** the ones kept (a heart), kept by the caller */
  favorites?: readonly string[];
  onFavorite?: (id: string) => void;
  /** put it on the film at the playhead */
  onAdd?: (item: AudioResultItem) => void;
  /** the project the made files belong to: whether each one is still there is asked of it */
  projectId?: string | null;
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
  const [open, setOpen] = React.useState<string | null>(null);
  /* whether each made file is still there: one that was deleted is not offered */
  const present = useMediaPresence(projectId, items.filter((one) => one.state === 'done').map((one) => one.path));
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
  /* 多选：Ctrl/⌘ 单个、Shift 区间、Ctrl/⌘+A 全选、Delete 两段确认后整批移出列表 */
  const chooser = React.useRef(new SelectionModel());
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(() => new Set());
  /* 真实文件在哪（拖出到资源管理器、导出用）：做出来的文件都在项目的 saved/ 下，路径由服务端解析 */
  const [abs, setAbs] = React.useState<Record<string, string>>({});
  const [exported, setExported] = React.useState<string | null>(null);
  React.useEffect(() => {
    const want = [...new Set(items.filter((one) => one.state === 'done' && one.path).map((one) => one.path!))];
    if (!want.length) return;
    let live = true;
    void fetch('/api/saved/files/abs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: want }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { files?: Record<string, string | null> } | null) => {
        if (!live || !j?.files) return;
        const found: Record<string, string> = {};
        for (const [key, one] of Object.entries(j.files)) if (one) found[key] = one;
        setAbs(found);
      })
      .catch(() => { /* 拿不到就不带 ⌥ 拖出与导出，普通拖拽照旧 */ });
    return () => { live = false; };
  }, [items]);
  const [batchArmed, setBatchArmed] = React.useState(false);
  const batchTimer = React.useRef<number | null>(null);
  const shell = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => () => {
    if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
    if (batchTimer.current) window.clearTimeout(batchTimer.current);
  }, []);

  const previewId = (item: AudioResultItem) => `generated:${domain}:${resultKeyOf(item)}`;
  const hear = (item: AudioResultItem) => {
    if (!item.play) return;
    audioPlayer.toggle({
      id: previewId(item),
      name: item.name,
      playUrl: `/api/saved/file?path=${encodeURIComponent(item.play)}`,
      peaksUrl: savedWaveUrl(item.play),
      sourceLabel: `AI · ${t(`assetDrawer.cat_${domain === 'tts' ? 'voice' : domain === 'music' ? 'music' : 'sound'}`)}`,
      ...(item.durationMs ? { durationMs: item.durationMs } : {}),
      dragBase: item.path
        ? { path: item.path, name: item.name, kind: 'audio', ...(item.durationMs ? { durationMs: item.durationMs } : {}) }
        : { path: item.play, name: item.name, kind: 'audio', saved: item.play, ...(item.durationMs ? { durationMs: item.durationMs } : {}) },
    });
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
      if (audioPlayer.item?.id === previewId(item)) audioPlayer.close();
      if (confirmTimer.current) { window.clearTimeout(confirmTimer.current); confirmTimer.current = null; }
      setConfirming(null);
      if (open === item.id) setOpen(null);
      chooser.current.remove(key);
      setSelected(new Set(chooser.current.ids));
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
    /* ⌥/Alt：把真实文件交给系统（资源管理器、别的软件）。多选时带选中的这些，路径取自挂载时解析好的绝对路径 */
    if (e.altKey && canDragOutFiles()) {
      const keys = selected.has(resultKeyOf(item)) ? items.filter((one) => selected.has(resultKeyOf(one))) : [item];
      const paths = keys.map((one) => (one.path ? abs[one.path] : null)).filter((one): one is string => Boolean(one));
      if (paths.length && startNativeFileDrag(paths)) {
        e.dataTransfer.effectAllowed = 'copy';
        return;
      }
    }
    const payload = item.path
      ? { path: item.path, name: item.name, kind: 'audio' as const, ...(item.durationMs ? { durationMs: item.durationMs } : {}) }
      : item.play
        ? { path: item.play, name: item.name, kind: 'audio' as const, saved: item.play, ...(item.durationMs ? { durationMs: item.durationMs } : {}) }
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

  /* 折叠起来的段不参与连选：Shift 的区间只跨看得见的行 */
  const visible = React.useMemo(
    () => sections.filter((section) => !folders.collapsed.includes(section.id)).flatMap((section) => section.items),
    [sections, folders.collapsed],
  );
  const order = visible.map(resultKeyOf);

  React.useEffect(() => {
    chooser.current.setOrder(order);
    setSelected(new Set(chooser.current.ids));
    /* order 的同一个序列不必因为数组重算就再设一次 */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.join('\u0000')]);

  const syncSelected = () => setSelected(new Set(chooser.current.ids));

  const choose = (item: AudioResultItem, e: React.MouseEvent) => {
    /* 行尾的按钮（+、下载、收藏、详情、垃圾桶）各有自己的事，点它们不算选行；整行其余地方都算（按住 Ctrl/⌘/Shift 时播放与预览也让给选行） */
    if ((e.target as HTMLElement | null)?.closest('[data-result-actions]')) return;
    chooser.current.click(resultKeyOf(item), { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
    setBatchArmed(false);
    syncSelected();
    /* A plain click opens and auditions it, like a local library row; modifier clicks stay selection-only. */
    if (!(e.ctrlKey || e.metaKey || e.shiftKey)) hear(item);
  };

  const clearSelection = () => {
    if (batchTimer.current) { window.clearTimeout(batchTimer.current); batchTimer.current = null; }
    chooser.current.clear();
    setBatchArmed(false);
    syncSelected();
  };

  /* 导出（多选拖出的降级）：把选中的结果各复制一份到人挑的文件夹 */
  const exportSelected = async () => {
    const paths = items.filter((one) => selected.has(resultKeyOf(one)) && one.path).map((one) => abs[one.path!]).filter((one): one is string => Boolean(one));
    if (!paths.length) return;
    const done = await exportFilesToFolder(paths, t('audioWork.result.exportSelected'));
    if (done.cancelled) return;
    setExported(done.ok
      ? t('audioWork.result.exported').replace('{n}', String(done.copied)).replace('{folder}', done.folder ?? '')
      : t('audioWork.result.exportFailed'));
  };

  /* 批量移出列表：第一下只是武装（和行的垃圾桶一样两段确认），第二下才动手；磁盘文件一律不删 */
  const removeSelected = () => {
    const keys = [...chooser.current.ids];
    if (!keys.length) return;
    if (!batchArmed) {
      setBatchArmed(true);
      if (batchTimer.current) window.clearTimeout(batchTimer.current);
      batchTimer.current = window.setTimeout(() => { setBatchArmed(false); batchTimer.current = null; }, CONFIRM_MS);
      return;
    }
    if (batchTimer.current) { window.clearTimeout(batchTimer.current); batchTimer.current = null; }
    const gone = new Set(keys);
    for (const item of items) {
      if (!gone.has(resultKeyOf(item))) continue;
      if (audioPlayer.item?.id === previewId(item)) audioPlayer.close();
      if (open === item.id) setOpen(null);
    }
    let next = folders;
    for (const key of keys) next = hideResult(next, key);
    if (next !== folders) onFoldersChange(next);
    chooser.current.clear();
    setSelected(new Set());
    setBatchArmed(false);
  };

  const keyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.stopPropagation();
      chooser.current.selectAll();
      setBatchArmed(false);
      syncSelected();
      return;
    }
    if (e.key === 'Escape') {
      if (selected.size) {
        e.stopPropagation();
        clearSelection();
      }
      return;
    }
    if (e.key === 'Delete') {
      e.preventDefault();
      e.stopPropagation();
      removeSelected();
    }
  };

  /* 按一下列表就把键盘交给它：Ctrl/⌘+A、Delete、Esc 只在这个列表里生效 */
  const focusList = (e: React.PointerEvent) => {
    const el = e.target as HTMLElement | null;
    if (el?.closest('button,input,textarea,select,a,[contenteditable="true"]')) return;
    shell.current?.focus({ preventScroll: true });
  };

  const row = (item: AudioResultItem) => {
    const key = resultKeyOf(item);
    const armed = confirming === key;
    const draggable = item.state === 'done' && Boolean(item.path || item.play);
    return (
      <div key={item.id} draggable={draggable} data-result-row={key}
        aria-selected={selected.has(key)}
        onClick={(e) => choose(item, e)}
        onDragStart={(e) => startDrag(e, item)}
        onDragEnd={() => { clearResourceDrag(); setDragging(null); setOver(null); }}
        onMouseLeave={() => disarm(key)}
        className={`group rounded-[8px] border bg-[var(--bg-field)] px-2.5 py-2 ${selected.has(key)
          ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]'
          : 'border-[var(--border)]'}`}>
        <div className="flex items-center gap-2">
          {item.state === 'done' && item.play ? (
            <button type="button"
              onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.stopPropagation(); hear(item); }}
              aria-label={t('audioWork.result.play')}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-pressed)] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
              {audioPlayer.item?.id === previewId(item) && audioPlayer.playing ? <Pause size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
            </button>
          ) : item.state === 'running' ? (
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-pressed)] text-[var(--accent)]"><RefreshCw size={12} className="animate-spin" /></span>
          ) : (
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-pressed)] text-[var(--err)]"><CircleAlert size={12} /></span>
          )}
          <button type="button"
            onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.stopPropagation(); hear(item); }}
            disabled={item.state !== 'done' || !item.play}
            title={item.state === 'done' && item.play ? t('audioClip.dragToTimeline') : undefined}
            className="min-w-0 flex-1 text-left disabled:cursor-default">
            <span className="block truncate text-[13px] font-medium text-[var(--text)]">{item.name}</span>
            {item.summary ? <span className="block truncate text-[11px] text-[var(--text-faint)]">{item.summary}</span> : null}
            {item.state === 'done' && item.play ? <AudioPeakWave url={savedWaveUrl(item.play)} played={audioPlayer.item?.id === previewId(item) && audioPlayer.duration > 0 ? audioPlayer.time / audioPlayer.duration : 0} className="mt-1 h-3" /> : null}
          </button>
          <span data-result-actions className="flex shrink-0 items-center gap-0.5">
            {item.state === 'done' ? (
              <>
                {onAdd ? (
                  <AddToTimelineButton compact path={item.path ?? ''} present={present[item.path ?? '']} onAdd={() => onAdd(item)} />
                ) : null}
                {onDownload ? (
                  <button type="button" onClick={() => onDownload(item)} aria-label={t('audioWork.result.download')} title={t('audioWork.result.download')}
                    className="rounded-[6px] p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Download size={13} /></button>
                ) : null}
                {onFavorite ? (
                  <button type="button" onClick={() => onFavorite(item.id)} aria-label={t('audioWork.result.favorite')} title={t('audioWork.result.favorite')}
                    aria-pressed={favorites.includes(item.id)}
                    className={`rounded-[6px] p-1 transition hover:bg-[var(--bg-hover)] ${favorites.includes(item.id) ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}><Heart size={13} fill={favorites.includes(item.id) ? 'currentColor' : 'none'} /></button>
                ) : null}
                {onDetails ? (
                  <button type="button" onClick={() => { setOpen(open === item.id ? null : item.id); onDetails(item); }} aria-label={t('audioWork.result.details')} title={t('audioWork.result.details')}
                    className={`rounded-[6px] p-1 transition hover:bg-[var(--bg-hover)] ${open === item.id ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}><ExternalLink size={13} /></button>
                ) : null}
              </>
            ) : item.state === 'running' && onCancel ? (
              <button type="button" onClick={() => onCancel(item)} aria-label={t('audioWork.result.cancel')} title={t('audioWork.result.cancel')}
                className="rounded-[6px] p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Square size={12} fill="currentColor" /></button>
            ) : item.state === 'failed' && onRetry ? (
              <button type="button" onClick={() => onRetry(item)} aria-label={t('audioWork.result.retry')} title={t('audioWork.result.retry')}
                className="rounded-[6px] p-1 text-[var(--accent)] transition hover:bg-[var(--bg-hover)]"><RefreshCw size={13} /></button>
            ) : null}
            {item.state === 'running' ? null : (
              <button type="button" onClick={() => bin(item)} data-result-bin={key}
                aria-label={armed ? t('audioWork.result.confirmRemove') : t('audioWork.result.remove')}
                title={armed ? t('audioWork.result.confirmRemove') : t('audioWork.result.remove')}
                className={`inline-flex items-center gap-1 rounded-[6px] p-1 transition hover:bg-[var(--bg-hover)] ${armed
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
          <div className="mt-1.5 whitespace-pre-wrap text-[12px] leading-relaxed text-[var(--err)]">{item.error}</div>
        ) : null}
        {open === item.id && item.from ? (
          <div className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-muted)]">
            {t('audioWork.result.from')}: {item.from}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div ref={shell} tabIndex={-1} onKeyDown={keyDown} onPointerDown={focusList}
      className="flex min-h-0 min-w-0 flex-col outline-none">
      {/* 批量移出：已选 N 项；和行里的垃圾桶一样，第一下武装、第二下才动手，文件留在磁盘上 */}
      {selected.size ? (
        <div className="sticky top-0 z-10 mb-2 flex items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg-raised)] px-2 py-1">
          <span className="min-w-0 flex-1 truncate text-[11px] tabular-nums text-[var(--text-muted)]">
            {t('audioWork.result.selectionCount').replace('{n}', String(selected.size))}
          </span>
          {canDragOutFiles() ? (
            <button type="button" onClick={() => void exportSelected()} title={t('audioWork.sfxLib.exportSelected')}
              className="inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              <Download size={11} />{t('audioWork.sfxLib.exportSelected')}
            </button>
          ) : null}
          <button type="button" onClick={removeSelected}
            className={`inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11px] transition hover:bg-[var(--bg-hover)] ${batchArmed
              ? 'text-[var(--err)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text)]'}`}>
            <Trash2 size={11} />{batchArmed ? t('audioWork.result.confirmRemove') : t('audioWork.result.remove')}
          </button>
          <button type="button" onClick={clearSelection} aria-label={t('audioWork.result.clearSelection')}
            title={t('audioWork.result.clearSelection')}
            className="grid h-5 w-5 place-items-center rounded-[6px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={11} />
          </button>
        </div>
      ) : null}
      {exported ? (
        <div className="mb-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg-raised)] px-2 py-1 text-[11px] text-[var(--text-muted)]">{exported}</div>
      ) : null}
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
                className="inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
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
                  className={`group/sec flex items-center gap-1 rounded-[6px] px-1 py-0.5 transition ${hot ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}>
                  <button type="button" onClick={() => onFoldersChange(toggleSection(folders, section.id))}
                    aria-expanded={!folded}
                    aria-label={t(folded ? 'audioWork.result.folder.expand' : 'audioWork.result.folder.collapse')}
                    className="grid h-5 w-5 shrink-0 place-items-center rounded-[6px] text-[var(--text-faint)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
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
                    <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--text-muted)]">
                      {section.folder?.name ?? t(`audioWork.result.folder.${section.auto ?? 'other'}`)}
                    </span>
                  )}
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">{section.items.length}</span>
                  {section.folder ? (
                    <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover/sec:opacity-100 focus-within:opacity-100">
                      <button type="button" onClick={() => { setRenaming(section.id); setRenameName(section.folder!.name); }}
                        aria-label={t('audioWork.result.folder.rename')} title={t('audioWork.result.folder.rename')}
                        className="rounded-[6px] p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><Pencil size={11} /></button>
                      <button type="button" onClick={() => onFoldersChange(removeFolder(folders, section.id))}
                        aria-label={t('audioWork.result.folder.remove')} title={t('audioWork.result.folder.remove')}
                        className="rounded-[6px] p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--err)]"><Trash2 size={11} /></button>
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
        <p className="py-3 text-[12px] leading-relaxed text-[var(--text-faint)]">{t('audioWork.result.none')}</p>
      )}
    </div>
  );
}
