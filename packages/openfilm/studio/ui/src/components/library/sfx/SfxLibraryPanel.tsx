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
import { FolderPlus, RotateCw, Search, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { Empty } from '../icons';
import { StatusNote } from '../StatusNote';
import { addRoot, fileUrl, libraryPage, listRoots, removeRoot, type SfxAsset, type SfxRoot } from './lib/api';
import { scanOnce, useScanning, useUnreachableRoots } from './lib/scan-coordinator';
import { SFX_ROW_HEIGHT, SfxRow } from './SfxRow';
import { VirtualList } from './VirtualList';

/* rows a page holds (the server's own default) */
const PAGE = 80;

/** One of the person's folders, as the server keeps them (roots.json). */
type Root = SfxRoot;

interface Page { items: SfxAsset[]; total: number; ready: boolean }

const FIRST: Page = { items: [], total: 0, ready: false };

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

export function SfxLibraryPanel({ onAdd }: { onAdd?: (asset: SfxAsset) => void } = {}) {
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
  /* 扫描态是共享单例的（启动扫描与本面板的刷新是同一次）；不可访问目录由协调器在落定后给出 */
  const scanning = useScanning();
  const unreachable = useUnreachableRoots();
  /* asks the list again: after a scan, or a folder added or dropped */
  const [round, setRound] = React.useState(0);
  const [room, setRoom] = React.useState(0);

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
    void listRoots().then((found) => {
      if (!gone) setRoots(found);
    }, () => {
      if (!gone) setProblem(t('audioWork.sfxLib.genericError'));
    });
    return () => { gone = true; };
  }, [t]);
  React.useEffect(() => readRoots(), [readRoots]);

  /* the first page: a new folder or a new search starts the list over */
  React.useEffect(() => {
    const mine = ++generation.current;
    asking.current = true;
    setPage(FIRST);
    /* 语义排序只对真正的搜索有意义（q 非空）；浏览保持普通排序，不惊动模型加载 */
    const searching = query.trim() !== '';
    setSemantic(searching ? 'loading' : null);
    void libraryPage({ offset: 0, limit: PAGE, q: query, folder, semantic: searching ? 1 : 0 }).then((found) => {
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
  }, [folder, query, round, t]);

  /* the next page, as the last rows come into reach */
  const more = React.useCallback(() => {
    const now = live.current;
    if (asking.current || now.items.length >= now.total) return;
    asking.current = true;
    const mine = generation.current;
    void libraryPage({ offset: now.items.length, limit: PAGE, q: now.query, folder: now.folder, semantic: now.query.trim() ? 1 : 0 }).then((found) => {
      if (mine !== generation.current) return;
      setPage((held) => ({ items: [...held.items, ...found.items], total: found.total, ready: true }));
    }, () => {
      if (mine === generation.current) setProblem(t('audioWork.sfxLib.genericError'));
    }).finally(() => {
      if (mine === generation.current) asking.current = false;
    });
  }, [t]);

  /* how tall the list's box is: the window is drawn from pixels, not from guesses */
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const read = () => setRoom(el.clientHeight);
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  /* the one player the panel has: a plain `<audio>` on the sound's own file, given up when the panel goes */
  const voice = React.useRef<HTMLAudioElement | null>(null);
  const sound = React.useCallback(() => {
    let el = voice.current;
    if (el) return el;
    el = new Audio();
    el.preload = 'none';
    el.addEventListener('playing', () => setHearing((now) => (now ? { ...now, state: 'playing' } : now)));
    el.addEventListener('pause', () => setHearing((now) => (now && now.state === 'playing' ? { ...now, state: 'paused' } : now)));
    el.addEventListener('ended', () => setHearing(null));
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
    el.src = fileUrl(asset.path);
    setHearing({ id: asset.id, state: 'loading' });
    void el.play().catch(() => setHearing({ id: asset.id, state: 'failed' }));
  };

  /* 立即刷新：并入协调器的在途单例（启动扫描与连点都只发一次 POST /scan）；落定后由上面的 round 机制重取 */
  const scan = () => {
    setProblem(null);
    scanBefore.current = page.total;
    void scanOnce();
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
    void addRoot(at.trim(), true).then((found) => {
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
    void removeRoot(at).then((found) => {
      setRoots(found);
      if (folder === at) setFolder('');
      setRound((n) => n + 1);
    }, () => setProblem(t('audioWork.sfxLib.genericError')));
  };

  /* 状态条统一走 StatusNote：扫描中 > 语义加载 > 扫描完成；降级与不可访问目录各占一条 warn */
  const infoNote = scanning ? t('audioWork.sfxLib.scanning')
    : semantic === 'loading' ? t('audioWork.sfxLib.semanticLoading')
      : note;
  const shown = page.items;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col outline-none" aria-busy={scanning}>
      {/* the words, the walk, and one more folder */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-2 pt-2.5">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-[var(--bg-field)] px-2.5 text-[var(--text-faint)] focus-within:ring-1 focus-within:ring-[var(--accent)]">
          <Search size={14} />
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={t('audioWork.sfxLib.searchPlaceholder')}
            aria-label={t('audioWork.sfxLib.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
          />
          {typed ? (
            <button type="button" aria-label={t('audioWork.sfxLib.clearSearch')} onClick={() => setTyped('')} className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-[var(--text-faint)] hover:text-[var(--text)]">
              <X size={11} strokeWidth={2.6} />
            </button>
          ) : null}
        </label>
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
        <nav aria-label={t('audioWork.sfxLib.foldersAriaLabel')} className="flex w-[112px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-[var(--border)] px-2 pb-[calc(var(--drawer-under,0px)+10px)] pt-0.5">
          <RailLine on={!folder} label={t('audioWork.sfxLib.allSounds')} onClick={() => setFolder('')}>{t('audioWork.sfxLib.allSounds')}</RailLine>
          {roots.map((root) => (
            <RailLine key={root.path} on={folder === root.path} label={root.path} onClick={() => setFolder(root.path)} onDrop={() => drop(root.path)}>
              {baseName(root.path)}
            </RailLine>
          ))}
        </nav>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div ref={box} className="min-h-0 flex-1 px-3">
            {!page.ready ? (
              <p className="pt-8 text-center text-[12px] text-[var(--text-faint)]">{t('audioWork.sfxLib.loading')}</p>
            ) : problem && !shown.length ? null : !roots.length ? (
              <Empty icon="music" text={t('audioWork.sfxLib.emptyNoFolder')} action={t('audioWork.sfxLib.addFolder')} onAction={choose} />
            ) : !shown.length ? (
              query ? <Empty icon="search" text={t('audioWork.sfxLib.emptyNoMatch').replace('{q}', query)} />
                : <Empty icon="music" text={t('audioWork.sfxLib.emptyNoSound')} action={t('audioWork.sfxLib.emptyScanAction')} onAction={scan} />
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
                    onPlay={() => play(asset)}
                    onAdd={onAdd ? () => onAdd(asset) : undefined}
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
