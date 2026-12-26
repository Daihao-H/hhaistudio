/**
 * One of the person's own sounds, as the local sound library lists it: a play button, its name, the folder it lies in,
 * its length, size and format, and its waveform under them. Built on the drawer's own sound row (AudioList's
 * SoundRow): the same height and tint when it plays, its "+" of the same size and color, its buttons always in place
 * and only shown under the pointer.
 *
 * A click plays it (`<audio>` of its own file, `/api/sfx-library/file`); a drag carries it with the drawer's own drag
 * data (lib/resource-drag), as the library's sounds are; "+" hands it to the panel, which puts it in the film.
 *
 * The same sound is drawn two ways: `SfxRow` (a compact line, listed) and `SfxCard` (a tile of the grid, its waveform
 * above its name and length). Both carry the waveform read once (`LazyWaveform`, the peaks loader's cache) and light
 * the part already heard.
 */
import React from 'react';
import { Pause, Play, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { canDragOutFiles, clearResourceDrag, dragPicture, setResourceDragData, startNativeFileDrag } from '@/lib/resource-drag';
import { ADD_COLOR, ROUND } from '../AudioList';
import type { LibraryScope, SfxAsset } from './lib/api';
import { LazyWaveform } from './LazyWaveform';

/** a row's height, for the window: fixed, as the row's own box is */
export const SFX_ROW_HEIGHT = 58;
/** a grid tile's row height (its card, and the air under it) */
export const SFX_CARD_HEIGHT = 104;

/** 时长差多少秒内算「时长相近」（§5.5：0 附近标「时长相近」） */
const NEAR_DIFF_S = 1;

/**
 * What a drag of one sound carries (both views): the file is copied into the project as it is dropped (`bring`).
 * ⌥/Alt at the start hands the real files to the system instead (the desktop window only) — the selection's, or this
 * one's — so they can be dropped in Explorer or another app.
 */
function dragOf(asset: SfxAsset, scope: LibraryScope = 'sfx', files?: readonly string[]): React.HTMLAttributes<HTMLDivElement> {
  return {
    draggable: true,
    onDragStart: (e) => {
      if (e.altKey && canDragOutFiles() && startNativeFileDrag(files?.length ? files : [asset.path])) {
        clearResourceDrag();
        e.dataTransfer.effectAllowed = 'copy';
        return;
      }
      const secs = asset.duration > 0 ? asset.duration : 0;
      setResourceDragData(e.dataTransfer, {
        /* where it would land: the sound is copied into the project as it is dropped (lib/resource-drag `bring`), so the
           path a drop writes is the one the copy lands at, not the folder it came from */
        path: `assets/audio/${scope === 'music' ? 'music' : 'sfx'}/${asset.name}`,
        bring: asset.path,
        name: asset.name,
        kind: 'audio',
        ...(secs ? { durationMs: Math.round(secs * 1000) } : {}),
        size: asset.size,
      });
      dragPicture(e);
      e.dataTransfer.effectAllowed = 'copyMove';
    },
    onDragEnd: () => clearResourceDrag(),
  };
}

/** What both views say of a sound. */
interface SfxRowProps {
  asset: SfxAsset;
  /** it is the one being heard */
  playing: boolean;
  /** it was tried and could not be played */
  failed: boolean;
  /** the one last clicked or put in */
  picked: boolean;
  /** in the panel's selection (Ctrl / Shift / a drag across the list) */
  selected?: boolean;
  /** a press on the row: the panel reads Ctrl / Shift from the event to pick, toggle or extend */
  onSelect?: (e: React.MouseEvent) => void;
  /** how far it has been heard, 0..1 (`LazyWaveform` lights that share of the bars) */
  played?: number;
  onPlay: () => void;
  /** a click opens the preview (waveform, the part to put in); without it a click plays, as before */
  onPreview?: () => void;
  /** absent when the panel has nowhere to put it (no importer was given): its "+" is then not there */
  onAdd?: () => void;
  /** 候选模式（P-003 浮层）：服务端 match 的派生量；有它行内加时长差与「时长相近」标签 */
  candidate?: { durationDiff: number; semanticScore?: number | null; matchSource?: string };
  /** 候选模式的「插入」；与 onAdd 互不依赖（面板无它、浮层无 onAdd） */
  onInsert?: () => void;
  /** 这套行属于哪套库：决定拖进工程时落在 assets/audio/sfx 还是 assets/audio/music */
  scope?: LibraryScope;
  /** ⌥/Alt 拖出时交给系统的真实文件：选中的这些（默认就它自己的） */
  files?: readonly string[];
}

export function SfxRow({ asset, playing, failed, picked, selected = false, onSelect, played = 0, onPlay, onPreview, onAdd, candidate, onInsert, scope = 'sfx', files }: SfxRowProps) {
  const t = useT();
  const near = !!candidate && candidate.durationDiff <= NEAR_DIFF_S;
  return (
    <div
      {...dragOf(asset, scope, files)}
      data-sfx-row={asset.id}
      aria-label={asset.name}
      aria-selected={selected}
      className={`group grid h-[58px] cursor-default select-none grid-cols-[24px_minmax(0,1fr)] items-center gap-2.5 rounded-[8px] px-2 ${selected ? 'ring-1 ring-inset ring-[var(--accent)]' : ''} ${picked || playing || selected ? 'bg-[var(--bg-field)]' : 'hover:bg-[var(--bg-field)]'}`}
      onClick={(e) => {
        if (e.detail > 1) return;
        onSelect?.(e);
        if (!(e.ctrlKey || e.metaKey || e.shiftKey)) (onPreview ?? onPlay)();
      }}
    >
      {/* play and pause, of the drawer's round buttons */}
      <button
        type="button"
        aria-label={playing ? t('audioWork.sfxLib.pause') : t('audioWork.sfxLib.play')}
        aria-pressed={playing}
        onClick={(e) => { e.stopPropagation(); onPlay(); }}
        className={`${ROUND} grid text-[var(--text)] ${playing ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--bg-hover)]'}`}
      >
        {playing ? <Pause size={11} fill="currentColor" /> : <Play size={11} fill="currentColor" className="translate-x-px" />}
      </button>
      <span className="flex min-w-0 flex-col justify-center gap-1">
        <span className="flex h-[17px] min-w-0 items-center gap-2">
          <span className={`truncate text-[13px] font-medium ${picked || playing ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>{asset.name}</span>
          {asset.folder ? <span className="hidden min-w-0 shrink truncate text-[11px] text-[var(--text-faint)] sm:inline">{asset.folder}</span> : null}
          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">{lengthText(asset.duration)}</span>
          {asset.size > 0 ? <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">{sizeText(asset.size)}</span> : null}
          {asset.ext ? <span className="shrink-0 rounded-[6px] bg-[var(--bg-pressed)] px-1 text-[10px] uppercase leading-[14px] text-[var(--text-muted)]">{asset.ext}</span> : null}
          {near ? <span className="shrink-0 rounded-[6px] bg-[var(--bg-pressed)] px-1 text-[10px] leading-[14px] text-[var(--text-muted)]">{t('audioWork.sfxMatch.nearLength')}</span> : null}
          {onInsert ? (
            <button type="button" aria-label={t('audioWork.sfxMatch.insert')}
              onClick={(e) => { e.stopPropagation(); onInsert(); }}
              className="shrink-0 rounded-[6px] bg-[var(--accent)] px-2 text-[11px] font-medium leading-[20px] text-[var(--on-accent)]">
              {t('audioWork.sfxMatch.insert')}
            </button>
          ) : null}
          {onAdd ? (
            <button type="button" aria-label={t('audioWork.sfxLib.addToTimeline')} title={t('audioWork.sfxLib.addToTimeline')}
              onClick={(e) => { e.stopPropagation(); onAdd(); }}
              className={`${ROUND} ${ADD_COLOR} ${picked ? 'grid' : 'invisible grid group-hover:visible focus-visible:visible'}`}>
              <Plus size={12} strokeWidth={2.6} />
            </button>
          ) : null}
        </span>
        <span className="flex h-4 min-w-0 items-center gap-2">
          {candidate ? <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">{t('audioWork.sfxMatch.durationDiff').replace('{d}', candidate.durationDiff.toFixed(1))}</span> : null}
          {failed
            ? <span className="truncate text-[11px] text-[var(--err)]">{t('audioWork.sfxLib.playFailed').replace('{name}', asset.name)}</span>
            : <LazyWaveform id={asset.id} scope={scope} played={played} className="h-4 min-w-0 flex-1" />}
        </span>
      </span>
    </div>
  );
}

/**
 * The same sound as a tile of the grid: its waveform over its name and length, heard and put in from here. Its
 * waveform is drawn across the whole of the sound (the peaks loader's own reading), so what it shows maps to time.
 */
export function SfxCard({ asset, playing, failed, picked, selected = false, onSelect, played = 0, onPlay, onPreview, onAdd, scope = 'sfx', files }: SfxRowProps) {
  const t = useT();
  return (
    <div
      {...dragOf(asset, scope, files)}
      data-sfx-card={asset.id}
      aria-label={asset.name}
      aria-selected={selected}
      title={asset.name}
      className={`group flex h-24 cursor-default select-none flex-col gap-1 rounded-[8px] border p-2 ${selected ? 'ring-1 ring-[var(--accent)]' : ''} ${picked || playing ? 'border-[var(--accent)] bg-[var(--bg-field)]' : 'border-[var(--border)] bg-[var(--bg-raised)] hover:bg-[var(--bg-field)]'}`}
      onClick={(e) => {
        if (e.detail > 1) return;
        onSelect?.(e);
        if (!(e.ctrlKey || e.metaKey || e.shiftKey)) (onPreview ?? onPlay)();
      }}
    >
      <span className="relative block h-9 min-h-0">
        {failed
          ? <span className="line-clamp-2 text-[11px] leading-tight text-[var(--err)]">{t('audioWork.sfxLib.playFailed').replace('{name}', asset.name)}</span>
          : <LazyWaveform id={asset.id} scope={scope} played={played} className="h-9" />}
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          aria-label={playing ? t('audioWork.sfxLib.pause') : t('audioWork.sfxLib.play')}
          aria-pressed={playing}
          onClick={(e) => { e.stopPropagation(); onPlay(); }}
          className={`${ROUND} grid text-[var(--text)] ${playing ? 'bg-[var(--bg-pressed)]' : 'bg-[var(--bg-hover)]'}`}
        >
          {playing ? <Pause size={11} fill="currentColor" /> : <Play size={11} fill="currentColor" className="translate-x-px" />}
        </button>
        <span className={`min-w-0 flex-1 truncate text-[12px] font-medium ${picked || playing ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>{asset.name}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">{lengthText(asset.duration)}</span>
        {onAdd ? (
          <button type="button" aria-label={t('audioWork.sfxLib.addToTimeline')} title={t('audioWork.sfxLib.addToTimeline')}
            onClick={(e) => { e.stopPropagation(); onAdd(); }}
            className={`${ROUND} ${ADD_COLOR} ${picked ? 'grid' : 'invisible grid group-hover:visible focus-visible:visible'}`}>
            <Plus size={12} strokeWidth={2.6} />
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** A length as its row says it: 0.7s under ten seconds, 12s under a minute, else 1:04. */
function lengthText(seconds: number): string {
  if (!(seconds > 0)) return '--';
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

/** A size as people read it: 96 KB, 1.4 MB. */
function sizeText(bytes: number): string {
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
}
