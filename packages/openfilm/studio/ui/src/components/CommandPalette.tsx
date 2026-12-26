/**
 * 命令面板：一个输入框同时管两件事——跑编辑器的命令，和在这台电脑上找文件。
 *
 * 打上字就问本机的 Everything（主进程的 `computerSearch`，只回图片、音频、视频），下面接着列出来；点一条或回车
 * 就按素材面板自己的导入搬进工程（复制一份进 `assets`），不另开窗口、不建第二套导入路径。另有一条「选择文件夹」，
 * 整个文件夹一起导入。没有 Everything 或它没在运行时，照主进程的原话说清是哪一种，并给一下「打开 / 一键下载」。
 *
 * 浏览器里没有 `computerSearch`：面板只管命令，和原来的样子一样。
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { CornerDownLeft, FileAudio, FileImage, FileVideo, FolderPlus, Loader2, Search } from 'lucide-react';
import { useT } from '@/i18n';
import type { HostComputerSearch, HostSearchAnswer } from '@/lib/host';
import { allSearchKinds, countOf, hitLines, machineNoteKey, SEARCH_KINDS, sizeText, toggleSearchKind, type SearchKind } from '@/lib/computer-search';
import { buildPaletteRows, filterPaletteCommands, folderRowMatches, moveRowIndex, type PaletteCommand, type PaletteRow } from '@/lib/palette-items';

export type { PaletteCommand };
export { filterPaletteCommands };

const KIND_ICON: Record<SearchKind, React.ComponentType<{ size?: number; className?: string }>> = {
  image: FileImage,
  audio: FileAudio,
  video: FileVideo,
};

/** How many files one search asks for (Everything's own ordering is kept). */
const FILE_LIMIT = 20;

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: readonly PaletteCommand[];
  /** 本机搜索（`studioHost.computerSearch`）：没有它，面板只管命令。 */
  computer?: HostComputerSearch | null;
  /** 把本机的一个文件搬进工程（素材面板自己的导入）；抛错就是失败。 */
  onImportFile?: (path: string) => Promise<unknown>;
  /** 问一个人要哪个文件夹；取消是 null。 */
  onChooseFolder?: () => Promise<string | null>;
  /** 把整个文件夹搬进工程。 */
  onImportFolder?: (path: string) => Promise<unknown>;
}

export function CommandPalette({ open, onClose, commands, computer = null, onImportFile, onChooseFolder, onImportFolder }: CommandPaletteProps) {
  const t = useT();
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const [kinds, setKinds] = React.useState<SearchKind[]>(() => allSearchKinds());
  const [answer, setAnswer] = React.useState<HostSearchAnswer | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [added, setAdded] = React.useState<Record<string, 'busy' | 'done'>>({});
  const [choosing, setChoosing] = React.useState(false);
  const [fixing, setFixing] = React.useState(false);
  const input = React.useRef<HTMLInputElement | null>(null);
  /* 一次只要最后一问的答案：先发的慢回答不许盖掉后发的 */
  const seq = React.useRef(0);

  const text = query.trim();
  const rows = React.useMemo<PaletteRow[]>(() => buildPaletteRows({
    commands, query, hits: answer?.items ?? [], kinds,
    showFolder: Boolean(computer && onChooseFolder && onImportFolder) && folderRowMatches(query),
  }), [answer, commands, computer, kinds, onChooseFolder, onImportFolder, query]);
  const note = text && computer ? machineNoteKey(answer) || (!rows.some((row) => row.row === 'file') && answer?.ok && answer.items.length ? 'noKind' : '') : '';

  const search = React.useCallback(async () => {
    const mine = ++seq.current;
    if (!computer || !text) { setAnswer(null); setBusy(false); return; }
    setBusy(true);
    try {
      const got = await computer.computer(text, FILE_LIMIT);
      if (mine === seq.current) setAnswer(got);
    } catch {
      if (mine === seq.current) setAnswer({ ok: false, items: [], counts: { image: 0, audio: 0, video: 0 }, reason: 'failed' });
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [computer, text]);

  React.useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    setAnswer(null);
    setBusy(false);
    setAdded({});
    const beat = window.setTimeout(() => input.current?.focus(), 0);
    return () => window.clearTimeout(beat);
  }, [open]);
  React.useEffect(() => {
    if (!open || !computer) return;
    const timer = window.setTimeout(() => { void search(); }, 320);
    return () => window.clearTimeout(timer);
  }, [open, computer, search]);
  React.useEffect(() => { setActive(0); }, [query]);
  React.useEffect(() => {
    setActive((was) => Math.min(was, Math.max(0, rows.length - 1)));
  }, [rows.length]);

  if (!open) return null;

  const move = (step: number) => {
    const next = moveRowIndex(rows.length, active, step);
    if (next < 0) return;
    setActive(next);
    document.getElementById(`command-palette-item-${rows[next]!.key}`)?.scrollIntoView({ block: 'nearest' });
  };

  const join = async (path: string) => {
    if (!onImportFile || added[path] === 'busy' || added[path] === 'done') return;
    setAdded((all) => ({ ...all, [path]: 'busy' }));
    try {
      await onImportFile(path);
      setAdded((all) => ({ ...all, [path]: 'done' }));
    } catch {
      setAdded((all) => { const next = { ...all }; delete next[path]; return next; });
    }
  };

  const chooseFolder = async () => {
    if (!onChooseFolder || !onImportFolder || choosing) return;
    setChoosing(true);
    try {
      const path = await onChooseFolder();
      if (path) await onImportFolder(path);
    } catch {
      /* the import's own notice says why (the media panel's toast) */
    } finally {
      setChoosing(false);
    }
  };

  const run = (row: PaletteRow | undefined) => {
    if (!row) return;
    if (row.row === 'command') {
      if (row.command.disabled) return;
      onClose();
      row.command.run();
      return;
    }
    if (row.row === 'folder') { void chooseFolder(); return; }
    void join(row.hit.path);
  };

  const settle = (note: string) => {
    if (!computer?.setup || fixing) return;
    setFixing(true);
    void computer.setup(note === 'notRunning' ? 'launch' : 'install')
      .then(() => { window.setTimeout(() => { void search(); }, 2000); })
      .catch(() => {})
      .finally(() => setFixing(false));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); return; }
    if (event.key === 'Enter') { event.preventDefault(); run(rows[active] ?? (rows.length === 1 ? rows[0] : undefined)); }
  };

  /* 分组标题：一列里命令 → 选择文件夹 → 本机文件，跨组时打一行小字 */
  const labelOf = (row: PaletteRow) => (row.row === 'command' ? t('commandPalette.commands') : row.row === 'folder' ? '' : t('commandPalette.machine'));

  return createPortal(
    <div data-command-palette-backdrop className="fixed inset-0 z-[320] flex items-start justify-center bg-black/35 pt-[10vh]"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t('commandPalette.title')} data-command-palette
        className="w-[min(680px,calc(100vw-32px))] overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl"
        onKeyDown={onKeyDown}>
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
          <Search size={15} className="shrink-0 text-[var(--text-muted)]" />
          <input ref={input} data-command-palette-input autoFocus value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('commandPalette.placeholder')} aria-label={t('commandPalette.placeholder')}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]" />
          {busy ? <Loader2 size={13} className="shrink-0 animate-spin text-[var(--text-faint)]" /> : null}
          <kbd className="shrink-0 rounded-[6px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--text-faint)]">Esc</kbd>
        </div>

        {/* 三类各多少：默认全开，关掉的一类不列 */}
        {computer ? (
          <div className="flex items-center gap-1 border-b border-[var(--border)] px-2.5 py-1.5">
            {SEARCH_KINDS.map((kind) => {
              const on = kinds.includes(kind);
              const Icon = KIND_ICON[kind];
              return (
                <button key={kind} type="button" data-palette-kind={kind} aria-pressed={on}
                  onClick={() => setKinds((was) => toggleSearchKind(was, kind))}
                  className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[12px] transition ${on ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'bg-[var(--bg-hover)] text-[var(--text-faint)] hover:text-[var(--text-muted)]'}`}>
                  <Icon size={12} />{t(`media.filter_${kind}`)}
                  <span className="tabular-nums text-[var(--text-faint)]">{countOf(answer, kind)}</span>
                </button>
              );
            })}
            <span className="ml-auto text-[11px] text-[var(--text-faint)]">{t('commandPalette.machineHint')}</span>
          </div>
        ) : null}

        <div role="listbox" aria-label={t('commandPalette.title')} className="max-h-[360px] overflow-y-auto p-1.5">
          {note ? (
            <div data-palette-note={note} className="mb-1 flex items-start gap-2 rounded-[6px] bg-[var(--bg-hover)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
              {busy && note === 'loading' ? <Loader2 size={13} className="mt-0.5 shrink-0 animate-spin" /> : null}
              <span className="min-w-0 flex-1">
                {t(`media.searchMachine${note.charAt(0).toUpperCase()}${note.slice(1)}`).replace('{q}', text)}
              </span>
              {(note === 'notRunning' || note === 'noEverything') && computer?.setup ? (
                <button type="button" data-palette-fix={note} disabled={fixing} onClick={() => settle(note)}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] bg-[var(--bg-pressed)] px-2 text-[12px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
                  {fixing ? <Loader2 size={11} className="animate-spin" /> : null}
                  {t(note === 'notRunning' ? 'media.searchMachineOpenEverything' : 'media.searchMachineInstallEverything')}
                </button>
              ) : null}
            </div>
          ) : null}

          {rows.length ? rows.map((row, index) => {
            const heading = labelOf(row);
            const previous = index > 0 ? labelOf(rows[index - 1]!) : '';
            const state = row.row === 'file' ? added[row.hit.path] : undefined;
            return (
              <React.Fragment key={row.key}>
                {heading && heading !== previous ? (
                  <div className="px-2.5 pb-0.5 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{heading}</div>
                ) : null}
                <button id={`command-palette-item-${row.key}`} type="button" role="option"
                  data-command-id={row.row === 'command' ? row.command.id : undefined}
                  data-palette-file={row.row === 'file' ? row.hit.path : undefined}
                  data-palette-folder={row.row === 'folder' ? '' : undefined}
                  aria-selected={index === active} aria-disabled={row.row === 'command' ? row.command.disabled : undefined}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => run(row)}
                  className={`flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left outline-none transition ${
                    index === active ? 'bg-[var(--bg-hover)]' : ''
                  } ${row.row === 'command' && row.command.disabled ? 'cursor-default opacity-60' : ''}`}>
                  {row.row === 'file' ? React.createElement(KIND_ICON[row.hit.kind], { size: 14, className: 'shrink-0 text-[var(--text-muted)]' })
                    : row.row === 'folder' ? <FolderPlus size={14} className="shrink-0 text-[var(--text-muted)]" /> : null}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-[var(--text)]">
                      {row.row === 'command' ? row.command.title : row.row === 'folder' ? t('commandPalette.folder') : hitLines(row.hit).name}
                    </span>
                    {row.row === 'command' ? (
                      row.command.subtitle || (row.command.disabled && row.command.hint) ? (
                        <span className="block truncate text-[12px] text-[var(--text-muted)]">{row.command.disabled ? row.command.hint : row.command.subtitle}</span>
                      ) : null
                    ) : row.row === 'folder' ? (
                      <span className="block truncate text-[12px] text-[var(--text-muted)]">{t('commandPalette.folderNote')}</span>
                    ) : (
                      <span className="block truncate text-[11px] text-[var(--text-faint)]" title={row.hit.path}>{hitLines(row.hit).where}</span>
                    )}
                  </span>
                  {row.row === 'file' ? (
                    <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-faint)]">{sizeText(row.hit.size)}</span>
                  ) : null}
                  {row.row === 'command' && row.command.shortcut ? (
                    <span className="shrink-0 rounded-[6px] border border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--text-faint)]">{row.command.shortcut}</span>
                  ) : null}
                  {row.row === 'file' && (state === 'busy' || state === 'done') ? (
                    <span className="shrink-0 text-[11px] text-[var(--text-faint)]">
                      {state === 'busy' ? <Loader2 size={11} className="animate-spin" /> : state === 'done' ? <span className="text-[var(--accent)]">✓</span> : null}
                    </span>
                  ) : null}
                  {index === active ? <CornerDownLeft size={13} className="shrink-0 text-[var(--text-faint)]" /> : null}
                </button>
              </React.Fragment>
            );
          }) : note ? null : (
            <div className="px-2.5 py-6 text-center text-[13px] text-[var(--text-muted)]">{t('commandPalette.empty')}</div>
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-[var(--border)] px-3 py-1.5 text-[11px] text-[var(--text-faint)]">
          <span>↑↓</span><span>{t('commandPalette.move')}</span>
          <span className="ml-auto">↵</span><span>{t('commandPalette.enter')}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
