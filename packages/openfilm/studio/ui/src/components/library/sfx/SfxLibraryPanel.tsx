/**
 * The person's own sounds (HHAiSFX's library, moved into the drawer): the folders they added on this computer, walked
 * into an index by Studio (studio/server/sfx-library.mjs), browsed, searched, played and dragged into the film.
 *
 * It stands wholly apart from OpenFilm's published library: its own folders, its own index, its own API (`./lib/api`),
 * never a thing of `@/lib/library`. Nothing is kept at the module's level, so a drawer closed and opened again drops
 * the page it held and its player with it.
 *
 * A page (80 rows) is all that is ever read, and only the rows in sight are drawn (VirtualList): the index is tens of
 * thousands of rows and is never held whole. Search goes to the server (its own index), a keystroke's 200 ms late.
 * Scan state is the scan-coordinator's shared one (`./lib/scan-coordinator`): the startup walk and this panel's
 * refresh are the same in-flight request, so neither doubles the server's work.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Download, FolderInput, FolderPlus, LayoutGrid, List, RotateCw, Search, Tag, Trash2, Upload, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { canDragOutFiles, exportFilesToFolder, peekResourceDrag, readResourceDragData } from '@/lib/resource-drag';
import { SelectionModel } from '@/lib/selection';
import { Empty } from '../icons';
import { StatusNote } from '../StatusNote';
import { Card, CardActions, CardButton } from '../../Card';
import { ConfirmDialog } from '../../ConfirmDialog';
import {
  addRoot, createFolder, deleteAssets, deleteFolder, fileUrl, folderStats, importAssets, libraryPage, listFolders,
  listRoots, listTags, moveAsset, moveFolder, moveMany, pickFiles, removeRoot, renameFolder, setAssetTags,
  type LibraryScope, type SfxAsset, type SfxFolder, type SfxPage, type SfxRoot, type SfxTag,
} from './lib/api';
import { createPageCache, pageKey } from './lib/pageCache';
import { scanOnce, useScanning, useUnreachableRoots } from './lib/scan-coordinator';
import { SFX_CARD_HEIGHT, SFX_ROW_HEIGHT, SfxCard, SfxRow } from './SfxRow';
import { VirtualList } from './VirtualList';
import { sfxWaveUrl } from '../audio/AudioPeakWave';
import type { AudioPreviewItem } from '../audio/AudioPreview';
import type { Player } from '../AudioList';

/* rows a page holds (the server's own default) */
const PAGE = 80;

/* where the list's view is kept on this computer; one place per library, so a rename cannot drift */
const VIEW_KEYS = { sfx: 'openfilm.sfxLibrary.view', music: 'openfilm.musicLibrary.view' } as const;
type SfxView = 'grid' | 'list';
function viewAtStart(scope: LibraryScope): SfxView {
  try { return localStorage.getItem(VIEW_KEYS[scope]) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
}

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

/* the grid's narrowest card, and the air between cards: the columns that fit the room are drawn */
const CARD_MIN = 148;
const GAP = 8;

/** One of the person's folders, as the server keeps them (roots.json). */
type Root = SfxRoot;

interface Page { items: SfxAsset[]; total: number; ready: boolean }

const FIRST: Page = { items: [], total: 0, ready: false };
const previewId = (asset: SfxAsset, scope: LibraryScope) => `local:${scope}:${asset.id}`;

/** 展开态 / 拖放目标的键：根目录用其路径，文件夹用「根 + 相对路径」，两者不会撞。 */
const openKey = (root: string, rel: string) => `${root}\u0000${rel}`;

/** 拖拽文件夹用的自定义 MIME：与素材拖拽（resource-drag）彻底分开，互不误判 */
const FOLDER_MIME = 'application/x-openfilm-folder';
/** 侧栏标签列表最多画多少条（其余靠搜索收窄），避免几千个标签把面板拖慢 */
const TAG_RENDER_MAX = 300;

/** 这次拖拽的是不是一个文件夹（dragover 阶段只能读 types，读不了内容） */
function hasFolderDrag(data: DataTransfer | null): boolean {
  return Boolean(data && Array.from(data.types).includes(FOLDER_MIME));
}

/** 读出文件夹拖拽携带的 { root, path }；不是文件夹拖拽 / 内容坏了都返回 null */
function readFolderDrag(data: DataTransfer | null): { root: string; path: string } | null {
  try {
    const raw = data?.getData(FOLDER_MIME) ?? '';
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { root?: unknown; path?: unknown };
    if (typeof parsed.root !== 'string' || typeof parsed.path !== 'string' || !parsed.path) return null;
    return { root: parsed.root, path: parsed.path };
  } catch { return null; }
}

/** 一条素材的绝对路径在根下的相对文件夹（'' 是根）；不在这个根里给 null。 */
function folderOfPath(at: string, root: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = norm(root);
  const full = norm(at);
  if (full === base) return '';
  if (!full.startsWith(`${base}/`)) return null;
  const rest = full.slice(base.length + 1);
  const cut = rest.lastIndexOf('/');
  return cut < 0 ? '' : rest.slice(0, cut);
}

/** 桌面壳给的文件的绝对路径（preload 暴露的 pathForFile）；浏览器里拿不到，返回 ''。 */
function nativePathOf(file: File): string {
  const native = (window as unknown as { openfilmNative?: { pathForFile?: (f: File) => string } }).openfilmNative;
  try {
    return native?.pathForFile?.(file) ?? '';
  } catch {
    return '';
  }
}

/** 从系统里拖进来的文件（而不是面板自己的素材拖拽）。 */
function isFileDrag(data: DataTransfer | null): boolean {
  return Boolean(data && Array.from(data.types).includes('Files'));
}

/** 一个字节数，按人读的样子：840 KB / 12.4 MB。 */
function bytesText(bytes: number): string {
  if (!(bytes > 0)) return '0 KB';
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

/**
 * E-P3-02/03/04：`addRoot` 之前的前端预校验。null = 通过；'duplicate' = 归一化后与已登记目录重复；
/**
 * 人选中的文件夹先归一：Explorer「复制文件地址」带的外层引号、`\\?\`（含 `\\?\UNC\`）前缀、末尾分隔符都去掉。
 * 服务端 sfx-library.mjs 的 normalizeRootPath 是同一口径。
 */
export function normalizeFolderPath(at: string): string {
  let text = String(at ?? '').trim();
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    text = text.slice(1, -1).trim();
  }
  if (/^\\\\\?\\UNC\\/i.test(text)) text = `\\\\${text.slice(8)}`;
  else if (text.startsWith('\\\\?\\')) text = text.slice(4);
  if (/^[a-zA-Z]:$/.test(text)) return text;
  return text.replace(/[\\/]+$/, '');
}

/**
 * 'duplicate' = 同一个根已经登记过；'invalid' = 空、UNC、非盘符绝对路径、超 260 字符、含 `<>:"|?*`。
 * 不合法就不发请求，中文提示由调用方按返回值取 key——服务端的英文报错永远不直接渲染。
 */
export function pathProblem(at: string, roots: readonly Root[]): 'duplicate' | 'invalid' | null {
  const path = normalizeFolderPath(at);
  if (!path) return 'invalid';
  if (path.startsWith('\\\\') || path.startsWith('//')) return 'invalid'; // UNC 不属于「本机文件夹」语义
  if (!/^[a-zA-Z]:[\\/]/.test(path)) return 'invalid';                    // Windows 盘符绝对路径语义
  if (path.length > 260) return 'invalid';
  /* 非法字符只查盘符之后：`D:` 的冒号是盘符分隔，不在文件名字符之列 */
  if (/[<>:"|?*]/.test(path.slice(2))) return 'invalid';
  /* 与已登记目录比较：去尾斜杠、正斜杠归一成反斜杠、大小写不敏感——与服务端 path.resolve 的归一口径一致 */
  const norm = (p: string) => p.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
  if (roots.some((root) => norm(root.path) === norm(path))) return 'duplicate';
  return null;
}

export function SfxLibraryPanel({ audioPlayer, onAdd, scope = 'sfx' }: { audioPlayer: Player<AudioPreviewItem>; onAdd?: (asset: SfxAsset) => void; scope?: LibraryScope }) {
  const t = useT();
  const [roots, setRoots] = React.useState<Root[]>([]);
  /* the folder shown ('' is all of them), the words typed and the words searched */
  const [folder, setFolder] = React.useState('');
  const [typed, setTyped] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState<Page>(FIRST);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  /* 语义检索的呈现态（§4.7.4）：semantic 请求在途 = loading（首用要下载模型）；
     服务端降级（结果里 matchSource=keyword）= fallback，降级不是错误 */
  const [semantic, setSemantic] = React.useState<'loading' | 'fallback' | null>(null);
  /* the folder's path typed by hand, when the system's picker is not there */
  const [typing, setTyping] = React.useState(false);
  const [path, setPath] = React.useState('');
  const [picked, setPicked] = React.useState<string | null>(null);
  /* the list's view (tiles or lines), and the room its box has: the grid's columns are read from it */
  const [view, setView] = React.useState<SfxView>(() => viewAtStart(scope));
  /* the folder rail, resizable so a long Eagle root and folder name are readable in full */
  const [railWidth, setRailWidth] = React.useState(() => railAtStart(scope));
  React.useEffect(() => { setRailWidth(railAtStart(scope)); }, [scope]);
  const [wide, setWide] = React.useState(0);
  /* 扫描态是共享单例的（启动扫描与本面板的刷新是同一次）；不可访问目录由协调器在落定后给出 */
  const scanning = useScanning();
  const unreachable = useUnreachableRoots();
  /* asks the list again: after a scan, or a folder added or dropped */
  const [round, setRound] = React.useState(0);
  const [room, setRoom] = React.useState(0);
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
  /* 从库里移出（只动索引）的确认框 */
  const [assetConfirm, setAssetConfirm] = React.useState<{ paths: string[]; count: number; trash: boolean } | null>(null);
  /* 「移动到…」的目标文件夹清单 */
  const [moving, setMoving] = React.useState(false);
  const [moveTargets, setMoveTargets] = React.useState<{ root: string; rel: string; label: string; depth: number }[] | null>(null);
  /* 导入：正在复制、系统文件落在列表上的高亮 */
  const [importing, setImporting] = React.useState(false);
  const [fileOver, setFileOver] = React.useState(false);
  /* 浏览的文件夹属于哪个根（'' 是全库）：导入要一个确切的落点 */
  const [folderRoot, setFolderRoot] = React.useState<string | null>(null);
  /* 标签：清单、当前筛选（多个为 AND）、清单里的搜索词、是否展开 */
  const [tags, setTags] = React.useState<SfxTag[]>([]);
  const [tagFilter, setTagFilter] = React.useState<string[]>([]);
  const [tagQuery, setTagQuery] = React.useState('');
  const [tagsOpen, setTagsOpen] = React.useState(true);
  /* 多选打标签的弹层、输入草稿与在途状态 */
  const [tagEditor, setTagEditor] = React.useState(false);
  const [tagDraft, setTagDraft] = React.useState('');
  const [tagBusy, setTagBusy] = React.useState(false);
  /* 正在移动的文件夹（防连点） */
  const [folderMoving, setFolderMoving] = React.useState<{ root: string; from: string } | null>(null);
  /* 页缓存：切走再切回同一目录 / 搜索时先给缓存的页，Eagle 式「即时」 */
  const pages = React.useRef(createPageCache<SfxPage>(12));
  const pageVersion = React.useRef<number | null>(null);

  /* 多选：锚点 + 集合，列表顺序按当前页的条目；选中态另存一份 state 供渲染 */
  const chooser = React.useRef(new SelectionModel());
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(() => new Set());
  const syncSelected = React.useCallback(() => setSelected(new Set(chooser.current.ids)), []);
  /* 框选：起点、位移、是否已经算过一帧 */
  const band = React.useRef<{
    x0: number; y0: number; add: boolean; active: boolean; frame: number; index0: number;
  } | null>(null);
  const [bandBox, setBandBox] = React.useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const shell = React.useRef<HTMLDivElement>(null);

  /* the page in flight, the list as the scroller's ask sees it, and the words and folder that ask belongs to */
  const generation = React.useRef(0);
  const asking = React.useRef(false);
  const live = React.useRef({ items: [] as SfxAsset[], total: 0, query: '', folder: '', tags: [] as string[] });
  live.current = { items: page.items, total: page.total, query, folder, tags: tagFilter };
  /* 扫描开始那一刻的条目总数：落定重取完成后拿差值报「已更新 n 个」 */
  const scanBefore = React.useRef<number | null>(null);
  const wasScanning = React.useRef(false);

  /* a page still on its way is dropped, whatever it answers */
  React.useEffect(() => () => { generation.current += 1; }, []);

  /* the words typed, once the person has stopped for 200 ms */
  React.useEffect(() => {
    if (typed.trim() === query) return undefined;
    const timer = window.setTimeout(() => setQuery(typed.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [typed, query]);

  /* 扫描落定（含启动自动扫描，面板开着时）：列表重取一次，由下面 page effect 完成后报 scanDone */
  React.useEffect(() => {
    if (wasScanning.current && !scanning) setRound((n) => n + 1);
    wasScanning.current = scanning;
  }, [scanning]);

  /* the folders, as they are on disk */
  const readRoots = React.useCallback(() => {
    let gone = false;
    void listRoots(scope).then((found) => {
      if (!gone) setRoots(found);
    }, () => {
      if (!gone) setProblem(t('audioWork.sfxLib.genericError'));
    });
    return () => { gone = true; };
  }, [t, scope]);
  React.useEffect(() => readRoots(), [readRoots]);

  /* 标签清单：进入面板时读一次，打完标签 / 扫描落定后再读 */
  const readTags = React.useCallback(() => {
    let gone = false;
    void listTags(scope).then((found) => {
      if (!gone) setTags(found);
    }, () => { /* 标签读不到不影响列表可用，静默 */ });
    return () => { gone = true; };
  }, [scope]);
  /* round 变了（扫描落定 / 导入 / 移动 / 删除）也重读一次：计数会跟着变 */
  React.useEffect(() => readTags(), [readTags, round]);

  /* 写操作后记得把缓存的页作废：任何改库都会推高 round */
  React.useEffect(() => {
    pages.current.clear();
    pageVersion.current = null;
  }, [round, scope]);

  const rememberPage = React.useCallback((key: string, found: SfxPage) => {
    /* 服务端版本变了（扫描 / 导入 / 移动）：保守起见整份缓存作废，只留这一页 */
    if (pageVersion.current !== null && pageVersion.current !== found.version) pages.current.clear();
    pageVersion.current = found.version;
    pages.current.set(key, found);
  }, []);

  /* 一个根下的子文件夹（含空目录）：展开时读一次，新建 / 删除 / 移动后再读一次 */
  const loadTree = React.useCallback((root: string) => {
    void listFolders(root, scope).then((found) => {
      setTree((held) => ({ ...held, [root]: found }));
    }, (error) => {
      setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError'));
    });
  }, [t, scope]);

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
    setProblem(null);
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
    setProblem(null);
    void createFolder(root, rel ? `${rel}/${name}` : name, scope).then(() => {
      cancelCreate();
      loadTree(root);
    }, (error) => setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
  };

  /* 素材卡片拖到文件夹（或根）上：move 之后服务端已重扫，这里只重读一次，保留它给的这一份结果 */
  const dropOn = (e: React.DragEvent, root: string, to: string) => {
    const carried = readResourceDragData(e.dataTransfer) ?? peekResourceDrag();
    const from = carried?.bring;
    if (!from) return;
    /* 只收这个根里的素材：别的根（或工程文件）拖过来不是这里的 move 能处理的 */
    const source = folderOfPath(from, root);
    if (source === null || source === to) return;
    e.preventDefault();
    e.stopPropagation();
    setDropAt(null);
    setProblem(null);
    void moveAsset(root, from, to, scope).then(({ item }) => {
      /* 卡片立刻从当前文件夹的视图里让开（全库视图里它只是换了 folder，重新读一次即可） */
      if (folder && (source === folder || source.startsWith(`${folder}/`))) {
        setPage((held) => ({
          items: held.items.filter((one) => one.id !== item.id),
          total: Math.max(0, held.total - 1),
          ready: held.ready,
        }));
      }
      loadTree(root);
      setRound((n) => n + 1);
    }, (error) => setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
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
    setProblem(null);
    void moveFolder(carried.root, carried.path, to, scope).then((done) => {
      setFolderMoving(null);
      setNote(t('audioWork.sfxLib.folderMoved')
        .replace('{name}', name)
        .replace('{to}', done.to || baseName(carried.root)));
      setFolder((now) => (now === carried.path || now.startsWith(`${carried.path}/`))
        ? done.to + now.slice(carried.path.length)
        : now);
      loadTree(carried.root);
      setRound((n) => n + 1);
    }, (error) => {
      setFolderMoving(null);
      const why = error instanceof Error ? error.message : '';
      setProblem(why || t('audioWork.sfxLib.folderMoveFailed').replace('{why}', t('audioWork.sfxLib.genericError')));
    });
  };

  /* ---------------------------------------------------------------- 标签 */

  /* 标签筛选：点一下加上、再点一下去掉；多个标签是 AND */
  const toggleTag = (tag: string) => {
    setTagFilter((now) => (now.includes(tag) ? now.filter((one) => one !== tag) : [...now, tag]));
  };

  const dragOver = (e: React.DragEvent, key: string) => {
    if (!peekResourceDrag()?.bring) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropAt !== key) setDropAt(key);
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

  /* the first page: a new folder / search / tag starts the list over; a page kept from last time shows at once */
  React.useEffect(() => {
    const mine = ++generation.current;
    asking.current = true;
    /* 语义排序只对真正的搜索有意义（q 非空）；浏览保持普通排序，不惊动模型加载 */
    const searching = query.trim() !== '';
    setSemantic(searching ? 'loading' : null);
    const key = pageKey(scope, { folder, tags: tagFilter, query, offset: 0, limit: PAGE });
    const cached = pages.current.get(key);
    if (cached) {
      asking.current = false;
      setPage({ items: cached.items, total: cached.total, ready: true });
      setProblem(null);
      setSemantic(cached.items.some((asset) => asset.match?.matchSource === 'keyword') ? 'fallback' : null);
      return undefined;
    }
    setPage(FIRST);
    void libraryPage({ offset: 0, limit: PAGE, q: query, folder, tags: tagFilter, semantic: searching ? 1 : 0 }, scope).then((found) => {
      if (mine !== generation.current) return;
      rememberPage(key, found);
      setPage({ items: found.items, total: found.total, ready: true });
      setProblem(null);
      setSemantic(found.items.some((asset) => asset.match?.matchSource === 'keyword') ? 'fallback' : null);
      if (scanBefore.current !== null) {
        setNote(t('audioWork.sfxLib.scanDone').replace('{n}', String(Math.max(0, found.total - scanBefore.current))));
        scanBefore.current = null;
      }
      /* 预取下一页：滚到底之前就备好，加载条不再等一次往返 */
      if (found.items.length < found.total) {
        const nextKey = pageKey(scope, { folder, tags: tagFilter, query, offset: PAGE, limit: PAGE });
        window.setTimeout(() => {
          if (mine !== generation.current || pages.current.get(nextKey)) return;
          void libraryPage({ offset: PAGE, limit: PAGE, q: query, folder, tags: tagFilter, semantic: searching ? 1 : 0 }, scope)
            .then((next) => { if (mine === generation.current) rememberPage(nextKey, next); })
            .catch(() => { /* 预取失败不打扰：滚到底时还会再请求 */ });
        }, 200);
      }
    }, () => {
      if (mine !== generation.current) return;
      setPage({ items: [], total: 0, ready: true });
      setSemantic(null);
      setProblem(t('audioWork.sfxLib.genericError'));
    }).finally(() => {
      if (mine === generation.current) asking.current = false;
    });
  }, [folder, query, round, t, scope, tagFilter, rememberPage]);

  /* the next page, as the last rows come into reach (the prefetched one, when it is already here) */
  const more = React.useCallback(() => {
    const now = live.current;
    if (asking.current || now.items.length >= now.total) return;
    const offset = now.items.length;
    const semantic = now.query.trim() ? 1 : 0;
    const key = pageKey(scope, { folder: now.folder, tags: now.tags, query: now.query, offset, limit: PAGE });
    const cached = pages.current.get(key);
    if (cached) {
      setPage((held) => ({ items: [...held.items, ...cached.items], total: cached.total, ready: true }));
      return;
    }
    asking.current = true;
    const mine = generation.current;
    void libraryPage({ offset, limit: PAGE, q: now.query, folder: now.folder, tags: now.tags, semantic }, scope).then((found) => {
      if (mine !== generation.current) return;
      rememberPage(key, found);
      setPage((held) => ({ items: [...held.items, ...found.items], total: found.total, ready: true }));
    }, () => {
      if (mine === generation.current) setProblem(t('audioWork.sfxLib.genericError'));
    }).finally(() => {
      if (mine === generation.current) asking.current = false;
    });
  }, [t, scope, rememberPage]);

  /* how tall the list's box is: the window is drawn from pixels, not from guesses */
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const read = () => {
      setRoom(el.clientHeight);
      /* the grid's columns are what fits beside the box's own padding (px-3) */
      setWide(Math.max(0, el.clientWidth - 24));
    };
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  /* the view picked: kept on this computer, so the drawer opens the way it was left */
  const pickView = (next: SfxView) => {
    setView(next);
    try { localStorage.setItem(VIEW_KEYS[scope], next); } catch { /* kept for this time only */ }
  }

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
  };;
  const columns = Math.max(1, Math.floor((wide + GAP) / (CARD_MIN + GAP)));
  /* the grid is a window of rows, each a row of cards: the same virtualization as the list */
  const tiles = React.useMemo(() => {
    const rows: SfxAsset[][] = [];
    for (let i = 0; i < page.items.length; i += columns) rows.push(page.items.slice(i, i + columns));
    return rows;
  }, [page.items, columns]);

  /* ---------------------------------------------------------------- 多选 */

  /* 选中跟着当前页的条目走；换搜索词 / 文件夹时清空，刷新（round）时保留 */
  const listKey = `${folder}\u0000${query}`;
  const lastFilter = React.useRef(listKey);
  React.useEffect(() => {
    chooser.current.setOrder(page.items.map((one) => one.id));
    if (lastFilter.current !== listKey) {
      lastFilter.current = listKey;
      chooser.current.clear();
    }
    syncSelected();
  }, [page.items, listKey, syncSelected]);

  const chosenAssets = React.useMemo(() => page.items.filter((one) => selected.has(one.id)), [page.items, selected]);
  /* ⌥ 拖出 / 导出用：选中的这些文件（没有多选时就它自己的那条） */
  const chosenFiles = React.useMemo(() => chosenAssets.map((one) => one.path).filter(Boolean), [chosenAssets]);
  /* 导出（多选拖出的降级）：把选中的文件复制到人挑的文件夹 */
  const exportChosen = async () => {
    const done = await exportFilesToFolder(chosenFiles, t('audioWork.sfxLib.exportSelected'));
    if (done.cancelled) return;
    setProblem(done.ok
      ? t('audioWork.sfxLib.exported').replace('{n}', String(done.copied)).replace('{folder}', done.folder ?? '')
      : t('audioWork.sfxLib.exportFailed'));
  };

  const chooseAsset = (asset: SfxAsset, e: React.MouseEvent) => {
    chooser.current.click(asset.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
    syncSelected();
  };
  const selectAllListed = () => {
    chooser.current.selectAll();
    syncSelected();
  };
  const clearSelected = () => {
    chooser.current.clear();
    syncSelected();
  };

  /* ---------------------------------------------------------------- 标签编辑 */

  /* 选中素材上已有的用户标签（并集，去掉 ucs:），弹层里逐个可移除 */
  const chosenTags = React.useMemo(() => {
    const found = new Set<string>();
    for (const one of chosenAssets) {
      for (const tag of one.tags) if (!tag.startsWith('ucs:')) found.add(tag);
    }
    return [...found].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  }, [chosenAssets]);

  /**
   * 给选中的素材加 / 去 / 清空标签。
   * 打标不改排序与总数，所以就地更新当前页、不重取（避免列表闪一下）；
   * 但「按标签筛选」时视图可能变，仍要重取一次。
   */
  const tagChosen = (mode: 'add' | 'remove' | 'replace', list: string[]) => {
    const ids = chosenAssets.map((one) => one.id);
    if (!ids.length || tagBusy) return;
    if (mode !== 'replace' && !list.length) return;
    setTagBusy(true);
    setProblem(null);
    void setAssetTags(ids, list, mode, scope).then(({ changed }) => {
      setTagBusy(false);
      if (!changed) return;
      const wanted = new Set(list);
      setPage((held) => ({
        ...held,
        items: held.items.map((one) => {
          if (!ids.includes(one.id)) return one;
          const system = one.tags.filter((tag) => tag.startsWith('ucs:'));
          const mine = one.tags.filter((tag) => !tag.startsWith('ucs:'));
          const nextMine = mode === 'replace' ? [...wanted]
            : mode === 'remove' ? mine.filter((tag) => !wanted.has(tag))
              : [...mine, ...[...wanted].filter((tag) => !mine.includes(tag))];
          return { ...one, tags: [...system, ...nextMine] };
        }),
      }));
      if (mode === 'add') {
        setNote(t('audioWork.sfxLib.tagAdded').replace('{n}', String(ids.length)).replace('{tag}', list.join('、')));
      } else if (mode === 'remove') {
        setNote(t('audioWork.sfxLib.tagRemoved').replace('{n}', String(ids.length)).replace('{tag}', list.join('、')));
      }
      pages.current.clear();
      readTags();
      if (tagFilter.length) setRound((n) => n + 1);
    }, (error) => {
      setTagBusy(false);
      setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError'));
    });
  };

  /* Enter 提交输入框里的标签；空输入不动作 */
  const addTagToChosen = () => {
    const tag = tagDraft.trim();
    if (!tag) return;
    setTagDraft('');
    tagChosen('add', [tag]);
  };

  /* 删除（只动索引）：Delete 一次弹确认，Shift+Delete 想进回收站，没有回收站桥时服务端降级并回 note */
  const askRemoveAssets = (trash: boolean) => {
    const paths = chosenAssets.map((one) => one.path);
    if (!paths.length) return;
    setAssetConfirm({ paths, count: paths.length, trash });
  };
  const removeAssetsNow = () => {
    const target = assetConfirm;
    if (!target) return;
    setAssetConfirm(null);
    setProblem(null);
    void deleteAssets({ paths: target.paths, trash: target.trash }, scope).then((done) => {
      if (done.note === 'trash-unavailable') setNote(t('audioWork.sfxLib.binUnavailable'));
      clearSelected();
      setRound((n) => n + 1);
    }, (error) => setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
  };

  /* 批量移动：只列选中素材所在的那几个根的文件夹，选一个就整批挪过去 */
  const openMove = () => {
    if (!chosenAssets.length) return;
    const mine = new Set<string>();
    for (const asset of chosenAssets) {
      const root = roots.find((one) => folderOfPath(asset.path, one.path) !== null);
      if (root) mine.add(root.path);
    }
    setMenu(null);
    setMoving(true);
    setMoveTargets(null);
    void Promise.all([...mine].map(async (root) => {
      const found = await listFolders(root, scope).catch(() => [] as SfxFolder[]);
      return [
        { root, rel: '', label: baseName(root), depth: 0 },
        ...found.map((one) => ({ root, rel: one.path, label: one.name, depth: one.depth })),
      ];
    })).then((groups) => setMoveTargets(groups.flat()));
  };
  const moveChosen = (root: string, to: string) => {
    const froms = chosenAssets.filter((one) => folderOfPath(one.path, root) !== null).map((one) => one.path);
    setMoving(false);
    setMoveTargets(null);
    if (!froms.length) return;
    setProblem(null);
    void moveMany(root, froms, to, scope).then((done) => {
      if (done.failed.length) {
        setProblem(t('audioWork.sfxLib.moveFailed')
          .replace('{n}', String(done.failed.length))
          .replace('{why}', done.failed[0].error));
      }
      clearSelected();
      loadTree(root);
      setRound((n) => n + 1);
    }, (error) => setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
  };

  /* ---------------------------------------------------------------- 导入 */

  const importRoot = () => (folderRoot && roots.some((one) => one.path === folderRoot) ? folderRoot : roots[0]?.path ?? '');
  const importFolderAt = (root: string) => (folderRoot === root ? folder : '');

  const runImport = (root: string, at: string, paths: string[], keepStructure: boolean) => {
    setProblem(null);
    setNote(null);
    setImporting(true);
    void importAssets(root, at, paths, { keepStructure, onDuplicate: 'skip' }, scope).then((done) => {
      setNote(t('audioWork.sfxLib.imported')
        .replace('{imported}', String(done.imported))
        .replace('{skipped}', String(done.skipped))
        .replace('{failed}', String(done.failed.length)));
      if (done.failed.length) setProblem(done.failed[0].error);
      loadTree(root);
      setRound((n) => n + 1);
    }, (error) => setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')))
      .finally(() => setImporting(false));
  };

  /* 工具条上的「导入文件」：系统的多选文件对话框；没有它（501）就退到「选一个文件夹，整包导入」 */
  const chooseImport = () => {
    const root = importRoot();
    if (!root) {
      setProblem(t('audioWork.sfxLib.importNoRoot'));
      return;
    }
    const at = importFolderAt(root);
    setProblem(null);
    setNote(null);
    void pickFiles(t('audioWork.sfxLib.importFiles')).then((paths) => {
      if (paths.length) runImport(root, at, paths, false);
    }).catch(() => {
      void api.pickFolder(t('audioWork.sfxLib.importFiles')).then((pickedAt) => {
        if (pickedAt) runImport(root, at, [pickedAt], true);
      }).catch(() => setNote(t('audioWork.sfxLib.importNoPicker')));
    });
  };

  /* 从系统拖进来的文件 / 文件夹：拿不到绝对路径（浏览器）就提示改用「导入文件」 */
  const importDropped = (e: React.DragEvent, root: string, at: string) => {
    e.preventDefault();
    e.stopPropagation();
    setFileOver(false);
    setDropAt(null);
    const paths = Array.from(e.dataTransfer.files).map(nativePathOf).filter(Boolean);
    if (!paths.length) {
      setNote(t('audioWork.sfxLib.importNoPath'));
      return;
    }
    runImport(root, at, paths, true);
  };

  /* ---------------------------------------------------------------- 文件夹治理 */

  const beginRename = (root: string, rel: string) => {
    setMenu(null);
    setProblem(null);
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
    setProblem(null);
    void renameFolder(root, rel, name, scope).then(() => {
      setRenaming(null);
      setFolder((now) => (now === rel ? next : now.startsWith(`${rel}/`) ? next + now.slice(rel.length) : now));
      setFolderRoot(root);
      loadTree(root);
    }, (error) => setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
  };

  const askDeleteFolder = (root: string, rel: string) => {
    setMenu(null);
    setProblem(null);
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
    setProblem(null);
    void deleteFolder(target.root, target.rel, { mode }, scope).then(() => {
      setFolderConfirm(null);
      loadTree(target.root);
      setFolder((now) => (now === target.rel || now.startsWith(`${target.rel}/`) ? '' : now));
      clearSelected();
      setRound((n) => n + 1);
    }, (error) => {
      setFolderConfirm((now) => (now ? { ...now, busy: false } : now));
      setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError'));
    });
  };

  /* ---------------------------------------------------------------- 框选与键盘 */

  const rowStep = view === 'grid' ? SFX_CARD_HEIGHT : SFX_ROW_HEIGHT;
  const perRow = view === 'grid' ? columns : 1;

  /* 指针落在第几行：滚动位置 + 该点在列表盒里的位置，按行高取整 */
  const indexAt = (clientY: number) => {
    const el = box.current;
    const scroller = el?.querySelector<HTMLElement>('[data-sfx-scroller]') ?? null;
    if (!el || !scroller) return 0;
    const y = scroller.scrollTop + (clientY - el.getBoundingClientRect().top);
    const row = Math.max(0, Math.floor(y / rowStep));
    return Math.max(0, Math.min(page.items.length - 1, row * perRow));
  };

  const bandAt = (state: NonNullable<typeof band.current>, clientX: number, clientY: number) => {
    const el = box.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    setBandBox({
      left: Math.min(state.x0, x),
      top: Math.min(state.y0, y),
      width: Math.abs(x - state.x0),
      height: Math.abs(y - state.y0),
    });
    const last = indexAt(clientY);
    const from = Math.floor(Math.min(state.index0, last) / perRow) * perRow;
    const to = Math.min(page.items.length - 1, Math.floor(Math.max(state.index0, last) / perRow) * perRow + perRow - 1);
    chooser.current.marquee({ from, to }, state.add);
    syncSelected();
  };

  const startBand = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    /* 只在空白处起框：按在行 / 卡片 / 按钮上是选中或拖出，不是框选 */
    if (target.closest('[data-sfx-row],[data-sfx-card],button,input,a,[role="menu"]')) return;
    if (!page.items.length) return;
    e.preventDefault();
    const el = box.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    band.current = {
      x0: e.clientX - rect.left,
      y0: e.clientY - rect.top,
      add: e.shiftKey,
      active: false,
      frame: 0,
      index0: indexAt(e.clientY),
    };
    const move = (ev: PointerEvent) => {
      const state = band.current;
      if (!state) return;
      if (!state.active && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
      state.active = true;
      if (state.frame) return;
      state.frame = requestAnimationFrame(() => {
        state.frame = 0;
        bandAt(state, ev.clientX, ev.clientY);
      });
    };
    const up = () => {
      const state = band.current;
      band.current = null;
      setBandBox(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      /* 只是点了一下空白：清空选择 */
      if (state && !state.active && !state.add) clearSelected();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  };

  const keyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.stopPropagation();
      selectAllListed();
      return;
    }
    if (e.key === 'Escape') {
      if (moveTargets || assetConfirm || folderConfirm || menu) return;
      if (selected.size) {
        e.stopPropagation();
        clearSelected();
      }
      return;
    }
    if (e.key === 'Delete') {
      e.preventDefault();
      e.stopPropagation();
      if (!assetConfirm) askRemoveAssets(e.shiftKey);
    }
  };

  /* 面板里点一下就把键盘交给自己：Ctrl+A / Delete / Esc 只在这个面板里生效 */
  const focusPanel = (e: React.PointerEvent) => {
    const el = e.target as HTMLElement | null;
    if (el?.closest('button,input,textarea,select,[contenteditable="true"]')) return;
    shell.current?.focus({ preventScroll: true });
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

  /* One click uses the drawer's shared player: its source viewer also owns the inline trim. */
  const play = (asset: SfxAsset) => {
    const ms = asset.duration > 0 ? Math.round(asset.duration * 1000) : undefined;
    setPicked(asset.id);
    setProblem(null);
    audioPlayer.toggle({
      id: previewId(asset, scope),
      name: asset.name,
      playUrl: fileUrl(asset.path, scope),
      peaksUrl: sfxWaveUrl(asset.id, scope),
      sourceLabel: [t('audioWork.source.shelf'), t(scope === 'music' ? 'assetDrawer.cat_music' : 'assetDrawer.cat_sound'), asset.folder].filter(Boolean).join(' · '),
      ...(ms ? { durationMs: ms } : {}),
      dragBase: {
        path: `assets/audio/${scope === 'music' ? 'music' : 'sfx'}/${asset.name}`,
        bring: asset.path,
        name: asset.name,
        kind: 'audio',
        ...(ms ? { durationMs: ms } : {}),
        size: asset.size,
      },
    });
  };

  /* 立即刷新：并入协调器的在途单例（启动扫描与连点都只发一次 POST /scan）；落定后由上面的 round 机制重取 */
  const scan = () => {
    setProblem(null);
    scanBefore.current = page.total;
    void scanOnce(scope);
  };

  const keep = (at: string) => {
    setProblem(null);
    setNote(null);
    /* E-P3-02/03/04：先预校验，不合法零请求、中文提示，不把服务端的英文报错摆出来 */
    const bad = pathProblem(at, roots);
    if (bad) {
      setProblem(t(bad === 'duplicate' ? 'audioWork.sfxLib.duplicate' : 'audioWork.sfxLib.pathInvalid'));
      return;
    }
    const folderPath = normalizeFolderPath(at);
    void addRoot(folderPath, true, scope).then((found) => {
      setRoots(found);
      setTyping(false);
      setPath('');
      setFolder('');
      setFolderRoot(null);
      /* a folder just added has nothing indexed yet: it is walked now, not on the next visit */
      scan();
    }, (error) => setProblem(error instanceof Error && error.message ? error.message : t('audioWork.sfxLib.genericError')));
  };

  /* the system's own picker; without it (Studio in a browser, 501) the path is typed */
  const choose = () => {
    setProblem(null);
    setNote(null);
    void api.pickFolder(t('audioWork.sfxLib.addFolder')).then((at) => {
      if (at) keep(at);
    }).catch(() => {
      setTyping(true);
      setNote(t('audioWork.sfxLib.pickFallback'));
    });
  };

  /* 删除登记（E-P3-14）：服务端后续扫描不再读该目录；已入库条目保留（不连带删索引，避免不可逆） */
  const drop = (at: string) => {
    setProblem(null);
    void removeRoot(at, scope).then((found) => {
      setRoots(found);
      /* 这个根的树与选中项一起丢掉，免得点到的还是已经不登记目录里的相对路径 */
      setTree((held) => {
        const next = { ...held };
        delete next[at];
        return next;
      });
      setOpenRoots((held) => ({ ...held, [at]: false }));
      setFolder('');
      setFolderRoot(null);
      setRound((n) => n + 1);
    }, () => setProblem(t('audioWork.sfxLib.genericError')));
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
          className="h-6 min-w-0 flex-1 rounded bg-[var(--bg-field)] px-1.5 text-[11.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]" />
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
              importDropped(e, root, one.path);
              return;
            }
            dropOn(e, root, one.path);
          }}
          className={`group/row relative flex items-center rounded-md ${dropAt === key ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}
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
                className="h-6 w-full min-w-0 rounded bg-[var(--bg-field)] px-1.5 text-[11.5px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]" />
            </form>
          ) : (
            <button type="button" onClick={() => { setFolder(one.path); setFolderRoot(root); }} aria-pressed={selected} title={one.path}
              className={`min-w-0 flex-1 truncate py-1.5 pr-5 text-left text-[12px] ${selected ? 'font-semibold text-[var(--accent)]' : 'font-medium text-[var(--text)] hover:text-[var(--accent)]'}`}>
              {one.name}
            </button>
          )}
          {!editing ? (
            <button type="button" onClick={() => startCreate(root, one.path)} aria-label={t('audioWork.sfxLib.newFolder')} title={t('audioWork.sfxLib.newFolder')}
              className="absolute right-0 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-[var(--text-faint)] opacity-0 hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover/row:opacity-100">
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

  /* 状态条统一走 StatusNote：扫描中 > 语义加载 > 扫描完成；降级与不可访问目录各占一条 warn */
  const infoNote = folderMoving ? t('audioWork.sfxLib.folderMoving')
    : scanning ? t('audioWork.sfxLib.scanning')
      : importing ? t('audioWork.sfxLib.importing')
        : semantic === 'loading' ? t('audioWork.sfxLib.semanticLoading')
          : note;
  const shown = page.items;
  /* 侧栏标签：搜索词过滤后最多画 300 条，其余用搜索收窄 */
  const tagNeedle = tagQuery.trim().toLowerCase();
  const tagMatches = tagNeedle ? tags.filter((one) => one.tag.toLowerCase().includes(tagNeedle)) : tags;
  const visibleTags = tagMatches.slice(0, TAG_RENDER_MAX);
  /* how far the shared player has played, as the waveform reads it */
  const playedOf = (asset: SfxAsset): number =>
    (audioPlayer.item?.id === previewId(asset, scope) && audioPlayer.duration > 0
      ? Math.min(1, audioPlayer.time / audioPlayer.duration)
      : 0);
  return (
    <div ref={shell} tabIndex={-1} onKeyDown={keyDown} onPointerDown={focusPanel}
      className="flex h-full min-h-0 min-w-0 flex-col outline-none" aria-busy={scanning}>
      {/* the words, the walk, and one more folder */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-2 pt-2.5">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-[var(--bg-field)] px-2.5 text-[var(--text-faint)] focus-within:ring-1 focus-within:ring-[var(--accent)]">
          <Search size={14} />
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={t(scope === 'music' ? 'audioWork.musicLib.searchPlaceholder' : 'audioWork.sfxLib.searchPlaceholder')}
            aria-label={t(scope === 'music' ? 'audioWork.musicLib.searchPlaceholder' : 'audioWork.sfxLib.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          {typed ? (
            <button type="button" aria-label={t('audioWork.sfxLib.clearSearch')} onClick={() => setTyped('')} className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[var(--text-faint)] hover:text-[var(--text)]">
              <X size={11} strokeWidth={2.6} />
            </button>
          ) : null}
        </label>
        {/* tiles or lines: the same place always, and the choice kept on this computer */}
        <span className="flex shrink-0 items-center gap-0.5">
          <button type="button" aria-pressed={view === 'grid'} title={t('media.viewGrid')} aria-label={t('media.viewGrid')}
            onClick={() => pickView('grid')}
            className={`grid h-8 w-7 place-items-center rounded-md ${view === 'grid' ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
            <LayoutGrid size={13} />
          </button>
          <button type="button" aria-pressed={view === 'list'} title={t('media.viewList')} aria-label={t('media.viewList')}
            onClick={() => pickView('list')}
            className={`grid h-8 w-7 place-items-center rounded-md ${view === 'list' ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
            <List size={13} />
          </button>
        </span>
        <button type="button" onClick={scan} disabled={scanning || !roots.length} title={t('audioWork.sfxLib.refresh')} aria-label={t('audioWork.sfxLib.refresh')}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:bg-transparent">
          <RotateCw size={14} className={scanning ? 'animate-spin motion-reduce:animate-none' : ''} />
        </button>
        <button type="button" onClick={choose} title={t('audioWork.sfxLib.referenceFolder')} aria-label={t('audioWork.sfxLib.referenceFolder')}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <FolderPlus size={15} />
        </button>
        {/* 复制进来的入口：系统多选文件对话框；拖进来的文件走列表上方的高亮区 */}
        <button type="button" onClick={chooseImport} disabled={!roots.length || importing}
          title={t('audioWork.sfxLib.importFilesHint')} aria-label={t('audioWork.sfxLib.importFilesHint')}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:bg-transparent">
          <Upload size={15} />
        </button>
      </div>
      {typing ? (
        <form className="flex shrink-0 items-center gap-1.5 px-3 pb-2" onSubmit={(e) => { e.preventDefault(); if (path.trim()) keep(path.trim()); }}>
          <input autoFocus value={path} onChange={(e) => setPath(e.target.value)} placeholder={t('audioWork.sfxLib.pathPlaceholder')} aria-label={t('audioWork.sfxLib.pathAriaLabel')}
            className="h-8 min-w-0 flex-1 rounded-md bg-[var(--bg-field)] px-2.5 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]" />
          <button type="submit" className="h-8 shrink-0 rounded-md bg-[var(--accent)] px-2.5 text-[12px] font-medium text-[var(--on-accent)] hover:brightness-110">{t('audioWork.sfxLib.add')}</button>
          <button type="button" aria-label={t('audioWork.sfxLib.cancel')} onClick={() => { setTyping(false); setPath(''); setNote(null); }}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={14} />
          </button>
        </form>
      ) : null}
      {infoNote && !typing ? <StatusNote tone="info" text={infoNote} /> : null}
      {semantic === 'fallback' ? <StatusNote tone="warn" text={t('audioWork.sfxLib.semanticFallback')} /> : null}
      {unreachable.length ? <StatusNote tone="warn" text={t('audioWork.sfxLib.folderUnreachable').replace('{name}', unreachable.join('、'))} /> : null}
      {problem ? <StatusNote tone="error" text={problem} /> : null}

      <div className="flex min-h-0 flex-1">
        {/* the folders, all of them first; one dropped with its "×" (the index keeps what it walked) */}
        <nav aria-label={t('audioWork.sfxLib.foldersAriaLabel')} style={{ width: railWidth }}
          className="flex shrink-0 flex-col gap-1 overflow-y-auto border-r border-[var(--border)] px-2 pb-[calc(var(--drawer-under,0px)+10px)] pt-0.5">
          <RailLine on={!folder} label={t(scope === 'music' ? 'audioWork.musicLib.allMusic' : 'audioWork.sfxLib.allSounds')}
            onClick={() => { setFolder(''); setFolderRoot(null); }}>{t(scope === 'music' ? 'audioWork.musicLib.allMusic' : 'audioWork.sfxLib.allSounds')}</RailLine>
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
                      importDropped(e, root.path, '');
                      return;
                    }
                    dropOn(e, root.path, '');
                  }}
                  className={`group/root relative flex items-center rounded-md ${dropAt === key ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}
                >
                  <button type="button" onClick={() => toggleRoot(root.path)} aria-expanded={rootOpen} aria-label={baseName(root.path)} title={root.path}
                    className="grid h-6 w-4 shrink-0 place-items-center text-[var(--text-faint)] hover:text-[var(--text)]">
                    {rootOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                  <button type="button" onClick={() => toggleRoot(root.path)} title={root.path}
                    className="min-w-0 flex-1 truncate py-1.5 pr-10 text-left text-[12px] font-medium text-[var(--text)] hover:text-[var(--accent)]">
                    {baseName(root.path)}
                    {root.eagle ? <span className="ml-1 rounded bg-[var(--bg-pressed)] px-1 py-px text-[9px] font-semibold tracking-wide text-[var(--text-faint)]">EAGLE</span> : null}
                  </button>
                  <button type="button" onClick={() => startCreate(root.path, '')} aria-label={t('audioWork.sfxLib.newFolder')} title={t('audioWork.sfxLib.newFolder')}
                    className="absolute right-5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-[var(--text-faint)] opacity-0 hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover/root:opacity-100">
                    <FolderPlus size={11} />
                  </button>
                  <button type="button" onClick={() => drop(root.path)} aria-label={t('audioWork.sfxLib.removeFolder')} title={t('audioWork.sfxLib.removeFolder')}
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
          {/* 标签区：Eagle 式「点标签即筛」。多个标签是交集；清单带素材数，可搜 */}
          <div className="mt-2 border-t border-[var(--border)] pt-1">
            <button type="button" onClick={() => setTagsOpen((on) => !on)} aria-expanded={tagsOpen}
              aria-label={t('audioWork.sfxLib.tagsAriaLabel')}
              className="flex w-full items-center gap-1 rounded px-1 py-1 text-[11px] font-medium text-[var(--text-faint)] hover:text-[var(--text)]">
              {tagsOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <Tag size={11} />
              <span className="truncate">{t('audioWork.sfxLib.tagSection')}</span>
              {tagFilter.length ? (
                <span className="ml-auto rounded bg-[var(--bg-pressed)] px-1 text-[10px] tabular-nums text-[var(--text-muted)]">{tagFilter.length}</span>
              ) : null}
            </button>
            {tagsOpen ? (
              <div className="px-1 pb-1">
                <input value={tagQuery} onChange={(e) => setTagQuery(e.target.value)}
                  placeholder={t('audioWork.sfxLib.tagSearchPlaceholder')} aria-label={t('audioWork.sfxLib.tagSearchPlaceholder')}
                  className="h-6 w-full rounded bg-[var(--bg-field)] px-1.5 text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]" />
                <div className="mt-1 max-h-56 overflow-y-auto">
                  {visibleTags.map((one) => {
                    const on = tagFilter.includes(one.tag);
                    return (
                      <button key={one.tag} type="button" onClick={() => toggleTag(one.tag)} aria-pressed={on}
                        title={one.tag}
                        className={`flex w-full items-center gap-1 rounded px-1 py-1 text-left text-[11.5px] ${on ? 'bg-[var(--bg-pressed)] font-medium text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--bg-hover)]'}`}>
                        <span className="min-w-0 flex-1 truncate">{one.tag}</span>
                        <span className="shrink-0 text-[10px] tabular-nums text-[var(--text-faint)]">{one.count}</span>
                      </button>
                    );
                  })}
                  {!visibleTags.length ? (
                    <p className="px-1 py-1 text-[11px] text-[var(--text-faint)]">
                      {tags.length ? t('audioWork.sfxLib.tagNoMatch') : t('audioWork.sfxLib.tagEmpty')}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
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
            className="fixed z-50 min-w-[148px] rounded-md border border-[var(--border)] bg-[var(--bg-raised)] p-1 shadow-[var(--shadow-lg)]">
            <button type="button" role="menuitem"
              onClick={() => {
                const { root, rel } = menu;
                setMenu(null);
                void pickFiles(t('audioWork.sfxLib.importFolderHere')).then((paths) => {
                  if (paths.length) runImport(root, rel, paths, false);
                }).catch(() => setNote(t('audioWork.sfxLib.importNoPath')));
              }}
              className="w-full truncate rounded px-2 py-1 text-left text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
              {t('audioWork.sfxLib.importFolderHere')}
            </button>
            {menu.rel ? (
              <button type="button" role="menuitem" onClick={() => beginRename(menu.root, menu.rel)}
                className="w-full truncate rounded px-2 py-1 text-left text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
                {t('audioWork.sfxLib.renameFolder')}
              </button>
            ) : null}
            {menu.rel ? (
              <button type="button" role="menuitem" onClick={() => askDeleteFolder(menu.root, menu.rel)}
                className="w-full truncate rounded px-2 py-1 text-left text-[12px] text-[var(--err)] hover:bg-[var(--bg-hover)]">
                {t('audioWork.sfxLib.deleteFolder')}
              </button>
            ) : null}
          </div>
        ) : null}

        <div
          className="relative flex min-h-0 min-w-0 flex-1 flex-col"
          onDragOver={(e) => {
            if (!isFileDrag(e.dataTransfer)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            if (!fileOver) setFileOver(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
            setFileOver(false);
          }}
          onDrop={(e) => {
            if (!isFileDrag(e.dataTransfer)) return;
            const root = importRoot();
            if (!root) {
              e.preventDefault();
              setProblem(t('audioWork.sfxLib.importNoRoot'));
              return;
            }
            importDropped(e, root, importFolderAt(root));
          }}
        >
          {/* 浮出的选择条：已选 N 项、移动到…、删除（Delete）、取消 */}
          {selected.size ? (
            <div className="relative z-20 mx-3 mb-1 flex h-9 shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-raised)] px-2 shadow-[var(--shadow-lg)]">
              <span className="min-w-0 flex-1 truncate text-[11.5px] tabular-nums text-[var(--text-muted)]">
                {t('audioWork.sfxLib.selectionCount').replace('{n}', String(selected.size))}
              </span>
              <button type="button" onClick={() => { setTagEditor((on) => !on); setTagDraft(''); }} disabled={tagBusy}
                aria-pressed={tagEditor} aria-busy={tagBusy}
                className="flex h-7 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                <Tag size={12} />{t('audioWork.sfxLib.tagEdit')}
              </button>
              <button type="button" onClick={openMove}
                className="flex h-7 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
                <FolderInput size={12} />{t('audioWork.sfxLib.moveTo')}
              </button>
              {canDragOutFiles() ? (
                <button type="button" onClick={() => void exportChosen()} title={t('audioWork.sfxLib.exportSelected')}
                  className="flex h-7 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
                  <Download size={12} />{t('audioWork.sfxLib.exportSelected')}
                </button>
              ) : null}
              <button type="button" onClick={() => askRemoveAssets(false)} title={t('audioWork.sfxLib.deleteHint')}
                className="flex h-7 shrink-0 items-center gap-1 rounded px-1.5 text-[11.5px] text-[var(--err)] hover:bg-[var(--bg-hover)]">
                <Trash2 size={12} />{t('audioWork.sfxLib.deleteSelected')}
              </button>
              <button type="button" onClick={clearSelected} aria-label={t('audioWork.sfxLib.clearSelection')}
                className="grid h-7 w-6 shrink-0 place-items-center rounded text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
                <X size={12} />
              </button>
            </div>
          ) : null}
          {/* 移动到…：列出现有文件夹，点一个就整批挪过去 */}
          {/* 活动标签：每个都能单个去掉，也能一次清空（筛选条与侧栏同源） */}
          {tagFilter.length ? (
            <div className="relative z-10 mx-3 mb-1 flex min-h-7 shrink-0 flex-wrap items-center gap-1 rounded-md bg-[var(--bg-field)] px-2 py-1">
              {tagFilter.map((tag) => (
                <button key={tag} type="button" onClick={() => toggleTag(tag)} title={t('audioWork.sfxLib.tagRemove')}
                  className="flex items-center gap-1 rounded bg-[var(--bg-pressed)] px-1.5 py-0.5 text-[11px] text-[var(--text)] hover:text-[var(--err)]">
                  {tag}<X size={9} />
                </button>
              ))}
              <button type="button" onClick={() => setTagFilter([])}
                className="ml-auto shrink-0 text-[11px] text-[var(--text-faint)] hover:text-[var(--text)]">
                {t('audioWork.sfxLib.filterTagsClear')}
              </button>
            </div>
          ) : null}
          {moving ? (
            <div className="absolute right-3 top-11 z-30 w-[220px] rounded-md border border-[var(--border)] bg-[var(--bg-raised)] p-1 shadow-[var(--shadow-lg)]">
              <p className="px-2 py-1 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.sfxLib.moveToTitle')}</p>
              <div className="max-h-64 overflow-y-auto">
                {moveTargets === null ? (
                  <p className="px-2 py-1.5 text-[11.5px] text-[var(--text-faint)]">{t('audioWork.sfxLib.loading')}</p>
                ) : moveTargets.length ? moveTargets.map((one) => (
                  <button key={`${one.root}\u0000${one.rel}`} type="button" onClick={() => moveChosen(one.root, one.rel)}
                    style={{ paddingLeft: 8 + one.depth * 10 }}
                    title={one.rel || baseName(one.root)}
                    className="block w-full truncate rounded px-2 py-1 text-left text-[11.5px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
                    {one.label}
                  </button>
                )) : <p className="px-2 py-1.5 text-[11.5px] text-[var(--text-faint)]">{t('audioWork.sfxLib.moveNoTargets')}</p>}
              </div>
              <button type="button" onClick={() => { setMoving(false); setMoveTargets(null); }}
                className="mt-1 w-full rounded px-2 py-1 text-left text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
                {t('audioWork.sfxLib.cancel')}
              </button>
            </div>
          ) : null}
          {/* 多选打标签：输入回车即加；已有标签逐个可去，也能一次清空（ucs: 系统标签不动） */}
          {tagEditor && selected.size ? (
            <div className="absolute right-3 top-11 z-30 w-[240px] rounded-md border border-[var(--border)] bg-[var(--bg-raised)] p-2 shadow-[var(--shadow-lg)]">
              <p className="pb-1 text-[11px] font-medium text-[var(--text-faint)]">
                {t('audioWork.sfxLib.tagEditorTitle').replace('{n}', String(selected.size))}
              </p>
              <form onSubmit={(e) => { e.preventDefault(); addTagToChosen(); }}>
                <input autoFocus value={tagDraft} onChange={(e) => setTagDraft(e.target.value)} disabled={tagBusy}
                  placeholder={t('audioWork.sfxLib.tagInputPlaceholder')} aria-label={t('audioWork.sfxLib.tagInputPlaceholder')}
                  className="h-7 w-full rounded bg-[var(--bg-field)] px-2 text-[11.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)] disabled:opacity-60" />
              </form>
              <div className="mt-1 flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                {chosenTags.map((tag) => (
                  <span key={tag} className="flex items-center gap-0.5 rounded bg-[var(--bg-pressed)] px-1.5 py-0.5 text-[11px] text-[var(--text)]">
                    <span className="max-w-[140px] truncate">{tag}</span>
                    <button type="button" onClick={() => tagChosen('remove', [tag])} disabled={tagBusy}
                      aria-label={t('audioWork.sfxLib.tagRemove')}
                      className="text-[var(--text-faint)] hover:text-[var(--err)] disabled:opacity-40"><X size={9} /></button>
                  </span>
                ))}
                {!chosenTags.length ? <p className="px-1 text-[11px] text-[var(--text-faint)]">{t('audioWork.sfxLib.tagEmpty')}</p> : null}
              </div>
              <div className="mt-1 flex items-center gap-1">
                <button type="button" onClick={() => tagChosen('replace', [])} disabled={tagBusy || !chosenTags.length}
                  className="rounded px-1.5 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-40">
                  {t('audioWork.sfxLib.tagClearSelection')}
                </button>
                <button type="button" onClick={() => { setTagEditor(false); setTagDraft(''); }}
                  className="ml-auto rounded px-1.5 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
                  {t('audioWork.sfxLib.cancel')}
                </button>
              </div>
              {tagBusy ? <p className="pt-1 text-[10.5px] text-[var(--text-faint)]">{t('audioWork.sfxLib.tagBusy')}</p> : null}
            </div>
          ) : null}
          {/* 从系统拖进来：整块列表发亮，说明会复制一份进来 */}
          {fileOver ? (
            <div className="pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-lg border-2 border-dashed border-[var(--accent)] bg-[var(--accent)]/10">
              <span className="max-w-[80%] rounded bg-[var(--bg-raised)] px-2 py-1 text-center text-[11.5px] text-[var(--text)]">
                {t('audioWork.sfxLib.importDrop')}
              </span>
            </div>
          ) : null}
          <div ref={box} onPointerDown={startBand} className="relative min-h-0 flex-1 px-3">
            {bandBox ? (
              <div className="pointer-events-none absolute z-10 rounded-sm border border-[var(--accent)] bg-[var(--accent)]/15"
                style={bandBox} />
            ) : null}
            {!page.ready ? (
              <p className="pt-8 text-center text-[12px] text-[var(--text-faint)]">{t('audioWork.sfxLib.loading')}</p>
            ) : problem && !shown.length ? null : !roots.length ? (
              <Empty icon="music" text={t(scope === 'music' ? 'audioWork.musicLib.emptyNoFolder' : 'audioWork.sfxLib.emptyNoFolder')} action={t('audioWork.sfxLib.addFolder')} onAction={choose} />
            ) : !shown.length ? (
              query ? <Empty icon="search" text={t('audioWork.sfxLib.emptyNoMatch').replace('{q}', query)} />
                : <Empty icon="music" text={t(scope === 'music' ? 'audioWork.musicLib.emptyNoMusic' : 'audioWork.sfxLib.emptyNoSound')} action={t(scope === 'music' ? 'audioWork.musicLib.emptyScanAction' : 'audioWork.sfxLib.emptyScanAction')} onAction={scan} />
            ) : view === 'grid' ? (
              <VirtualList
                key={`${folder}\u0000${query}\u0000grid\u0000${columns}`}
                items={tiles}
                rowHeight={SFX_CARD_HEIGHT}
                height={room}
                onNearEnd={more}
                render={(row) => (
                  <div className="grid gap-2 pb-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
                    {row.map((asset) => (
                      <SfxCard
                        key={asset.id}
                        asset={asset}
                        picked={picked === asset.id}
                        selected={selected.has(asset.id)}
                        onSelect={(e) => chooseAsset(asset, e)}
                        playing={audioPlayer.item?.id === previewId(asset, scope) && (audioPlayer.playing || audioPlayer.loading)}
                        failed={audioPlayer.item?.id === previewId(asset, scope) && audioPlayer.status === 'error'}
                        played={playedOf(asset)}
                        onPlay={() => play(asset)}
                        onPreview={() => play(asset)}
                        onAdd={onAdd ? () => onAdd(asset) : undefined}
                        scope={scope}
                        files={selected.has(asset.id) && chosenFiles.length > 1 ? chosenFiles : undefined}
                      />
                    ))}
                  </div>
                )}
              />
            ) : (
              <VirtualList
                key={`${folder}\u0000${query}`}
                items={shown}
                rowHeight={SFX_ROW_HEIGHT}
                height={room}
                onNearEnd={more}
                render={(asset) => (
                  <SfxRow
                    asset={asset}
                    picked={picked === asset.id}
                    selected={selected.has(asset.id)}
                    onSelect={(e) => chooseAsset(asset, e)}
                    playing={audioPlayer.item?.id === previewId(asset, scope) && (audioPlayer.playing || audioPlayer.loading)}
                    failed={audioPlayer.item?.id === previewId(asset, scope) && audioPlayer.status === 'error'}
                    played={playedOf(asset)}
                    onPlay={() => play(asset)}
                    onPreview={() => play(asset)}
                    onAdd={onAdd ? () => onAdd(asset) : undefined}
                    scope={scope}
                    files={selected.has(asset.id) && chosenFiles.length > 1 ? chosenFiles : undefined}
                  />
                )}
              />
            )}
          </div>
          {shown.length ? (
            <p className="mb-[var(--drawer-under,0px)] shrink-0 px-3 py-1.5 text-[11px] tabular-nums text-[var(--text-faint)]">
              {t('audioWork.sfxLib.count').replace('{shown}', shown.length.toLocaleString()).replace('{total}', page.total.toLocaleString())}
            </p>
          ) : null}
        </div>
      </div>
      {/* 从库里移出：只动索引，磁盘文件留下；想进回收站而没有回收站桥时，说清楚降级成了什么 */}
      <ConfirmDialog
        open={Boolean(assetConfirm)}
        title={t('audioWork.sfxLib.deleteSelected')}
        description={assetConfirm
          ? (assetConfirm.trash
            ? t('audioWork.sfxLib.binUnavailable')
            : t('audioWork.sfxLib.deleteSelectedBody').replace('{n}', String(assetConfirm.count)))
          : undefined}
        confirmLabel={t('audioWork.sfxLib.removeFromLibrary')}
        danger
        onConfirm={removeAssetsNow}
        onCancel={() => setAssetConfirm(null)}
      />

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
                    className="h-8 w-full rounded-md bg-[var(--bg-field)] px-2.5 text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--err)]"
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

    </div>
  );
}

/** A line of the folders: the one shown in the accent; its own folder dropped with the "×" under the pointer. */
function RailLine({ on, label, onClick, onDrop, children }: {
  on: boolean; label: string; onClick: () => void; onDrop?: () => void; children: React.ReactNode;
}) {
  const t = useT();
  return (
    <span className={`group/root flex items-center rounded-md ${on ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>
      <button type="button" onClick={onClick} aria-pressed={on} title={label}
        className={`min-w-0 flex-1 truncate px-2.5 py-1.5 text-left text-[12px] ${on ? 'font-semibold' : 'font-medium hover:text-[var(--accent)]'}`}>
        {children}
      </button>
      {onDrop ? (
        <button type="button" onClick={onDrop} aria-label={t('audioWork.sfxLib.removeFolder')} title={t('audioWork.sfxLib.removeFolder')}
          className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[var(--text-faint)] opacity-0 hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover/root:opacity-100">
          <X size={11} strokeWidth={2.6} />
        </button>
      ) : null}
    </span>
  );
}

/** A folder's own name, for a line too narrow for its path. */
function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return path.slice(cut + 1) || path;
}
