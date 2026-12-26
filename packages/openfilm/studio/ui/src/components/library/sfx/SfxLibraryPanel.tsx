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
 *
 * Split (OPTIMIZATION-1.0.11-PLAN §5.1, A1-03): the folder tree and its governance live in `SfxFolderRail`; this
 * panel keeps the list itself — the words, the page, selection, tags, imports, playback and the similar shelf.
 *
 * 筛选 / 排序是**服务端**的（A2-15..17）：`filter` / `sortKey` / `filterResetKey` 原样进 `libraryPage`，
 * 翻页与总数因此在全库口径上一致；面板再用模型层函数做一次显示一致性校验：
 *  - `filterResetKey`：页缓存与虚拟列表的重置键（筛选一变就回顶、重新取数）；
 *  - `buildLibraryFilter`：按服务端给的富字段（`meta=1`）复核这一页，防两边口径漂移；
 *  - `orderLibraryAssets`：浏览态的本地排序（与服务端同键，幂等），语义 / 随机态保持服务端顺序。
 *
 * 布尔检索（A3-13/14）：合法表达式原样交给服务端（它按同一套运算符求值），
 * 面板先用 `buildQuery` 判合法性 —— 写错就不发请求，搜索框下方由 `SfxSearchSuggest` 指出错在哪。
 */
import React from 'react';
import { FolderPlus, LayoutGrid, List, RotateCw, Upload, X } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { exportFilesToFolder } from '@/lib/resource-drag';
import { SelectionModel } from '@/lib/selection';
import { StatusNote } from '../StatusNote';
import { ConfirmDialog } from '../../ConfirmDialog';
import {
  addRoot, deleteAssets, fileUrl, libraryPage, listFolders, listRoots, listTags, moveMany, setAssetTags,
  type LibraryPageParams, type LibraryScope, type SfxAsset, type SfxFolder, type SfxPage, type SfxRoot, type SfxTag,
} from './lib/api';
import { createPageCache, pageKey } from './lib/pageCache';
import { scanOnce, useScanning, useUnreachableRoots } from './lib/scan-coordinator';
import {
  buildLibraryFilter, EMPTY_LIBRARY_FILTER, filterResetKey, type LibraryFilter,
} from './lib/libraryFilter';
import { orderLibraryAssets } from './lib/libraryOrder';
import { buildQuery, hasBooleanSyntax } from './lib/query';
import { pushSearchHistory, readSearchHistory, writeSearchHistory } from './lib/searchHistory';
import { colorBucketsOf } from './lib/colors';
import type { AssetAnalysis, LibrarySort } from './lib/types';
import { baseName, folderOfPath } from './lib/sfxDrag';
import { normalizeFolderPath, pathProblem } from './lib/rootPath';
import { useSfxImport } from './lib/useSfxImport';
import { SfxAssetGrid, type SfxView } from './SfxAssetGrid';
import { SfxFilterBar } from './SfxFilterBar';
import { SfxFolderRail } from './SfxFolderRail';
import { SfxSearchSuggest } from './SfxSearchSuggest';
import { SfxSimilarPanel, toAsset } from './SfxSimilarPanel';
import { SfxTagRail } from './SfxTagRail';
import { sfxWaveUrl } from '../audio/AudioPeakWave';
import type { AudioPreviewItem } from '../audio/AudioPreview';
import type { Player } from '../AudioList';

/* rows a page holds (the server's own default) */
const PAGE = 80;

/* where the list's view is kept on this computer; one place per library, so a rename cannot drift */
const VIEW_KEYS = { sfx: 'openfilm.sfxLibrary.view', music: 'openfilm.musicLibrary.view' } as const;
function viewAtStart(scope: LibraryScope): SfxView {
  try { return localStorage.getItem(VIEW_KEYS[scope]) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
}

interface Page { items: SfxAsset[]; total: number; ready: boolean }

const FIRST: Page = { items: [], total: 0, ready: false };
const previewId = (asset: SfxAsset, scope: LibraryScope) => `local:${scope}:${asset.id}`;
/* 收藏维度在面板里不启用：服务端还没有收藏索引，给空集会让「只看收藏」变成空列表 */
const NO_IDS: ReadonlySet<string> = new Set();

export function SfxLibraryPanel({ audioPlayer, onAdd, scope = 'sfx' }: { audioPlayer: Player<AudioPreviewItem>; onAdd?: (asset: SfxAsset) => void; scope?: LibraryScope }) {
  const t = useT();
  const [roots, setRoots] = React.useState<SfxRoot[]>([]);
  /* the folder shown ('' is all of them), the words typed and the words searched */
  const [folder, setFolder] = React.useState('');
  const [typed, setTyped] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState<Page>(FIRST);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  /* 语义检索的呈现态（§4.7.4）：请求在途 = loading（首用要下载模型）；服务端降级（matchSource=keyword）= fallback，降级不是错误 */
  const [semantic, setSemantic] = React.useState<'loading' | 'fallback' | null>(null);
  /* the folder's path typed by hand, when the system's picker is not there */
  const [typing, setTyping] = React.useState(false);
  const [path, setPath] = React.useState('');
  const [picked, setPicked] = React.useState<string | null>(null);
  /* the list's view (tiles or lines), and the room its box has: the grid's columns are read from it */
  const [view, setView] = React.useState<SfxView>(() => viewAtStart(scope));
  /* 扫描态是共享单例的（启动扫描与本面板的刷新是同一次）；不可访问目录由协调器在落定后给出 */
  const scanning = useScanning();
  const unreachable = useUnreachableRoots();
  /* asks the list again: after a scan, or a folder added or dropped */
  const [round, setRound] = React.useState(0);
  /* 从库里移出（只动索引）的确认框 */
  const [assetConfirm, setAssetConfirm] = React.useState<{ paths: string[]; count: number; trash: boolean } | null>(null);
  /* 「移动到…」的目标文件夹清单 */
  const [moving, setMoving] = React.useState(false);
  const [folderMoving, setFolderMoving] = React.useState(false); /* 左栏正把文件夹拖去别处（状态条显示「正在移动」） */
  const [moveTargets, setMoveTargets] = React.useState<{ root: string; rel: string; label: string; depth: number }[] | null>(null);
  /* 浏览的文件夹属于哪个根（'' 是全库）：导入要一个确切的落点 */
  const [folderRoot, setFolderRoot] = React.useState<string | null>(null);
  /* 导入（多选文件 / 左栏右键 / 系统拖入）：在途与拖入高亮在 hook 里，落点由 folder / folderRoot 决定 */
  const { importing, fileOver, chooseImport, importInto, importDropped, dragFilesOver, dragFilesLeave, dropFiles } = useSfxImport({
    scope, roots, folder, folderRoot,
    onProblem: setProblem, onNote: setNote, onChanged: () => setRound((n) => n + 1),
  });
  /* 标签：清单、当前筛选（多个为 AND）；清单里的搜索词与折叠态在标签轨那边 */
  const [tags, setTags] = React.useState<SfxTag[]>([]);
  const [tagFilter, setTagFilter] = React.useState<string[]>([]);
  /* 多选打标签的弹层、输入草稿与在途状态 */
  const [tagEditor, setTagEditor] = React.useState(false);
  const [tagDraft, setTagDraft] = React.useState('');
  const [tagBusy, setTagBusy] = React.useState(false);
  /* 筛选栏的条件（模型层的形状）：面板持有，筛选栏只负责改；接线见下面 page effect */
  const [filter, setFilter] = React.useState<LibraryFilter>(EMPTY_LIBRARY_FILTER);
  /* 筛选栏的排序键 */
  const [sortKey, setSortKey] = React.useState<LibrarySort>('name');
  /* 随机视角的种子：换一批只换它，列表的缓存键跟着变 */
  const [randomSeed, setRandomSeed] = React.useState(0x5f3a1c07);
  /* 最近搜过的词（本机存的）：搜索框里能回选；回车时由面板记一条 */
  const [searchHistory, setSearchHistory] = React.useState<string[]>(() => readSearchHistory());
  /* 「相似音效」的弹层开着吗 */
  const [similarOpen, setSimilarOpen] = React.useState(false);
  /* 页缓存：切走再切回同一目录 / 搜索时先给缓存的页，Eagle 式「即时」 */
  const pages = React.useRef(createPageCache<SfxPage>(12));
  const pageVersion = React.useRef<number | null>(null);

  /* 多选：锚点 + 集合，列表顺序按当前页的条目；选中态另存一份 state 供渲染 */
  const chooser = React.useRef(new SelectionModel());
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(() => new Set());
  const syncSelected = React.useCallback(() => setSelected(new Set(chooser.current.ids)), []);
  const shell = React.useRef<HTMLDivElement>(null);

  /* the page in flight, the list as the scroller's ask sees it, and the words and folder that ask belongs to */
  const generation = React.useRef(0);
  const asking = React.useRef(false);
  const live = React.useRef({ items: [] as SfxAsset[], total: 0, query: '', folder: '', tags: [] as string[] });
  live.current = { items: page.items, total: page.total, query, folder, tags: tagFilter };
  /* 当前查询的筛选 / 排序形状：`more()` 用 ref 读，避免翻页时拿到旧闭包 */
  const liveQuery = React.useRef({
    filter: EMPTY_LIBRARY_FILTER as LibraryFilter,
    filterKey: '',
    sort: 'name' as LibrarySort | 'random',
    semantic: false,
    seed: 0,
  });
  /* 扫描开始那一刻的条目总数：落定重取完成后拿差值报「已更新 n 个」 */
  const scanBefore = React.useRef<number | null>(null);
  const wasScanning = React.useRef(false);

  /* ---- 查询形状（A2-15..17 / A3-13）：所有入口共用这一份推导 ---- */
  const searching = query.trim() !== '';
  const booleanQuery = searching && hasBooleanSyntax(query);
  /* 布尔表达式写错：不发请求，搜索框下方已经指出错在哪 */
  const queryInvalid = booleanQuery && !buildQuery(query).valid;
  const randomView = filter.quick === 'random';
  /* 语义融合只用于「普通词搜索 + 名称序」；显式排序 / 随机视角按用户选的来 */
  const semanticOn = searching && !booleanQuery && !queryInvalid && !randomView && sortKey === 'name';
  const effectiveSort: LibrarySort | 'random' = randomView ? 'random' : sortKey;
  /* 缓存 / 重置键用的筛选形状：随机种子在 pageKey 里单独带，这里固定 0，避免双重编码 */
  const filterKey = filterResetKey(filter, { view: 'server', columns: 0, randomSeed: 0 });
  /* 虚拟列表的重置键：筛选 / 排序 / 种子任一变化就回顶 */
  const resetKey = `${filterResetKey(filter, { view, columns: 0, randomSeed })}|${sortKey}`;
  liveQuery.current = { filter, filterKey, sort: effectiveSort, semantic: semanticOn, seed: randomSeed };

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
  const reloadRoots = React.useCallback(() => { readRoots(); }, [readRoots]);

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

  /* 预取 / 翻页共用的请求形状：与首页那一份逐字段一致（首页保留字面量，静态检查要看到全参数） */
  const pageParams = React.useCallback((offset: number): LibraryPageParams => ({
    offset, limit: PAGE, q: query, folder, tags: tagFilter,
    semantic: semanticOn ? 1 : 0,
    sort: semanticOn ? undefined : effectiveSort,
    seed: randomSeed, meta: 1,
    quick: filter.quick, colors: filter.colors, shapes: filter.shapes, ratings: filter.ratings,
    formats: filter.formats, ucs: filter.ucs, matchAll: filter.matchAllTags,
    durationMin: filter.durationMin ?? undefined, durationMax: filter.durationMax ?? undefined,
    sampleRate: filter.sampleRate ?? undefined, channels: filter.channels ?? undefined,
    rmsMin: filter.rmsMin ?? undefined, rmsMax: filter.rmsMax ?? undefined,
    peakOffsetMin: filter.peakOffsetMin ?? undefined, peakOffsetMax: filter.peakOffsetMax ?? undefined,
  }), [query, folder, tagFilter, semanticOn, effectiveSort, randomSeed, filter]);

  /* the first page: a new folder / search / tag / filter starts the list over; a page kept from last time shows at once */
  React.useEffect(() => {
    const mine = ++generation.current;
    asking.current = true;
    if (queryInvalid) {
      /* 表达式写错了：不发请求；错误文案在搜索框下方（同一套 query.ts 的判据） */
      asking.current = false;
      setPage({ items: [], total: 0, ready: true });
      setProblem(null);
      setSemantic(null);
      return undefined;
    }
    setSemantic(semanticOn ? 'loading' : null);
    const key = pageKey(scope, {
      folder, tags: tagFilter, query, offset: 0, limit: PAGE,
      filterKey, sortKey: semanticOn ? undefined : effectiveSort, seed: randomSeed, semantic: semanticOn,
    });
    const cached = pages.current.get(key);
    if (cached) {
      asking.current = false;
      setPage({ items: cached.items, total: cached.total, ready: true });
      setProblem(null);
      setSemantic(semanticOn && cached.items.some((asset) => asset.match?.matchSource === 'keyword') ? 'fallback' : null);
      return undefined;
    }
    setPage(FIRST);
    void libraryPage({
      offset: 0, limit: PAGE, q: query, folder, tags: tagFilter,
      semantic: semanticOn ? 1 : 0,
      sort: semanticOn ? undefined : effectiveSort,
      seed: randomSeed, meta: 1,
      quick: filter.quick, colors: filter.colors, shapes: filter.shapes, ratings: filter.ratings,
      formats: filter.formats, ucs: filter.ucs, matchAll: filter.matchAllTags,
      durationMin: filter.durationMin ?? undefined, durationMax: filter.durationMax ?? undefined,
      sampleRate: filter.sampleRate ?? undefined, channels: filter.channels ?? undefined,
      rmsMin: filter.rmsMin ?? undefined, rmsMax: filter.rmsMax ?? undefined,
      peakOffsetMin: filter.peakOffsetMin ?? undefined, peakOffsetMax: filter.peakOffsetMax ?? undefined,
    }, scope).then((found) => {
      if (mine !== generation.current) return;
      rememberPage(key, found);
      setPage({ items: found.items, total: found.total, ready: true });
      setProblem(null);
      setSemantic(semanticOn && found.items.some((asset) => asset.match?.matchSource === 'keyword') ? 'fallback' : null);
      if (scanBefore.current !== null) {
        setNote(t('audioWork.sfxLib.scanDone').replace('{n}', String(Math.max(0, found.total - scanBefore.current))));
        scanBefore.current = null;
      }
      /* 预取下一页：滚到底之前就备好，加载条不再等一次往返 */
      if (found.items.length < found.total) {
        const nextKey = pageKey(scope, {
          folder, tags: tagFilter, query, offset: PAGE, limit: PAGE,
          filterKey, sortKey: semanticOn ? undefined : effectiveSort, seed: randomSeed, semantic: semanticOn,
        });
        window.setTimeout(() => {
          if (mine !== generation.current || pages.current.get(nextKey)) return;
          void libraryPage(pageParams(PAGE), scope)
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
  }, [folder, query, round, t, scope, tagFilter, rememberPage, pageParams,
    filter, filterKey, effectiveSort, randomSeed, semanticOn, queryInvalid]);

  /* the next page, as the last rows come into reach (the prefetched one, when it is already here) */
  const more = React.useCallback(() => {
    const now = live.current;
    if (asking.current || now.items.length >= now.total) return;
    const mode = liveQuery.current;
    const offset = now.items.length;
    const key = pageKey(scope, {
      folder: now.folder, tags: now.tags, query: now.query, offset, limit: PAGE,
      filterKey: mode.filterKey, sortKey: mode.semantic ? undefined : mode.sort, seed: mode.seed, semantic: mode.semantic,
    });
    const cached = pages.current.get(key);
    if (cached) {
      setPage((held) => ({ items: [...held.items, ...cached.items], total: cached.total, ready: true }));
      return;
    }
    asking.current = true;
    const mine = generation.current;
    void libraryPage({
      offset, limit: PAGE, q: now.query, folder: now.folder, tags: now.tags,
      semantic: mode.semantic ? 1 : 0,
      sort: mode.semantic ? undefined : mode.sort,
      seed: mode.seed, meta: 1,
      quick: mode.filter.quick, colors: mode.filter.colors, shapes: mode.filter.shapes,
      ratings: mode.filter.ratings, formats: mode.filter.formats, ucs: mode.filter.ucs,
      matchAll: mode.filter.matchAllTags,
      durationMin: mode.filter.durationMin ?? undefined, durationMax: mode.filter.durationMax ?? undefined,
      sampleRate: mode.filter.sampleRate ?? undefined, channels: mode.filter.channels ?? undefined,
      rmsMin: mode.filter.rmsMin ?? undefined, rmsMax: mode.filter.rmsMax ?? undefined,
      peakOffsetMin: mode.filter.peakOffsetMin ?? undefined, peakOffsetMax: mode.filter.peakOffsetMax ?? undefined,
    }, scope).then((found) => {
      if (mine !== generation.current) return;
      rememberPage(key, found);
      setPage((held) => ({ items: [...held.items, ...found.items], total: found.total, ready: true }));
    }, () => {
      if (mine === generation.current) setProblem(t('audioWork.sfxLib.genericError'));
    }).finally(() => {
      if (mine === generation.current) asking.current = false;
    });
  }, [t, scope, rememberPage]);

  /* the view picked: kept on this computer, so the drawer opens the way it was left */
  const pickView = (next: SfxView) => {
    setView(next);
    try { localStorage.setItem(VIEW_KEYS[scope], next); } catch { /* kept for this time only */ }
  };

  /* ---------------------------------------------------------------- 搜索词 */

  /* 回车：词记进本机历史（最近 10 条），并立刻用它搜 */
  const submitSearch = (text: string) => {
    const word = text.trim();
    if (!word) return;
    setTyped(word);
    setQuery(word);
    const next = pushSearchHistory(word, searchHistory);
    setSearchHistory(next);
    writeSearchHistory(next);
  };

  /* ---------------------------------------------------------------- 多选 */

  /* 选中跟着当前页的条目走；换搜索词 / 文件夹 / 筛选时清空，刷新（round）时保留 */
  const listKey = `${folder}\u0000${query}\u0000${filterKey}\u0000${sortKey}\u0000${randomSeed}`;
  const lastFilter = React.useRef(listKey);

  /* 服务端给的一页 → 模型层素材；筛选 / 排序 / 相似面板都用这一份，不再各转一遍 */
  const pageAssets = React.useMemo(() => page.items.map(toAsset), [page.items]);
  const analysisById = React.useMemo(() => {
    const out: Record<string, AssetAnalysis> = {};
    for (const one of page.items) {
      const found = one.analysis;
      if (!found) continue;
      out[one.id] = {
        assetId: one.id,
        duration: found.duration,
        sampleRate: found.sampleRate,
        channels: found.channels,
        peaks: [],
        rms: found.rms,
        peakOffset: found.peakOffset,
        analyzedAt: '',
      };
    }
    return out;
  }, [page.items]);
  const tagsById = React.useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const one of page.items) out[one.id] = one.tags;
    return out;
  }, [page.items]);

  /* 显示一致性校验：服务端已经筛过，这里用同一套模型复核这一页（口径漂移时宁可少画一行，也不画错的） */
  const guard = React.useMemo(() => buildLibraryFilter(
    { ...filter, folder: null }, // 目录由左栏单独持有，服务端在检索时也保留目录口径
    {
      hitIds: null,
      favoriteIds: NO_IDS,
      tagsOf: (id) => tagsById[id] ?? [],
      colorBucketsOf,
      now: Date.now(),
      searching,
      analysisOf: (id) => analysisById[id],
    },
  ), [filter, tagsById, analysisById, searching]);

  const shownAssets = React.useMemo(() => pageAssets.filter(guard), [pageAssets, guard]);
  /* 浏览态按人的选择在本地再排一遍（与服务端同键，幂等）；搜索 / 随机态保持服务端顺序 */
  const orderedIds = React.useMemo(() => {
    if (searching || randomView) return null;
    const ordered = orderLibraryAssets(
      shownAssets,
      sortKey,
      [],
      (one) => one.duration,
      undefined,
      (one) => analysisById[one.id]?.rms ?? 0,
    );
    return ordered.map((one) => one.id);
  }, [shownAssets, sortKey, searching, randomView, analysisById]);
  const shownItems = React.useMemo(() => {
    const allowed = new Set(shownAssets.map((one) => one.id));
    const base = page.items.filter((one) => allowed.has(one.id));
    if (!orderedIds) return base;
    const byId = new Map(base.map((one) => [one.id, one]));
    return orderedIds.map((id) => byId.get(id)).filter((one): one is SfxAsset => Boolean(one));
  }, [page.items, shownAssets, orderedIds]);

  React.useEffect(() => {
    chooser.current.setOrder(shownItems.map((one) => one.id));
    if (lastFilter.current !== listKey) {
      lastFilter.current = listKey;
      chooser.current.clear();
    }
    syncSelected();
  }, [shownItems, listKey, syncSelected]);

  const chosenAssets = React.useMemo(() => shownItems.filter((one) => selected.has(one.id)), [shownItems, selected]);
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

  /* 标签筛选：点一下加上、再点一下去掉；多个标签是 AND */
  const toggleTag = (tag: string) => {
    setTagFilter((now) => (now.includes(tag) ? now.filter((one) => one !== tag) : [...now, tag]));
  };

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
      /* round 一变，左栏重读受影响的树，列表也重取 */
      setRound((n) => n + 1);
    }, (error) => setProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')));
  };

  /* ---------------------------------------------------------------- 框选与键盘 */

  /* 框选的几何在素材区那边（它自己量得出一行多高、一行放几个）；这里只接它报上来的范围 */
  const marquee = (from: number, to: number, add: boolean) => {
    chooser.current.marquee({ from, to }, add);
    syncSelected();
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
      /* 弹层 / 左栏菜单开着时，Esc 归它们 */
      if (moveTargets || assetConfirm) return;
      if (selected.size) {
        /* Let the drawer dismiss an active audition on the same Escape. */
        if (!audioPlayer.item) e.stopPropagation();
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

  /* 状态条统一走 StatusNote：移动文件夹 > 扫描中 > 导入中 > 语义加载 > 扫完 / 备注；降级与不可访问目录各占一条 warn */
  const infoNote = folderMoving ? t('audioWork.sfxLib.folderMoving')
    : scanning ? t('audioWork.sfxLib.scanning')
      : importing ? t('audioWork.sfxLib.importing')
        : semantic === 'loading' ? t('audioWork.sfxLib.semanticLoading')
          : note;
  /* how far the shared player has played, as the waveform reads it */
  const playedOf = (asset: SfxAsset): number =>
    (audioPlayer.item?.id === previewId(asset, scope) && audioPlayer.duration > 0
      ? Math.min(1, audioPlayer.time / audioPlayer.duration)
      : 0);
  /* 正在放的那一条 / 试过但放不出来的那一条 */
  const isPlaying = (asset: SfxAsset): boolean =>
    audioPlayer.item?.id === previewId(asset, scope) && (audioPlayer.playing || audioPlayer.loading);
  const isFailed = (asset: SfxAsset): boolean =>
    audioPlayer.item?.id === previewId(asset, scope) && audioPlayer.status === 'error';
  /* 参照的那一条：只选了一条才有（相似面板用） */
  const similarFor = selected.size === 1 ? shownItems.find((one) => one.id === [...selected][0]) ?? null : null;
  const similarTags = React.useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const one of shownItems) out[one.id] = one.tags;
    return out;
  }, [shownItems]);
  /* 参照的那一条没了（改了选择）：把弹层收起来 */
  React.useEffect(() => { if (!similarFor) setSimilarOpen(false); }, [similarFor]);
  /* 相似面板点了一条：把它选上 */
  const pickSimilar = (id: string) => {
    chooser.current.click(id);
    syncSelected();
  };
  /* 相似面板点了一条：试听它 */
  const playSimilar = (id: string) => {
    const one = shownItems.find((item) => item.id === id);
    if (one) play(one);
  };

  return (
    <div ref={shell} tabIndex={-1} onKeyDown={keyDown} onPointerDown={focusPanel}
      className="flex h-full min-h-0 min-w-0 flex-col outline-none" aria-busy={scanning}>
      {/* the words, the walk, and one more folder */}
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-2 pt-2.5">
        {/* 搜索框：最近搜过什么、标签补全、布尔语法报错都在这一格里（`SfxSearchSuggest`） */}
        <SfxSearchSuggest
          value={typed}
          onChange={setTyped}
          onSubmit={submitSearch}
          remember={false}
          history={searchHistory}
          tags={tags}
          className="min-w-0 flex-1"
          placeholder={t(scope === 'music' ? 'audioWork.musicLib.searchPlaceholder' : 'audioWork.sfxLib.searchPlaceholder')}
          ariaLabel={t(scope === 'music' ? 'audioWork.musicLib.searchPlaceholder' : 'audioWork.sfxLib.searchPlaceholder')}
        />
        {/* tiles or lines: the same place always, and the choice kept on this computer */}
        <span className="flex shrink-0 items-center gap-0.5">
          <button type="button" aria-pressed={view === 'grid'} title={t('media.viewGrid')} aria-label={t('media.viewGrid')}
            onClick={() => pickView('grid')}
            className={`grid h-8 w-7 place-items-center rounded-[6px] ${view === 'grid' ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
            <LayoutGrid size={13} />
          </button>
          <button type="button" aria-pressed={view === 'list'} title={t('media.viewList')} aria-label={t('media.viewList')}
            onClick={() => pickView('list')}
            className={`grid h-8 w-7 place-items-center rounded-[6px] ${view === 'list' ? 'bg-[var(--bg-pressed)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'}`}>
            <List size={13} />
          </button>
        </span>
        <button type="button" onClick={scan} disabled={scanning || !roots.length} title={t('audioWork.sfxLib.refresh')} aria-label={t('audioWork.sfxLib.refresh')}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:bg-transparent">
          <RotateCw size={14} className={scanning ? 'animate-spin motion-reduce:animate-none' : ''} />
        </button>
        <button type="button" onClick={choose} title={t('audioWork.sfxLib.referenceFolder')} aria-label={t('audioWork.sfxLib.referenceFolder')}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <FolderPlus size={15} />
        </button>
        {/* 复制进来的入口：系统多选文件对话框；拖进来的文件走列表上方的高亮区 */}
        <button type="button" onClick={chooseImport} disabled={!roots.length || importing}
          title={t('audioWork.sfxLib.importFilesHint')} aria-label={t('audioWork.sfxLib.importFilesHint')}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:bg-transparent">
          <Upload size={15} />
        </button>
      </div>
      {typing ? (
        <form className="flex shrink-0 items-center gap-1.5 px-3 pb-2" onSubmit={(e) => { e.preventDefault(); if (path.trim()) keep(path.trim()); }}>
          <input autoFocus value={path} onChange={(e) => setPath(e.target.value)} placeholder={t('audioWork.sfxLib.pathPlaceholder')} aria-label={t('audioWork.sfxLib.pathAriaLabel')}
            className="h-8 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-field)] px-2.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]" />
          <button type="submit" className="h-8 shrink-0 rounded-[6px] bg-[var(--accent)] px-2.5 text-[12px] font-medium text-[var(--on-accent)] hover:brightness-110">{t('audioWork.sfxLib.add')}</button>
          <button type="button" aria-label={t('audioWork.sfxLib.cancel')} onClick={() => { setTyping(false); setPath(''); setNote(null); }}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            <X size={14} />
          </button>
        </form>
      ) : null}
      {infoNote && !typing ? <StatusNote tone="info" text={infoNote} /> : null}
      {semantic === 'fallback' ? <StatusNote tone="warn" text={t('audioWork.sfxLib.semanticFallback')} /> : null}
      {unreachable.length ? <StatusNote tone="warn" text={t('audioWork.sfxLib.folderUnreachable').replace('{name}', unreachable.join('、'))} /> : null}
      {problem ? <StatusNote tone="error" text={problem} /> : null}

      {/* 筛选栏：条件由面板拿着（模型层的 `LibraryFilter`），筛选栏只负责改。
          这一版服务端已支持全部维度（`meta=1` 带富字段、sort/seed 排序），所以没有不可用项。 */}
      <SfxFilterBar
        filter={filter}
        onFilterChange={setFilter}
        sortKey={sortKey}
        onSortChange={setSortKey}
        onReset={() => { setFilter(EMPTY_LIBRARY_FILTER); setSortKey('name'); }}
        onReroll={randomView ? () => setRandomSeed((n) => (n + 0x9e3779b9) | 0) : undefined}
      />

      <div className="flex min-h-0 flex-1">
        {/* the folders first; one dropped with its "×" (index keeps what it walked); 目录治理整块在 `SfxFolderRail`，标签轨由面板渲染后塞进去 */}
        <SfxFolderRail
          scope={scope}
          roots={roots}
          folder={folder}
          round={round}
          tagRail={<SfxTagRail tags={tags} selected={tagFilter} onToggle={toggleTag} />}
          onPick={(next, root) => { setFolder(next); setFolderRoot(next ? root : null); }}
          onProblem={setProblem}
          onNote={setNote}
          onChanged={() => setRound((n) => n + 1)}
          onImportFiles={importInto}
          onDropFiles={importDropped}
          onClearSelection={clearSelected}
          onReloadRoots={reloadRoots}
          onFolderMovingChange={setFolderMoving}
        />

        <SfxAssetGrid
          items={shownItems}
          total={page.total}
          ready={page.ready}
          problem={problem}
          view={view}
          scope={scope}
          query={query}
          folder={folder}
          resetKey={resetKey}
          hasRoots={Boolean(roots.length)}
          selected={selected}
          onSelect={chooseAsset}
          onMarquee={marquee}
          onClearSelection={clearSelected}
          isPlaying={isPlaying}
          isFailed={isFailed}
          playedOf={playedOf}
          onPlay={play}
          onAdd={onAdd}
          chosenFiles={chosenFiles}
          pickedId={picked}
          onNearEnd={more}
          onChooseFolder={choose}
          onScan={scan}
          tagEditor={tagEditor}
          onToggleTagEditor={() => { setTagEditor((on) => !on); setTagDraft(''); }}
          tagBusy={tagBusy}
          onOpenMove={openMove}
          onExportChosen={() => void exportChosen()}
          onAskRemove={() => askRemoveAssets(false)}
          moving={moving}
          moveTargets={moveTargets}
          onMoveTo={moveChosen}
          onCloseMove={() => { setMoving(false); setMoveTargets(null); }}
          chosenTags={chosenTags}
          tagDraft={tagDraft}
          onTagDraftChange={setTagDraft}
          onAddTag={addTagToChosen}
          onTagChosen={tagChosen}
          onCloseTagEditor={() => { setTagEditor(false); setTagDraft(''); }}
          tagFilter={tagFilter}
          onToggleTag={toggleTag}
          onClearTagFilter={() => setTagFilter([])}
          fileOver={fileOver}
          onFileDragOver={dragFilesOver}
          onFileDragLeave={dragFilesLeave}
          onFileDrop={dropFiles}
          similarOpen={similarOpen}
          onToggleSimilar={() => setSimilarOpen((on) => !on)}
          similarPanel={similarOpen && similarFor ? (
            <SfxSimilarPanel
              asset={toAsset(similarFor)}
              assets={shownAssets}
              analyses={analysisById}
              tags={similarTags}
              limit={5}
              onPick={(one) => pickSimilar(one.id)}
              onPlay={(one) => playSimilar(one.id)}
            />
          ) : null}
        />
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
    </div>
  );
}

export default SfxLibraryPanel;
