/**
 * 素材区：这一页的音效摆成什么样 —— 网格（卡片）/ 列表（行）两种画法、空态、计数行，
 * 以及浮在它上面的那几件东西：已选工具条、「移动到…」与「打标签」两个弹层、
 * 从系统拖进来时的那层高亮、还有「相似音效」的那一叠。
 *
 * 搬移自 `SfxLibraryPanel`（纯搬移，行为不变）：原来这些都挤在面板的右手边，文件长到读不动；
 * 现在这一块自己成一个组件，面板只留「有哪些素材、选了哪些、动作要去哪」。
 *
 * 这里管的事：
 *  - 盒子多宽多高 → 网格一行放几张卡片（自己量，不问面板）；
 *  - 框选：按住拖过空白处把一串素材选中（选中的集合在面板那边，这里只报出范围）；
 *  - 虚拟列表：只画看得见的那些行（`VirtualList`）。
 *
 * 不管的事：素材从哪来、筛选条件是什么、选中之后要做什么 —— 都是面板的事。
 */
import React from 'react';
import { Download, FolderInput, Sparkles, Tag, Trash2, X } from 'lucide-react';
import { useT } from '@/i18n';
import { canDragOutFiles } from '@/lib/resource-drag';
import { Empty } from '../icons';
import { SFX_CARD_HEIGHT, SFX_ROW_HEIGHT, SfxCard, SfxRow } from './SfxRow';
import { VirtualList } from './VirtualList';
import type { LibraryScope, SfxAsset } from './lib/api';

/** 网格的窄卡片宽度，以及卡片之间的空隙：放得下几张就放几张 */
const CARD_MIN = 148;
const GAP = 8;

/** 画法：格子 / 列表 */
export type SfxView = 'grid' | 'list';

/** 「移动到…」里的一项目标文件夹 */
export interface SfxMoveTarget {
  root: string;
  rel: string;
  label: string;
  depth: number;
}

export interface SfxAssetGridProps {
  /* ---- 这一页有什么 ---- */
  /** 当前这一页的素材 */
  items: readonly SfxAsset[];
  /** 全库符合条件的条数（计数行） */
  total: number;
  /** 首页还在路上 */
  ready: boolean;
  /** 出错了（列表空的时候不再画空态：报错优先） */
  problem: string | null;
  /** 画法：格子 / 列表 */
  view: SfxView;
  /** 库种类（音效 / 音乐：文案不同） */
  scope: LibraryScope;
  /** 当前搜索词（空态文案里带出来） */
  query: string;
  /** 当前浏览的目录（'' 是全库）：列表的 key 带着它，换目录就重新起一张表 */
  folder: string;
  /**
   * 列表的「重置键」（筛选 / 排序 / 随机种子合成，顺序无关）。
   * 一变就重新起一张表、回到顶部 —— 筛选后的第一屏必须看得见。
   */
  resetKey?: string;
  /** 有没有登记过文件夹（空态分两种） */
  hasRoots: boolean;

  /* ---- 选中 ---- */
  /** 已选中的素材 id */
  selected: ReadonlySet<string>;
  /** 点一行：面板读 Ctrl / Shift 决定是选中、切换还是延长 */
  onSelect: (asset: SfxAsset, e: React.MouseEvent) => void;
  /** 框选：面板把选择权接回去（from / to 是这一页里的下标） */
  onMarquee: (from: number, to: number, add: boolean) => void;
  /** 点空白：清空选择 */
  onClearSelection: () => void;

  /* ---- 播放 ---- */
  /** 正在放的那一条 */
  isPlaying: (asset: SfxAsset) => boolean;
  /** 试过但放不出来的那一条 */
  isFailed: (asset: SfxAsset) => boolean;
  /** 听到哪儿了（0~1，波形自己读） */
  playedOf: (asset: SfxAsset) => number;
  /** 试听 */
  onPlay: (asset: SfxAsset) => void;
  /** 加入时间线（没有就不画那个「+」） */
  onAdd?: (asset: SfxAsset) => void;
  /** 多选拖出时带的文件（单选时不带） */
  chosenFiles: readonly string[];
  /** 最后点过的那一条 */
  pickedId: string | null;

  /* ---- 翻页 ---- */
  /** 快到底了：该要下一页 */
  onNearEnd: () => void;

  /* ---- 空态的动作 ---- */
  /** 去加一个文件夹 */
  onChooseFolder: () => void;
  /** 立即扫描 */
  onScan: () => void;

  /* ---- 已选工具条 ---- */
  /** 打标签的弹层开着吗 */
  tagEditor: boolean;
  /** 打开 / 收起打标签的弹层 */
  onToggleTagEditor: () => void;
  /** 正在写标签 */
  tagBusy: boolean;
  /** 打开「移动到…」 */
  onOpenMove: () => void;
  /** 把选中的文件复制到人挑的文件夹 */
  onExportChosen: () => void;
  /** 从库里移出（先问一次） */
  onAskRemove: () => void;

  /* ---- 「移动到…」弹层 ---- */
  /** 开着吗 */
  moving: boolean;
  /** 可去的文件夹（null = 还在读） */
  moveTargets: readonly SfxMoveTarget[] | null;
  /** 点一个：整批挪过去 */
  onMoveTo: (root: string, rel: string) => void;
  /** 关掉 */
  onCloseMove: () => void;

  /* ---- 「打标签」弹层 ---- */
  /** 选中的素材上已有的用户标签 */
  chosenTags: readonly string[];
  /** 输入框里的字 */
  tagDraft: string;
  /** 改输入框 */
  onTagDraftChange: (next: string) => void;
  /** 回车加标签 */
  onAddTag: () => void;
  /** 加 / 去 / 清空 */
  onTagChosen: (mode: 'add' | 'remove' | 'replace', list: string[]) => void;
  /** 关掉 */
  onCloseTagEditor: () => void;

  /* ---- 活动标签条（与侧栏同源） ---- */
  /** 当前生效的标签筛选 */
  tagFilter: readonly string[];
  /** 点标签：去掉它 */
  onToggleTag: (tag: string) => void;
  /** 清空全部 */
  onClearTagFilter: () => void;

  /* ---- 从系统拖进来的文件 ---- */
  /** 列表上方发着光（说明会复制一份进来） */
  fileOver: boolean;
  /** 拖着文件进了这一块 */
  onFileDragOver: (e: React.DragEvent) => void;
  /** 拖着文件离开了这一块 */
  onFileDragLeave: (e: React.DragEvent) => void;
  /** 松手了：把文件复制进库 */
  onFileDrop: (e: React.DragEvent) => void;

  /* ---- 相似音效 ---- */
  /** 弹层开着吗 */
  similarOpen: boolean;
  /** 开 / 关相似音效的弹层 */
  onToggleSimilar: () => void;
  /** 弹层里画什么（面板那边算好数据，把面板本身给过来） */
  similarPanel: React.ReactNode;
}

export function SfxAssetGrid(props: SfxAssetGridProps) {
  const t = useT();
  const {
    items, total, ready, problem, view, scope, query, folder, resetKey, hasRoots,
    selected, onSelect, onMarquee, onClearSelection,
    isPlaying, isFailed, playedOf, onPlay, onAdd, chosenFiles, pickedId,
    onNearEnd, onChooseFolder, onScan,
    tagEditor, onToggleTagEditor, tagBusy, onOpenMove, onExportChosen, onAskRemove,
    moving, moveTargets, onMoveTo, onCloseMove,
    chosenTags, tagDraft, onTagDraftChange, onAddTag, onTagChosen, onCloseTagEditor,
    tagFilter, onToggleTag, onClearTagFilter,
    fileOver, onFileDragOver, onFileDragLeave, onFileDrop,
    similarOpen, onToggleSimilar, similarPanel,
  } = props;

  /* ---------------------------------------------------------------- 盒子与网格 */

  /* the box the list lives in: its size is what the grid is laid out from */
  const box = React.useRef<HTMLDivElement>(null);
  const [room, setRoom] = React.useState(0);
  const [wide, setWide] = React.useState(0);

  /* how tall the list's box is: the window is drawn from pixels, not from guesses */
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

  const columns = Math.max(1, Math.floor((wide + GAP) / (CARD_MIN + GAP)));
  /* the grid is a window of rows, each a row of cards: the same virtualization as the list */
  const tiles = React.useMemo(() => {
    const rows: SfxAsset[][] = [];
    for (let i = 0; i < items.length; i += columns) rows.push(items.slice(i, i + columns));
    return rows;
  }, [items, columns]);

  /* ---------------------------------------------------------------- 框选 */

  const rowStep = view === 'grid' ? SFX_CARD_HEIGHT : SFX_ROW_HEIGHT;
  const perRow = view === 'grid' ? columns : 1;

  /* 框选：起点、位移、是否已经算过一帧 */
  const band = React.useRef<{
    x0: number; y0: number; add: boolean; active: boolean; frame: number; index0: number;
  } | null>(null);
  const [bandBox, setBandBox] = React.useState<{ left: number; top: number; width: number; height: number } | null>(null);

  /* 指针落在第几行：滚动位置 + 该点在列表盒里的位置，按行高取整 */
  const indexAt = (clientY: number) => {
    const el = box.current;
    const scroller = el?.querySelector<HTMLElement>('[data-sfx-scroller]') ?? null;
    if (!el || !scroller) return 0;
    const y = scroller.scrollTop + (clientY - el.getBoundingClientRect().top);
    const row = Math.max(0, Math.floor(y / rowStep));
    return Math.max(0, Math.min(items.length - 1, row * perRow));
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
    const to = Math.min(items.length - 1, Math.floor(Math.max(state.index0, last) / perRow) * perRow + perRow - 1);
    onMarquee(from, to, state.add);
  };

  const startBand = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    /* 只在空白处起框：按在行 / 卡片 / 按钮上是选中或拖出，不是框选 */
    if (target.closest('[data-sfx-row],[data-sfx-card],button,input,a,[role="menu"]')) return;
    if (!items.length) return;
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
      if (state && !state.active && !state.add) onClearSelection();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  };

  /* ---------------------------------------------------------------- 相似音效 */

  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onDragOver={onFileDragOver}
      onDragLeave={onFileDragLeave}
      onDrop={onFileDrop}
    >
      {/* 浮出的选择条：已选 N 项、移动到…、删除（Delete）、取消 */}
      {selected.size ? (
        <div className="relative z-20 mx-3 mb-1 flex h-9 shrink-0 items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg-raised)] px-2 shadow-[var(--shadow-lg)]">
          <span className="min-w-0 flex-1 truncate text-[12px] tabular-nums text-[var(--text-muted)]">
            {t('audioWork.sfxLib.selectionCount').replace('{n}', String(selected.size))}
          </span>
          <button type="button" onClick={onToggleTagEditor} disabled={tagBusy}
            aria-pressed={tagEditor} aria-busy={tagBusy}
            className="flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
            <Tag size={12} />{t('audioWork.sfxLib.tagEdit')}
          </button>
          <button type="button" onClick={onOpenMove}
            className="flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
            <FolderInput size={12} />{t('audioWork.sfxLib.moveTo')}
          </button>
          {/* 相似音效：只选了一条才有参照物 */}
          <button type="button" onClick={onToggleSimilar} disabled={selected.size !== 1}
            aria-pressed={similarOpen}
            className="flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-40">
            <Sparkles size={12} />{t('audioWork.sfxLib.similar.title')}
          </button>
          {canDragOutFiles() ? (
            <button type="button" onClick={onExportChosen} title={t('audioWork.sfxLib.exportSelected')}
              className="flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
              <Download size={12} />{t('audioWork.sfxLib.exportSelected')}
            </button>
          ) : null}
          <button type="button" onClick={onAskRemove} title={t('audioWork.sfxLib.deleteHint')}
            className="flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--err)] hover:bg-[var(--bg-hover)]">
            <Trash2 size={12} />{t('audioWork.sfxLib.deleteSelected')}
          </button>
          <button type="button" onClick={onClearSelection} aria-label={t('audioWork.sfxLib.clearSelection')}
            className="grid h-7 w-6 shrink-0 place-items-center rounded-[6px] text-[var(--text-faint)] hover:bg-[var(--bg-hover)]">
            <X size={12} />
          </button>
        </div>
      ) : null}
      {/* 相似音效：给选中的那一条看看音色相近的（靠左摆，避开右边那两个弹层） */}
      {similarOpen && similarPanel ? (
        <div className="absolute left-3 top-11 z-30 w-[280px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-raised)] p-2 shadow-[var(--shadow-lg)]">
          {similarPanel}
        </div>
      ) : null}
      {/* 移动到…：列出现有文件夹，点一个就整批挪过去 */}
      {/* 活动标签：每个都能单个去掉，也能一次清空（筛选条与侧栏同源） */}
      {tagFilter.length ? (
        <div className="relative z-10 mx-3 mb-1 flex min-h-7 shrink-0 flex-wrap items-center gap-1 rounded-[6px] bg-[var(--bg-field)] px-2 py-1">
          {tagFilter.map((tag) => (
            <button key={tag} type="button" onClick={() => onToggleTag(tag)} title={t('audioWork.sfxLib.tagRemove')}
              className="flex items-center gap-1 rounded-[6px] bg-[var(--bg-pressed)] px-1.5 py-0.5 text-[11px] text-[var(--text)] hover:text-[var(--err)]">
              {tag}<X size={9} />
            </button>
          ))}
          <button type="button" onClick={onClearTagFilter}
            className="ml-auto shrink-0 text-[11px] text-[var(--text-faint)] hover:text-[var(--text)]">
            {t('audioWork.sfxLib.filterTagsClear')}
          </button>
        </div>
      ) : null}
      {moving ? (
        <div className="absolute right-3 top-11 z-30 w-[220px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-raised)] p-1 shadow-[var(--shadow-lg)]">
          <p className="px-2 py-1 text-[11px] font-medium text-[var(--text-faint)]">{t('audioWork.sfxLib.moveToTitle')}</p>
          <div className="max-h-64 overflow-y-auto">
            {moveTargets === null ? (
              <p className="px-2 py-1.5 text-[12px] text-[var(--text-faint)]">{t('audioWork.sfxLib.loading')}</p>
            ) : moveTargets.length ? moveTargets.map((one) => (
              <button key={`${one.root}\u0000${one.rel}`} type="button" onClick={() => onMoveTo(one.root, one.rel)}
                style={{ paddingLeft: 8 + one.depth * 10 }}
                title={one.rel || one.label}
                className="block w-full truncate rounded-[6px] px-2 py-1 text-left text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
                {one.label}
              </button>
            )) : <p className="px-2 py-1.5 text-[12px] text-[var(--text-faint)]">{t('audioWork.sfxLib.moveNoTargets')}</p>}
          </div>
          <button type="button" onClick={onCloseMove}
            className="mt-1 w-full rounded-[6px] px-2 py-1 text-left text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
            {t('audioWork.sfxLib.cancel')}
          </button>
        </div>
      ) : null}
      {/* 多选打标签：输入回车即加；已有标签逐个可去，也能一次清空（ucs: 系统标签不动） */}
      {tagEditor && selected.size ? (
        <div className="absolute right-3 top-11 z-30 w-[240px] rounded-[6px] border border-[var(--border)] bg-[var(--bg-raised)] p-2 shadow-[var(--shadow-lg)]">
          <p className="pb-1 text-[11px] font-medium text-[var(--text-faint)]">
            {t('audioWork.sfxLib.tagEditorTitle').replace('{n}', String(selected.size))}
          </p>
          <form onSubmit={(e) => { e.preventDefault(); onAddTag(); }}>
            <input autoFocus value={tagDraft} onChange={(e) => onTagDraftChange(e.target.value)} disabled={tagBusy}
              placeholder={t('audioWork.sfxLib.tagInputPlaceholder')} aria-label={t('audioWork.sfxLib.tagInputPlaceholder')}
              className="h-7 w-full rounded-[6px] bg-[var(--bg-field)] px-2 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)] disabled:opacity-60" />
          </form>
          <div className="mt-1 flex max-h-28 flex-wrap gap-1 overflow-y-auto">
            {chosenTags.map((tag) => (
              <span key={tag} className="flex items-center gap-0.5 rounded-[6px] bg-[var(--bg-pressed)] px-1.5 py-0.5 text-[11px] text-[var(--text)]">
                <span className="max-w-[140px] truncate">{tag}</span>
                <button type="button" onClick={() => onTagChosen('remove', [tag])} disabled={tagBusy}
                  aria-label={t('audioWork.sfxLib.tagRemove')}
                  className="text-[var(--text-faint)] hover:text-[var(--err)] disabled:opacity-40"><X size={9} /></button>
              </span>
            ))}
            {!chosenTags.length ? <p className="px-1 text-[11px] text-[var(--text-faint)]">{t('audioWork.sfxLib.tagEmpty')}</p> : null}
          </div>
          <div className="mt-1 flex items-center gap-1">
            <button type="button" onClick={() => onTagChosen('replace', [])} disabled={tagBusy || !chosenTags.length}
              className="rounded-[6px] px-1.5 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-40">
              {t('audioWork.sfxLib.tagClearSelection')}
            </button>
            <button type="button" onClick={onCloseTagEditor}
              className="ml-auto rounded-[6px] px-1.5 py-1 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
              {t('audioWork.sfxLib.cancel')}
            </button>
          </div>
          {tagBusy ? <p className="pt-1 text-[11px] text-[var(--text-faint)]">{t('audioWork.sfxLib.tagBusy')}</p> : null}
        </div>
      ) : null}
      {/* 从系统拖进来：整块列表发亮，说明会复制一份进来 */}
      {fileOver ? (
        <div className="pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-[8px] border-2 border-dashed border-[var(--accent)] bg-[var(--accent)]/10">
          <span className="max-w-[80%] rounded-[6px] bg-[var(--bg-raised)] px-2 py-1 text-center text-[12px] text-[var(--text)]">
            {t('audioWork.sfxLib.importDrop')}
          </span>
        </div>
      ) : null}
      <div ref={box} onPointerDown={startBand} className="relative min-h-0 flex-1 px-3">
        {bandBox ? (
          <div className="pointer-events-none absolute z-10 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)]/15"
            style={bandBox} />
        ) : null}
        {!ready ? (
          <p className="pt-8 text-center text-[12px] text-[var(--text-faint)]">{t('audioWork.sfxLib.loading')}</p>
        ) : problem && !items.length ? null : !hasRoots ? (
          <Empty icon="music" text={t(scope === 'music' ? 'audioWork.musicLib.emptyNoFolder' : 'audioWork.sfxLib.emptyNoFolder')} action={t('audioWork.sfxLib.addFolder')} onAction={onChooseFolder} />
        ) : !items.length ? (
          query ? <Empty icon="search" text={t('audioWork.sfxLib.emptyNoMatch').replace('{q}', query)} />
            : <Empty icon="music" text={t(scope === 'music' ? 'audioWork.musicLib.emptyNoMusic' : 'audioWork.sfxLib.emptyNoSound')} action={t(scope === 'music' ? 'audioWork.musicLib.emptyScanAction' : 'audioWork.sfxLib.emptyScanAction')} onAction={onScan} />
        ) : view === 'grid' ? (
          <VirtualList
            key={`${folder}\u0000${query}\u0000${resetKey ?? ''}\u0000grid\u0000${columns}`}
            items={tiles}
            rowHeight={SFX_CARD_HEIGHT}
            height={room}
            onNearEnd={onNearEnd}
            render={(row) => (
              <div className="grid gap-2 pb-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
                {row.map((asset) => (
                  <SfxCard
                    key={asset.id}
                    asset={asset}
                    picked={pickedId === asset.id}
                    selected={selected.has(asset.id)}
                    onSelect={(e) => onSelect(asset, e)}
                    playing={isPlaying(asset)}
                    failed={isFailed(asset)}
                    played={playedOf(asset)}
                    onPlay={() => onPlay(asset)}
                    onPreview={() => onPlay(asset)}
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
            key={`${folder}\u0000${query}\u0000${resetKey ?? ''}`}
            items={items}
            rowHeight={SFX_ROW_HEIGHT}
            height={room}
            onNearEnd={onNearEnd}
            render={(asset) => (
              <SfxRow
                asset={asset}
                picked={pickedId === asset.id}
                selected={selected.has(asset.id)}
                onSelect={(e) => onSelect(asset, e)}
                playing={isPlaying(asset)}
                failed={isFailed(asset)}
                played={playedOf(asset)}
                onPlay={() => onPlay(asset)}
                onPreview={() => onPlay(asset)}
                onAdd={onAdd ? () => onAdd(asset) : undefined}
                scope={scope}
                files={selected.has(asset.id) && chosenFiles.length > 1 ? chosenFiles : undefined}
              />
            )}
          />
        )}
      </div>
      {items.length ? (
        <p className="mb-[var(--drawer-under,0px)] shrink-0 px-3 py-1.5 text-[11px] tabular-nums text-[var(--text-faint)]">
          {t('audioWork.sfxLib.count').replace('{shown}', items.length.toLocaleString()).replace('{total}', total.toLocaleString())}
        </p>
      ) : null}
    </div>
  );
}

export default SfxAssetGrid;
