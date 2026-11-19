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
import { ChevronDown, ChevronRight, FolderPlus, LayoutGrid, List, RotateCw, Search, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { peekResourceDrag, readResourceDragData } from '@/lib/resource-drag';
import { Empty } from '../icons';
import { StatusNote } from '../StatusNote';
import {
  addRoot, createFolder, deleteFolder, fileUrl, libraryPage, listFolders, listRoots, moveAsset, removeRoot,
  type LibraryScope, type SfxAsset, type SfxFolder, type SfxRoot,
} from './lib/api';
import { scanOnce, useScanning, useUnreachableRoots } from './lib/scan-coordinator';
import { SFX_CARD_HEIGHT, SFX_ROW_HEIGHT, SfxCard, SfxRow } from './SfxRow';
import { VirtualList } from './VirtualList';
import { AudioClipDialog, type AudioClipSource } from '../audio/AudioClipDialog';
import { sfxWaveUrl } from '../audio/AudioPeakWave';

/* rows a page holds (the server's own default) */
const PAGE = 80;

/* where the list's view is kept on this computer; one place per library, so a rename cannot drift */
const VIEW_KEYS = { sfx: 'openfilm.sfxLibrary.view', music: 'openfilm.musicLibrary.view' } as const;
type SfxView = 'grid' | 'list';
function viewAtStart(scope: LibraryScope): SfxView {
  try { return localStorage.getItem(VIEW_KEYS[scope]) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
}

/* the grid's narrowest card, and the air between cards: the columns that fit the room are drawn */
const CARD_MIN = 148;
const GAP = 8;

/** One of the person's folders, as the server keeps them (roots.json). */
type Root = SfxRoot;

interface Page { items: SfxAsset[]; total: number; ready: boolean }

const FIRST: Page = { items: [], total: 0, ready: false };

/** 展开态 / 拖放目标的键：根目录用其路径，文件夹用「根 + 相对路径」，两者不会撞。 */
const openKey = (root: string, rel: string) => `${root}\u0000${rel}`;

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

/**
 * E-P3-02/03/04：`addRoot` 之前的前端预校验。null = 通过；'duplicate' = 归一化后与已登记目录重复；
 * 'invalid' = 其余一切不合法（空、UNC、非盘符绝对路径、超 260 字符、含 `<>:"|?*`）。不合法就不发请求，
 * 中文提示由调用方按返回值取 key——服务端的英文报错永远不直接渲染。
 */
export function pathProblem(at: string, roots: readonly Root[]): 'duplicate' | 'invalid' | null {
  const path = at.trim();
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

export function SfxLibraryPanel({ onAdd, scope = 'sfx' }: { onAdd?: (asset: SfxAsset) => void; scope?: LibraryScope } = {}) {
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
  const [hearing, setHearing] = React.useState<{ id: string; state: 'loading' | 'playing' | 'paused' | 'failed' } | null>(null);
  /* how far the one being heard has played, in ms (the waveform lights that share) */
  const [heardMs, setHeardMs] = React.useState(0);
  /* the list's view (tiles or lines), and the room its box has: the grid's columns are read from it */
  const [view, setView] = React.useState<SfxView>(() => viewAtStart(scope));
  const [wide, setWide] = React.useState(0);
  /* the sound being previewed: the part picked there is the part a drag carries */
  const [clip, setClip] = React.useState<AudioClipSource | null>(null);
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
  /* 文件夹的右键菜单（只有「删除」；是否为空由服务端判） */
  const [menu, setMenu] = React.useState<{ x: number; y: number; root: string; rel: string } | null>(null);
  const [dropAt, setDropAt] = React.useState<string | null>(null);

  /* the page in flight, the list as the scroller's ask sees it, and the words and folder that ask belongs to */
  const generation = React.useRef(0);
  const asking = React.useRef(false);
  const live = React.useRef({ items: [] as SfxAsset[], total: 0, query: '', folder: '' });
  live.current = { items: page.items, total: page.total, query, folder };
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

  /* 只删空目录：非空时服务端答「还有 N 个文件」，原样提示 */
  const removeFolder = (root: string, rel: string) => {
    setMenu(null);
    setProblem(null);
    void deleteFolder(root, rel, scope).then(() => {
      loadTree(root);
      if (folder === rel || folder.startsWith(`${rel}/`)) setFolder('');
      setRound((n) => n + 1);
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

  /* the first page: a new folder or a new search starts the list over */
  React.useEffect(() => {
    const mine = ++generation.current;
    asking.current = true;
    setPage(FIRST);
    /* 语义排序只对真正的搜索有意义（q 非空）；浏览保持普通排序，不惊动模型加载 */
    const searching = query.trim() !== '';
    setSemantic(searching ? 'loading' : null);
    void libraryPage({ offset: 0, limit: PAGE, q: query, folder, semantic: searching ? 1 : 0 }, scope).then((found) => {
      if (mine !== generation.current) return;
      setPage({ items: found.items, total: found.total, ready: true });
      setProblem(null);
      setSemantic(found.items.some((asset) => asset.match?.matchSource === 'keyword') ? 'fallback' : null);
      if (scanBefore.current !== null) {
        setNote(t('audioWork.sfxLib.scanDone').replace('{n}', String(Math.max(0, found.total - scanBefore.current))));
        scanBefore.current = null;
      }
    }, () => {
      if (mine !== generation.current) return;
      setPage({ items: [], total: 0, ready: true });
      setSemantic(null);
      setProblem(t('audioWork.sfxLib.genericError'));
    }).finally(() => {
      if (mine === generation.current) asking.current = false;
    });
  }, [folder, query, round, t, scope]);

  /* the next page, as the last rows come into reach */
  const more = React.useCallback(() => {
    const now = live.current;
    if (asking.current || now.items.length >= now.total) return;
    asking.current = true;
    const mine = generation.current;
    void libraryPage({ offset: now.items.length, limit: PAGE, q: now.query, folder: now.folder, semantic: now.query.trim() ? 1 : 0 }, scope).then((found) => {
      if (mine !== generation.current) return;
      setPage((held) => ({ items: [...held.items, ...found.items], total: found.total, ready: true }));
    }, () => {
      if (mine === generation.current) setProblem(t('audioWork.sfxLib.genericError'));
    }).finally(() => {
      if (mine === generation.current) asking.current = false;
    });
  }, [t, scope]);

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
  };
  const columns = Math.max(1, Math.floor((wide + GAP) / (CARD_MIN + GAP)));
  /* the grid is a window of rows, each a row of cards: the same virtualization as the list */
  const tiles = React.useMemo(() => {
    const rows: SfxAsset[][] = [];
    for (let i = 0; i < page.items.length; i += columns) rows.push(page.items.slice(i, i + columns));
    return rows;
  }, [page.items, columns]);

  /* the one player the panel has: a plain `<audio>` on the sound's own file, given up when the panel goes */
  const voice = React.useRef<HTMLAudioElement | null>(null);
  const sound = React.useCallback(() => {
    let el = voice.current;
    if (el) return el;
    el = new Audio();
    el.preload = 'none';
    el.addEventListener('playing', () => setHearing((now) => (now ? { ...now, state: 'playing' } : now)));
    el.addEventListener('pause', () => setHearing((now) => (now && now.state === 'playing' ? { ...now, state: 'paused' } : now)));
    /* the waveform lights as far as it has played: the element says it a few times a second */
    el.addEventListener('timeupdate', () => setHeardMs(el.currentTime * 1000));
    el.addEventListener('ended', () => { setHearing(null); setHeardMs(0); });
    el.addEventListener('error', () => setHearing((now) => (now ? { ...now, state: 'failed' } : now)));
    voice.current = el;
    return el;
  }, []);
  React.useEffect(() => () => {
    const el = voice.current;
    voice.current = null;
    if (!el) return;
    el.pause();
    el.removeAttribute('src');
    el.load();
  }, []);
  const play = (asset: SfxAsset) => {
    const el = sound();
    setPicked(asset.id);
    setProblem(null);
    if (hearing?.id === asset.id) {
      if (el.paused) void el.play().catch(() => setHearing({ id: asset.id, state: 'failed' }));
      else el.pause();
      return;
    }
    el.pause();
    el.src = fileUrl(asset.path, scope);
    setHeardMs(0);
    setHearing({ id: asset.id, state: 'loading' });
    void el.play().catch(() => setHearing({ id: asset.id, state: 'failed' }));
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
    void addRoot(at.trim(), true, scope).then((found) => {
      setRoots(found);
      setTyping(false);
      setPath('');
      setFolder('');
      /* a folder just added has nothing indexed yet: it is walked now, not on the next visit */
      scan();
    }, () => setProblem(t('audioWork.sfxLib.genericError')));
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

  const renderLevel = (root: string, parent: string): React.ReactNode =>
    (children[root]?.[parent] ?? []).map((one) => renderFolder(root, one));

  /* 一层文件夹：缩进按层级、点名字只筛这一层，右键删（空目录才行），拖放落到这一层 */
  const renderFolder = (root: string, one: SfxFolder): React.ReactNode => {
    const key = openKey(root, one.path);
    const on = Boolean(openFolders[key]);
    const kids = children[root]?.[one.path] ?? [];
    const selected = folder === one.path;
    return (
      <React.Fragment key={key}>
        <div
          style={{ paddingLeft: 4 + one.depth * 10 }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY, root, rel: one.path }); }}
          onDragOver={(e) => dragOver(e, key)}
          onDragLeave={() => setDropAt((held) => (held === key ? null : held))}
          onDrop={(e) => dropOn(e, root, one.path)}
          className={`group/row relative flex items-center rounded-md ${dropAt === key ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}
        >
          <button type="button" onClick={() => toggleFolder(root, one.path)} aria-expanded={on} aria-label={one.name}
            className={`grid h-6 w-4 shrink-0 place-items-center ${kids.length ? 'text-[var(--text-faint)] hover:text-[var(--text)]' : 'invisible'}`}>
            {on ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          </button>
          <button type="button" onClick={() => setFolder(one.path)} aria-pressed={selected} title={one.path}
            className={`min-w-0 flex-1 truncate py-1.5 pr-5 text-left text-[12px] ${selected ? 'font-semibold text-[var(--accent)]' : 'font-medium text-[var(--text)] hover:text-[var(--accent)]'}`}>
            {one.name}
          </button>
          <button type="button" onClick={() => startCreate(root, one.path)} aria-label={t('audioWork.sfxLib.newFolder')} title={t('audioWork.sfxLib.newFolder')}
            className="absolute right-0 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-[var(--text-faint)] opacity-0 hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] focus-visible:opacity-100 group-hover/row:opacity-100">
            <FolderPlus size={11} />
          </button>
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
  const infoNote = scanning ? t('audioWork.sfxLib.scanning')
    : semantic === 'loading' ? t('audioWork.sfxLib.semanticLoading')
      : note;
  const shown = page.items;
  /* how far the one being heard has played, as the waveform reads it */
  const playedOf = (asset: SfxAsset): number =>
    (hearing?.id === asset.id && asset.duration > 0 ? Math.min(1, heardMs / (asset.duration * 1000)) : 0);
  /* a click on a row opens the sound, its waveform and the part to put in; what a drag carries is that part */
  const preview = (asset: SfxAsset) => {
    setPicked(asset.id);
    const ms = asset.duration > 0 ? Math.round(asset.duration * 1000) : undefined;
    setClip({
      name: asset.name,
      playUrl: fileUrl(asset.path, scope),
      peaksUrl: sfxWaveUrl(asset.id, scope),
      ...(ms ? { durationMs: ms } : {}),
      dragBase: {
        path: `assets/audio/${scope === 'music' ? 'music' : 'sfx'}/${asset.name}`, bring: asset.path, name: asset.name, kind: 'audio',
        ...(ms ? { durationMs: ms } : {}), size: asset.size,
      },
    });
  };
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col outline-none" aria-busy={scanning}>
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
        <button type="button" onClick={choose} title={t('audioWork.sfxLib.addFolder')} aria-label={t('audioWork.sfxLib.addFolder')}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <FolderPlus size={15} />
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
        <nav aria-label={t('audioWork.sfxLib.foldersAriaLabel')} className="flex w-[132px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-[var(--border)] px-2 pb-[calc(var(--drawer-under,0px)+10px)] pt-0.5">
          <RailLine on={!folder} label={t(scope === 'music' ? 'audioWork.musicLib.allMusic' : 'audioWork.sfxLib.allSounds')} onClick={() => setFolder('')}>{t(scope === 'music' ? 'audioWork.musicLib.allMusic' : 'audioWork.sfxLib.allSounds')}</RailLine>
          {roots.map((root) => {
            const rootOpen = Boolean(openRoots[root.path]);
            const key = openKey(root.path, '');
            return (
              <React.Fragment key={root.path}>
                <div
                  onDragOver={(e) => dragOver(e, key)}
                  onDragLeave={() => setDropAt((held) => (held === key ? null : held))}
                  onDrop={(e) => dropOn(e, root.path, '')}
                  className={`group/root relative flex items-center rounded-md ${dropAt === key ? 'bg-[var(--bg-hover)] ring-1 ring-[var(--accent)]' : ''}`}
                >
                  <button type="button" onClick={() => toggleRoot(root.path)} aria-expanded={rootOpen} aria-label={baseName(root.path)} title={root.path}
                    className="grid h-6 w-4 shrink-0 place-items-center text-[var(--text-faint)] hover:text-[var(--text)]">
                    {rootOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                  <button type="button" onClick={() => toggleRoot(root.path)} title={root.path}
                    className="min-w-0 flex-1 truncate py-1.5 pr-10 text-left text-[12px] font-medium text-[var(--text)] hover:text-[var(--accent)]">
                    {baseName(root.path)}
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
        </nav>
        {menu ? (
          <div data-sfx-folder-menu role="menu"
            style={{ left: Math.min(menu.x, window.innerWidth - 152), top: Math.min(menu.y, window.innerHeight - 44) }}
            className="fixed z-50 min-w-[132px] rounded-md border border-[var(--border)] bg-[var(--bg-raised)] p-1 shadow-[var(--shadow-lg)]">
            <button type="button" role="menuitem" onClick={() => removeFolder(menu.root, menu.rel)}
              className="w-full truncate rounded px-2 py-1 text-left text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
              {t('audioWork.sfxLib.deleteFolder')}
            </button>
          </div>
        ) : null}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div ref={box} className="min-h-0 flex-1 px-3">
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
                        playing={hearing?.id === asset.id && hearing.state !== 'failed'}
                        failed={hearing?.id === asset.id && hearing.state === 'failed'}
                        played={playedOf(asset)}
                        onPlay={() => play(asset)}
                        onPreview={() => preview(asset)}
                        onAdd={onAdd ? () => onAdd(asset) : undefined}
                        scope={scope}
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
                    playing={hearing?.id === asset.id && hearing.state !== 'failed'}
                    failed={hearing?.id === asset.id && hearing.state === 'failed'}
                    played={playedOf(asset)}
                    onPlay={() => play(asset)}
                    onPreview={() => preview(asset)}
                    onAdd={onAdd ? () => onAdd(asset) : undefined}
                    scope={scope}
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
      <AudioClipDialog source={clip} onClose={() => setClip(null)} />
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
