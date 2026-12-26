/**
 * 音效库的左栏：目录树 + 标签轨 + 目录治理（新建 / 改名 / 移动 / 删除 / 拖入导入）。
 *
 * 从 `SfxLibraryPanel` 拆出来的一块（面板 §5.1 拆分，A1-03）：这一块自己持有
 * 「树怎么展开、右键菜单、改名草稿、删除确认」这些纯目录状态；面板只拿
 * `folder`（当前浏览哪个目录）与 `root`（它属于哪个根），其余一概不关心。
 *
 * 边界（改动前先读）：
 *  - **不取列表**：素材页仍由面板按 `folder / tagFilter / q` 去取；
 *  - **不猜服务端**：建 / 改名 / 移动 / 删的错误原样交给面板挂状态条；
 *  - 写操作（导入 / 移动 / 删除 / 新建）完成后用 `onChanged()` 让面板把列表重取一遍，
 *    同时自己把受影响的根目录重读一次。
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, FolderPlus, X } from 'lucide-react';
import { useT } from '@/i18n';
import { peekResourceDrag, readResourceDragData } from '@/lib/resource-drag';
import { Card, CardActions, CardButton } from '../../Card';
import {
  createFolder, deleteFolder, folderStats, listFolders, moveAsset, moveFolder, removeRoot, renameFolder,
  type LibraryScope, type SfxFolder, type SfxRoot,
} from './lib/api';
import { baseName, bytesText, FOLDER_MIME, hasFolderDrag, isFileDrag, readFolderDrag } from './lib/sfxDrag';

/* the folder rail's width: wide enough for a whole Eagle root name at first, and the person can drag it wider */
const RAIL_KEYS = { sfx: 'openfilm.sfxLibrary.railWidth', music: 'openfilm.musicLibrary.railWidth' } as const;
const RAIL_MIN = 132;
const RAIL_MAX = 460;
const RAIL_DEFAULT = 240;
function railAtStart(scope: LibraryScope): number {
  try {
    const held = Number(localStorage.getItem(RAIL_KEYS[scope]));
    return Number.isFinite(held) && held >= RAIL_MIN && held <= RAIL_MAX ? held : RAIL_DEFAULT;
  } catch { return RAIL_DEFAULT; }
}

/** 展开态 / 拖放目标的键：根目录用其路径，文件夹用「根 + 相对路径」，两者不会撞。 */
const openKey = (root: string, rel: string) => `${root}\u0000${rel}`;

export interface SfxFolderRailProps {
  scope: LibraryScope;
  roots: readonly SfxRoot[];
  /** 当前浏览的目录（'' 是全库） */
  folder: string;
  /** 面板的写操作计数：一变就把已展开的根目录重读一遍 */
  round: number;
  /** 标签轨（面板渲染后塞进左栏底部；标签状态仍归面板） */
  tagRail?: React.ReactNode;
  /** 面板把「浏览目录」交给自己 */
  onPick: (folder: string, root: string) => void;
  onProblem: (message: string | null) => void;
  onNote: (message: string | null) => void;
  /** 目录结构 / 素材位置变了：面板把列表重取一遍 */
  onChanged: () => void;
  /** 右键「从这里导入」：面板弹系统的多选文件对话框并跑导入 */
  onImportFiles: (root: string, rel: string) => void;
  /** 系统文件落在目录上：面板负责拿绝对路径并跑导入 */
  onDropFiles: (e: React.DragEvent, root: string, at: string) => void;
  onClearSelection: () => void;
  /** 根目录登记变了（解除登记）：面板重读根清单 */
  onReloadRoots: () => void;
  /** 是不是正在把一个文件夹拖去别处（面板状态条据此显示「正在移动…」） */
  onFolderMovingChange?: (moving: boolean) => void;
}

export function SfxFolderRail(props: SfxFolderRailProps) {
  const t = useT();
  const { scope, roots, folder, round, onPick, onProblem, onNote,
    onChanged, onImportFiles, onDropFiles, onClearSelection, onReloadRoots, onFolderMovingChange } = props;

  const [railWidth, setRailWidth] = React.useState(() => railAtStart(scope));
  React.useEffect(() => { setRailWidth(railAtStart(scope)); }, [scope]);

  /* 左侧树：哪些根 / 文件夹展开了、每个根下的子文件夹（空目录也在内）、正在行内新建的那一层 */
  const [openRoots, setOpenRoots] = React.useState<Record<string, boolean>>({});
  const [openFolders, setOpenFolders] = React.useState<Record<string, boolean>>({});
  const [tree, setTree] = React.useState<Record<string, SfxFolder[]>>({});
  const [creating, setCreating] = React.useState<{ root: string; rel: string } | null>(null);
  const [draft, setDraft] = React.useState('');
  /* 文件夹的右键菜单（导入 / 重命名 / 删除） */
  const [menu, setMenu] = React.useState<{ x: number; y: number; root: string; rel: string } | null>(null);
  const [dropAt, setDropAt] = React.useState<string | null>(null);
  /* 正在改名的文件夹与它的草稿 */
  const [renaming, setRenaming] = React.useState<{ root: string; rel: string } | null>(null);
  const [renameDraft, setRenameDraft] = React.useState('');
  /* 删除文件夹的确认框：先看规模，再二选一；永久删除还要输入名字 */
  const [folderConfirm, setFolderConfirm] = React.useState<{
    root: string; rel: string; name: string; files: number; bytes: number;
    step: 'choice' | 'permanent'; typed: string; busy: boolean;
  } | null>(null);
  /* 正在移动的文件夹（防连点） */
  const [folderMoving, setFolderMoving] = React.useState<{ root: string; from: string } | null>(null);
  /* 面板状态条要知道「正在移动」：把这份状态抬给面板（它渲染在列表上方） */
  React.useEffect(() => { onFolderMovingChange?.(folderMoving !== null); }, [folderMoving, onFolderMovingChange]);
  /* 哪些根真的读过树：round 变化时只重读这些（没展开的根不必读） */
  const loaded = React.useRef<Set<string>>(new Set());

  /* 换 scope（音效 / 音乐是两棵树）：把树上的状态全部丢掉 */
  React.useEffect(() => {
    loaded.current.clear();
    setTree({});
    setOpenRoots({});
    setOpenFolders({});
    setCreating(null);
    setMenu(null);
    setRenaming(null);
    setFolderConfirm(null);
  }, [scope]);

  /* 一个根下的子文件夹（含空目录）：展开时读一次，新建 / 删除 / 移动后再读一次 */
  const loadTree = React.useCallback((root: string) => {
    loaded.current.add(root);
    void listFolders(root, scope).then((found) => {
      setTree((held) => ({ ...held, [root]: found }));
    }, (error) => {
      onProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError'));
    });
  }, [t, scope, onProblem]);

  /* 面板那边有写操作（导入 / 移动素材 / 删素材 / 重扫落定）：已展开的树跟着重读 */
  React.useEffect(() => {
    for (const root of loaded.current) loadTree(root);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [round]);

  /* 平清单按父路径分组：每层只画自己的直接子文件夹 */
  const children = React.useMemo(() => {
    const map: Record<string, Record<string, SfxFolder[]>> = {};
    for (const [root, list] of Object.entries(tree)) {
      const parented: Record<string, SfxFolder[]> = { '': [] };
      for (const one of list) {
        const cut = one.path.lastIndexOf('/');
        const parent = cut < 0 ? '' : one.path.slice(0, cut);
        (parented[parent] ??= []).push(one);
      }
      map[root] = parented;
    }
    return map;
  }, [tree]);

  const toggleRoot = (root: string) => {
    const on = !openRoots[root];
    setOpenRoots((held) => ({ ...held, [root]: on }));
    if (on && !tree[root]) loadTree(root);
  };

  const toggleFolder = (root: string, rel: string) => {
    setOpenFolders((held) => ({ ...held, [openKey(root, rel)]: !held[openKey(root, rel)] }));
  };

  /* 行内新建：先把那一层张开，输入框才落在它下面 */
  const startCreate = (root: string, rel: string) => {
    onProblem(null);
    setDraft('');
    setCreating({ root, rel });
    if (rel) setOpenFolders((held) => ({ ...held, [openKey(root, rel)]: true }));
    else {
      setOpenRoots((held) => ({ ...held, [root]: true }));
      if (!tree[root]) loadTree(root);
    }
  };

  const cancelCreate = () => {
    setCreating(null);
    setDraft('');
  };

  /* 名字不在这里判：重名 / 非法字符 / 保留名都让服务端说，中文错误原样摆出来 */
  const submitCreate = (root: string, rel: string) => {
    const name = draft.trim();
    if (!name) {
      cancelCreate();
      return;
    }
    onProblem(null);
    void createFolder(root, rel ? `${rel}/${name}` : name, scope).then(() => {
      cancelCreate();
      loadTree(root);
    }, (error) => onProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
  };

  /* 素材卡片拖到文件夹（或根）上：move 之后服务端已重扫，这里只重读一次 */
  const dropOn = (e: React.DragEvent, root: string, to: string) => {
    const carried = readResourceDragData(e.dataTransfer) ?? peekResourceDrag();
    const from = carried?.bring;
    if (!from) return;
    e.preventDefault();
    e.stopPropagation();
    setDropAt(null);
    onProblem(null);
    void moveAsset(root, from, to, scope).then(() => {
      loadTree(root);
      onChanged();
    }, (error) => onProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
  };

  /**
   * 把一个文件夹拖到另一个文件夹（to = '' 是根）。
   * 同层 / 同位置直接忽略；成功后刷新树、把当前浏览目录改到新前缀（round 顺带清页缓存）。
   */
  const moveFolderNow = (carried: { root: string; path: string }, to: string) => {
    if (folderMoving) return;
    const parent = carried.path.includes('/') ? carried.path.slice(0, carried.path.lastIndexOf('/')) : '';
    if (parent === to) return;
    const name = carried.path.split('/').pop() ?? carried.path;
    setFolderMoving({ root: carried.root, from: carried.path });
    onProblem(null);
    void moveFolder(carried.root, carried.path, to, scope).then((done) => {
      setFolderMoving(null);
      onNote(t('audioWork.sfxLib.folderMoved')
        .replace('{name}', name)
        .replace('{to}', done.to || baseName(carried.root)));
      if (folder === carried.path || folder.startsWith(`${carried.path}/`)) {
        onPick(done.to + folder.slice(carried.path.length), carried.root);
      }
      loadTree(carried.root);
      onChanged();
    }, (error) => {
      setFolderMoving(null);
      const why = error instanceof Error ? error.message : '';
      onProblem(why || t('audioWork.sfxLib.folderMoveFailed').replace('{why}', t('audioWork.sfxLib.genericError')));
    });
  };

  const dragOver = (e: React.DragEvent, key: string) => {
    if (!peekResourceDrag()?.bring) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropAt !== key) setDropAt(key);
  };

  /* 解除登记（E-P3-14）：只停扫描，已入库条目保留；树与选中项一起丢掉 */
  const removeRegisteredRoot = (at: string) => {
    onProblem(null);
    void removeRoot(at, scope).then(() => {
      loaded.current.delete(at);
      setTree((held) => {
        const next = { ...held };
        delete next[at];
        return next;
      });
      setOpenRoots((held) => ({ ...held, [at]: false }));
      onPick('', '');
      onReloadRoots();
      onChanged();
    }, () => onProblem(t('audioWork.sfxLib.genericError')));
  };

  /* 右键菜单：点别处 / 滚动 / Esc 关掉 */
  React.useEffect(() => {
    if (!menu) return undefined;
    const away = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('[data-sfx-folder-menu]')) return;
      setMenu(null);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('scroll', away, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('scroll', away, true);
      document.removeEventListener('keydown', key);
    };
  }, [menu]);

  /* ---------------------------------------------------------------- 文件夹治理 */

  const beginRename = (root: string, rel: string) => {
    setMenu(null);
    onProblem(null);
    setRenameDraft(rel.split('/').pop() ?? rel);
    setRenaming({ root, rel });
  };
  const cancelRename = () => {
    setRenaming(null);
    setRenameDraft('');
  };
  const submitRename = (root: string, rel: string) => {
    const name = renameDraft.trim();
    const old = rel.split('/').pop() ?? rel;
    if (!name || name === old) {
      cancelRename();
      return;
    }
    const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const next = parent ? `${parent}/${name}` : name;
    onProblem(null);
    void renameFolder(root, rel, name, scope).then(() => {
      setRenaming(null);
      if (folder === rel || folder.startsWith(`${rel}/`)) onPick(next + folder.slice(rel.length), root);
      loadTree(root);
    }, (error) => onProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
  };

  const askDeleteFolder = (root: string, rel: string) => {
    setMenu(null);
    onProblem(null);
    const name = rel.split('/').pop() ?? rel;
    setFolderConfirm({ root, rel, name, files: 0, bytes: 0, step: 'choice', typed: '', busy: true });
    void folderStats(root, rel, scope).then((stats) => {
      setFolderConfirm((now) => (now && now.root === root && now.rel === rel
        ? { ...now, files: stats.files, bytes: stats.bytes, busy: false }
        : now));
    }, () => {
      /* 数不出来不妨碍删：仍给二选一，只是不报规模 */
      setFolderConfirm((now) => (now && now.root === root && now.rel === rel ? { ...now, busy: false } : now));
    });
  };
  const removeFolderNow = (mode: 'index' | 'delete') => {
    const target = folderConfirm;
    if (!target || target.busy) return;
    setFolderConfirm((now) => (now ? { ...now, busy: true } : now));
    onProblem(null);
    void deleteFolder(target.root, target.rel, { mode }, scope).then(() => {
      setFolderConfirm(null);
      loadTree(target.root);
      if (folder === target.rel || folder.startsWith(`${target.rel}/`)) onPick('', '');
      onClearSelection();
      onChanged();
    }, (error) => {
      setFolderConfirm((now) => (now ? { ...now, busy: false } : now));
      onProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError'));
    });
  };

  /* 删除文件夹的确认框：Esc 收起（永久删除那一步不允许在忙时收起） */
  React.useEffect(() => {
    if (!folderConfirm) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (!folderConfirm.busy) setFolderConfirm(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [folderConfirm]);

  /* drag the seam beside the folder rail: the list keeps its room, the rail takes what is dragged, 132–460px */
  const beginRailResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = railWidth;
    let width = startWidth;
    let ended = false;
    const move = (event: PointerEvent) => {
      width = Math.max(RAIL_MIN, Math.min(RAIL_MAX, startWidth + event.clientX - startX));
      setRailWidth(width);
    };
    const end = () => {
      if (ended) return;
      ended = true;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      try { localStorage.setItem(RAIL_KEYS[scope], String(width)); } catch { /* kept for this time only */ }
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const keepRailWidth = (width: number) => {
    const next = Math.max(RAIL_MIN, Math.min(RAIL_MAX, width));
    setRailWidth(next);
    try { localStorage.setItem(RAIL_KEYS[scope], String(next)); } catch { /* kept for this time only */ }
  };

  /* 行内新建的输入：Enter 交给服务端建、Esc 收起；不合法的名字由服务端回中文，原样挂在状态条上 */
  const createForm = (root: string, rel: string) => {
    const depth = rel ? rel.split('/').length : 0;
    return (
      <form key={`new-${openKey(root, rel)}`} onSubmit={(e) => { e.preventDefault(); submitCreate(root, rel); }}
        style={{ paddingLeft: 6 + (depth + 1) * 10 }} className="flex items-center py-0.5 pr-1">
        <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cancelCreate(); } }}
          placeholder={t('audioWork.sfxLib.newFolderName')} aria-label={t('audioWork.sfxLib.newFolderName')}
          className="h-6 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]" />
      </form>
    );
  };

  const eagleRoot = (at: string): boolean => Boolean(roots.find((root) => root.path === at)?.eagle);

  const renderLevel = (root: string, parent: string): React.ReactNode =>
    (children[root]?.[parent] ?? []).map((one) => renderFolder(root, one));

  /* 一层文件夹：缩进按层级、点名字只筛这一层，右键导入 / 重命名 / 删除，拖放落到这一层 */
  const renderFolder = (root: string, one: SfxFolder): React.ReactNode => {
    const eagle = eagleRoot(root);
    const key = openKey(root, one.path);
    const on = Boolean(openFolders[key]);
    const kids = children[root]?.[one.path] ?? [];
    const selected = folder === one.path;
    const editing = renaming?.root === root && renaming.rel === one.path;
    return (
      <React.Fragment key={key}>
        <div
          style={{ paddingLeft: 4 + one.depth * 10 }}
          draggable={!eagle && !editing}
          onDragStart={(e) => {
            if (eagle || editing) return;
            /* 只写自定义 MIME：素材拖拽（resource-drag）与文件夹移动互不误判 */
            e.dataTransfer.setData(FOLDER_MIME, JSON.stringify({ root, path: one.path }));
            e.dataTransfer.effectAllowed = 'move';
            e.stopPropagation();
          }}
          onContextMenu={(e) => { if (eagle) return; e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, root, rel: one.path }); }}
          onDragOver={(e) => {
            if (eagle) return;
            if (hasFolderDrag(e.dataTransfer)) {
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              if (dropAt !== key) setDropAt(key);
              return;
            }
            if (isFileDrag(e.dataTransfer)) {
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'copy';
              setDropAt(key);
              return;
            }
            dragOver(e, key);
          }}
          onDragLeave={() => setDropAt((held) => (held === key ? null : held))}
          onDrop={(e) => {
            if (eagle) return;
            const carried = readFolderDrag(e.dataTransfer);
            if (carried) {
              e.preventDefault();
              e.stopPropagation();
              setDropAt(null);
              if (carried.root === root) moveFolderNow(carried, one.path);
              return;
            }
            if (isFileDrag(e.dataTransfer)) {
              onDropFiles(e, root, one.path);
              return;
            }
            dropOn(e, root, one.path);
          }}
          className={`group/row relative flex items-center rounded-[6px] ${dropAt === key ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}
        >
          <button type="button" onClick={() => toggleFolder(root, one.path)} aria-expanded={on} aria-label={one.name}
            className={`grid h-6 w-4 shrink-0 place-items-center ${kids.length ? 'text-[var(--text-faint)] hover:text-[var(--text)]' : 'invisible'}`}>
            {on ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          </button>
          {editing ? (
            <form className="min-w-0 flex-1 pr-1" onSubmit={(e) => { e.preventDefault(); submitRename(root, one.path); }}>
              <input autoFocus value={renameDraft} onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={cancelRename}
                onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cancelRename(); } }}
                aria-label={t('audioWork.sfxLib.renameFolder')}
                className="h-6 w-full min-w-0 rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[12px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]" />
            </form>
          ) : (
            <button type="button" onClick={() => onPick(one.path, root)} aria-pressed={selected} title={one.path}
              className={`min-w-0 flex-1 truncate py-1.5 pr-5 text-left text-[12px] ${selected ? 'font-semibold text-[var(--accent)]' : 'font-medium text-[var(--text)] hover:text-[var(--accent)]'}`}>
              {one.name}
            </button>
          )}
          {!editing ? (
            <button type="button" onClick={() => startCreate(root, one.path)} aria-label={t('audioWork.sfxLib.newFolder')} title={t('audioWork.sfxLib.newFolder')}
              className="absolute right-0 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-[6px] text-[var(--text-faint)] opacity-0 hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover/row:opacity-100">
              <FolderPlus size={11} />
            </button>
          ) : null}
        </div>
        {on ? (
          <>
            {renderLevel(root, one.path)}
            {creating?.root === root && creating.rel === one.path ? createForm(root, one.path) : null}
          </>
        ) : null}
      </React.Fragment>
    );
  };

  return (
    <>
      {/* the folders, all of them first; one dropped with its "×" (the index keeps what it walked) */}
      <nav aria-label={t('audioWork.sfxLib.foldersAriaLabel')} style={{ width: railWidth }}
        className="flex shrink-0 flex-col gap-1 overflow-y-auto border-r border-[var(--border)] px-2 pb-[calc(var(--drawer-under,0px)+10px)] pt-0.5">
        <RailLine on={!folder} label={t(scope === 'music' ? 'audioWork.musicLib.allMusic' : 'audioWork.sfxLib.allSounds')}
          onClick={() => onPick('', '')}>{t(scope === 'music' ? 'audioWork.musicLib.allMusic' : 'audioWork.sfxLib.allSounds')}</RailLine>
        {roots.map((root) => {
          const rootOpen = Boolean(openRoots[root.path]);
          const key = openKey(root.path, '');
          return (
            <React.Fragment key={root.path}>
              <div
                onContextMenu={(e) => { if (root.eagle) return; e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, root: root.path, rel: '' }); }}
                onDragOver={(e) => {
                  if (root.eagle) return;
                  if (hasFolderDrag(e.dataTransfer)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropAt !== key) setDropAt(key);
                    return;
                  }
                  if (isFileDrag(e.dataTransfer)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'copy';
                    setDropAt(key);
                    return;
                  }
                  dragOver(e, key);
                }}
                onDragLeave={() => setDropAt((held) => (held === key ? null : held))}
                onDrop={(e) => {
                  if (root.eagle) return;
                  const carried = readFolderDrag(e.dataTransfer);
                  if (carried) {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropAt(null);
                    if (carried.root === root.path) moveFolderNow(carried, '');
                    return;
                  }
                  if (isFileDrag(e.dataTransfer)) {
                    onDropFiles(e, root.path, '');
                    return;
                  }
                  dropOn(e, root.path, '');
                }}
                className={`group/root relative flex items-center rounded-[6px] ${dropAt === key ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}
              >
                <button type="button" onClick={() => toggleRoot(root.path)} aria-expanded={rootOpen} aria-label={baseName(root.path)} title={root.path}
                  className="grid h-6 w-4 shrink-0 place-items-center text-[var(--text-faint)] hover:text-[var(--text)]">
                  {rootOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>
                <button type="button" onClick={() => toggleRoot(root.path)} title={root.path}
                  className="min-w-0 flex-1 truncate py-1.5 pr-10 text-left text-[12px] font-medium text-[var(--text)] hover:text-[var(--accent)]">
                  {baseName(root.path)}
                  {root.eagle ? <span className="ml-1 rounded-[6px] bg-[var(--bg-pressed)] px-1 py-px text-[10px] font-semibold tracking-wide text-[var(--text-faint)]">EAGLE</span> : null}
                </button>
                <button type="button" onClick={() => startCreate(root.path, '')} aria-label={t('audioWork.sfxLib.newFolder')} title={t('audioWork.sfxLib.newFolder')}
                  className="absolute right-5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-[6px] text-[var(--text-faint)] opacity-0 hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover/root:opacity-100">
                  <FolderPlus size={11} />
                </button>
                <button type="button" onClick={() => removeRegisteredRoot(root.path)} aria-label={t('audioWork.sfxLib.removeFolder')} title={t('audioWork.sfxLib.removeFolder')}
                  className="absolute right-0 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full text-[var(--text-faint)] opacity-0 hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover/root:opacity-100">
                  <X size={11} strokeWidth={2.6} />
                </button>
              </div>
              {rootOpen ? (
                <>
                  {renderLevel(root.path, '')}
                  {creating?.root === root.path && creating.rel === '' ? createForm(root.path, '') : null}
                </>
              ) : null}
            </React.Fragment>
          );
        })}
        {/* 标签区：由面板渲染后塞进来（标签状态归面板，左栏只管位置） */}
        {props.tagRail}
      </nav>
      <div
        data-sfx-folder-resizer
        role="separator"
        aria-orientation="vertical"
        aria-label={t('audioWork.sfxLib.resizeFolders')}
        title={t('audioWork.sfxLib.resizeFolders')}
        tabIndex={0}
        aria-valuemin={RAIL_MIN}
        aria-valuemax={RAIL_MAX}
        aria-valuenow={railWidth}
        onPointerDown={beginRailResize}
        onDoubleClick={() => keepRailWidth(RAIL_DEFAULT)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          keepRailWidth(railWidth + (e.key === 'ArrowRight' ? 12 : -12));
        }}
        className="group relative z-10 -ml-px w-2 shrink-0 cursor-col-resize touch-none outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
      >
        <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[var(--border)] transition-colors group-hover:bg-[var(--accent)] group-focus-visible:bg-[var(--accent)]" />
      </div>
      {menu ? (
        <div data-sfx-folder-menu role="menu"
          style={{ left: Math.min(menu.x, window.innerWidth - 168), top: Math.min(menu.y, window.innerHeight - (menu.rel ? 116 : 52)) }}
          className="fixed z-50 min-w-[148px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-raised)] p-1 shadow-[var(--shadow-lg)]">
          <button type="button" role="menuitem"
            onClick={() => {
              const { root, rel } = menu;
              setMenu(null);
              onImportFiles(root, rel);
            }}
            className="w-full truncate rounded-[6px] px-2 py-1 text-left text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
            {t('audioWork.sfxLib.importFolderHere')}
          </button>
          {menu.rel ? (
            <button type="button" role="menuitem" onClick={() => beginRename(menu.root, menu.rel)}
              className="w-full truncate rounded-[6px] px-2 py-1 text-left text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
              {t('audioWork.sfxLib.renameFolder')}
            </button>
          ) : null}
          {menu.rel ? (
            <button type="button" role="menuitem" onClick={() => askDeleteFolder(menu.root, menu.rel)}
              className="w-full truncate rounded-[6px] px-2 py-1 text-left text-[12px] text-[var(--err)] hover:bg-[var(--bg-hover)]">
              {t('audioWork.sfxLib.deleteFolder')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 删文件夹：先看影响面，再二选一；连同文件删除要在输入框里打出文件夹名 */}
      {folderConfirm ? createPortal(
        <div
          className="fixed inset-0 z-[10100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          onClick={() => { if (!folderConfirm.busy) setFolderConfirm(null); }}
        >
          <div className="w-full max-w-[440px]" role="dialog" aria-modal="true" aria-label={folderConfirm.name}
            onClick={(e) => e.stopPropagation()}>
            <Card
              title={folderConfirm.step === 'permanent'
                ? t('audioWork.sfxLib.deleteFolderPermanentTitle').replace('{name}', folderConfirm.name)
                : t('audioWork.sfxLib.deleteFolderTitle').replace('{name}', folderConfirm.name)}
              body={[
                folderConfirm.busy
                  ? t('audioWork.sfxLib.folderStatsLoading')
                  : t('audioWork.sfxLib.deleteFolderFilesNote')
                    .replace('{n}', String(folderConfirm.files))
                    .replace('{size}', bytesText(folderConfirm.bytes)),
                folderConfirm.step === 'permanent'
                  ? t('audioWork.sfxLib.deleteFolderPermanentNote').replace('{n}', String(folderConfirm.files))
                  : t('audioWork.sfxLib.deleteFolderIndexHint'),
              ].join('\n')}
              onClose={() => { if (!folderConfirm.busy) setFolderConfirm(null); }}
            >
              {folderConfirm.step === 'permanent' ? (
                <div className="mt-2">
                  <input
                    autoFocus
                    value={folderConfirm.typed}
                    onChange={(e) => setFolderConfirm((now) => (now ? { ...now, typed: e.target.value } : now))}
                    placeholder={folderConfirm.name}
                    aria-label={t('audioWork.sfxLib.deleteFolderPermanentNote').replace('{n}', String(folderConfirm.files))}
                    className="h-8 w-full rounded-[6px] bg-[var(--bg-field)] px-2.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--err)]"
                  />
                </div>
              ) : null}
              <CardActions>
                <CardButton weight="quiet" disabled={folderConfirm.busy} onClick={() => setFolderConfirm(null)}>
                  {t('audioWork.sfxLib.cancel')}
                </CardButton>
                {folderConfirm.step === 'permanent' ? (
                  <>
                    <CardButton disabled={folderConfirm.busy}
                      onClick={() => setFolderConfirm((now) => (now ? { ...now, step: 'choice', typed: '' } : now))}>
                      {t('audioWork.sfxLib.back')}
                    </CardButton>
                    <CardButton weight="danger"
                      disabled={folderConfirm.busy || folderConfirm.typed.trim() !== folderConfirm.name}
                      onClick={() => removeFolderNow('delete')}>
                      {t('audioWork.sfxLib.deleteFolderPermanentAction')}
                    </CardButton>
                  </>
                ) : (
                  <>
                    <CardButton disabled={folderConfirm.busy} onClick={() => removeFolderNow('index')}>
                      {t('audioWork.sfxLib.deleteFolderOnlyIndex')}
                    </CardButton>
                    <CardButton weight="danger" disabled={folderConfirm.busy}
                      onClick={() => setFolderConfirm((now) => (now ? { ...now, step: 'permanent', typed: '' } : now))}>
                      {t('audioWork.sfxLib.deleteFolderWithFiles')}
                    </CardButton>
                  </>
                )}
              </CardActions>
            </Card>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}

/** A line of the folders: the one shown in the accent; its own folder dropped with the "×" under the pointer. */
function RailLine({ on, label, onClick, children }: {
  on: boolean; label: string; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <span className={`group/root flex items-center rounded-[6px] ${on ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>
      <button type="button" onClick={onClick} aria-pressed={on} title={label}
        className={`min-w-0 flex-1 truncate px-2.5 py-1.5 text-left text-[12px] ${on ? 'font-semibold' : 'font-medium hover:text-[var(--accent)]'}`}>
        {children}
      </button>
    </span>
  );
}

export default SfxFolderRail;
