/**
 * 素材库筛选栏：把**已有**的模型层（`libraryFilter` / `libraryOrder`）接到界面上。
 *
 * 设计约束（都是这轮接线定下的规矩，改动前先读）：
 *  1. **不持有筛选状态**：筛选条件由面板持有，本组件只负责画与改
 *     （受控组件）。这样翻页、后台刷新都不会把条件弄丢 ——
 *     「翻页后条件还在」不需要额外代码，它天然成立。
 *  2. **不依赖 store**：所有数据（目录、标签、排序键）都从 props 进。
 *     面板（`SfxLibraryPanel`）与服务端分页模型怎么变，这个组件都不用改。
 *  3. **不碰列表的滚动位置**：筛选变了以后列表要不要回顶，是面板按模型层
 *     那个「顺序无关的重置键」（`lib/libraryFilter.ts` 里导出的）决定的。
 *     这里既不给列表设 key，也不重渲染列表容器 —— 绕开它会让用户「刚滑到的位置白滑」。
 *  4. **一次改动 = 一次回调**：每个维度改完立刻把**整份** `LibraryFilter`
 *     交回面板（`onFilterChange`），面板再决定怎么去取数。
 *
 * 语义的唯一真相在模型层（`libraryFilter.ts`），这里只是控件：
 *  - 颜色 / 评分 / 形状 / 格式 / 标签：各自内部是 **OR**；
 *  - 标签的 AND 由 `matchAllTags` 开关控制（界面上是「同时包含 / 包含任一」）；
 *  - 不同维度之间是 **AND**；
 *  - 目录**含子目录**（模型层 `assetInFolder` 的口径，界面上写明了这一点）。
 */
import React from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { useT } from '@/i18n';
import { COLOR_BUCKETS, type ColorBucket } from './lib/colors';
import type { LibraryFilter } from './lib/libraryFilter';
import type { LibrarySort } from './lib/types';

/** 一枚可选的筛选标签 */
export interface SfxFilterTag {
  tag: string;
  count?: number;
}

/** 一个可选的目录 */
export interface SfxFilterFolder {
  path: string;
  name: string;
}

/**
 * 这一版的数据里**还没有**的维度。
 *
 * 为什么要有这个：服务端这一页的素材只有 id/name/path/folder/kind/duration/size/tags/ext，
 * **不带 meta** —— 颜色、形状、评分、最近使用时间都拿不到。
 * 这样的维度若照常可选，用户一点就是「一条都不剩」，那是假功能，
 * 比没有这个维度更坏。所以面板把它列进来，这些控件就画成不可点，并说明为什么。
 */
export type SfxUnavailableDimension = 'color' | 'rating' | 'recent' | 'random' | 'createdAt' | 'lastUsed' | 'ucs' | 'star';

export interface SfxFilterBarProps {
  /** 当前筛选条件（模型层的 `LibraryFilter`） */
  filter: LibraryFilter;
  /** 改筛选：给整份新的条件（不要就地改对象，模型层靠引用比较） */
  onFilterChange: (next: LibraryFilter) => void;
  /** 当前排序键 */
  sortKey: LibrarySort;
  /** 改排序 */
  onSortChange: (next: LibrarySort) => void;
  /** 目录候选 */
  folders?: readonly SfxFilterFolder[];
  /** 标签候选 */
  tags?: readonly SfxFilterTag[];
  /** 下拉里出现哪些排序键（不给就是全部） */
  sortKeys?: readonly LibrarySort[];
  /** 随机视角：换一批 */
  onReroll?: () => void;
  /** 清空全部筛选（不给就没有这个按钮） */
  onReset?: () => void;
  /** 一开始就展开「更多筛选」（默认收起） */
  defaultOpen?: boolean;
  /** 这一版还没有数据的维度：画成不可点，并说明为什么 */
  unavailable?: readonly SfxUnavailableDimension[];
  /** 筛选与排序只作用于当前页时，界面上要写明 */
  pageOnly?: boolean;
}

/** 排序键的默认顺序：先常用的，后补充的 */
const ALL_SORT_KEYS: readonly LibrarySort[] = [
  'name', 'duration', 'createdAt', 'lastUsed', 'loudness', 'ucs', 'star', 'size',
];

/** 时长档位（秒）。上界为 null = 没有上界 */
const DURATION_PRESETS: ReadonlyArray<{ key: string; min: number; max: number | null }> = [
  { key: 'd05', min: 0, max: 0.5 },
  { key: 'd2', min: 0.5, max: 2 },
  { key: 'd5', min: 2, max: 5 },
  { key: 'd30', min: 5, max: 30 },
  { key: 'd30plus', min: 30, max: null },
];

/** 常用采样率 */
const SAMPLE_RATES: ReadonlyArray<{ value: number; key: string }> = [
  { value: 44100, key: 'k44' },
  { value: 48000, key: 'k48' },
  { value: 96000, key: 'k96' },
];

/** 声道数 */
const CHANNELS: ReadonlyArray<{ value: number; key: string }> = [
  { value: 1, key: 'mono' },
  { value: 2, key: 'stereo' },
];

/** 评分档位（0 = 未评分，是合法的一档） */
const RATINGS: readonly number[] = [0, 1, 2, 3, 4, 5];

/**
 * 色板的**显示**颜色。
 *
 * 只用来画色块，不参与判定 —— 判定用的是 `colors.ts` 里按 HSL 分出来的色桶，
 * 两套东西各自负责「看起来是什么」和「实际上是什么」。
 */
const COLOR_SWATCH: Record<ColorBucket, string> = {
  red: '#ef4444', orange: '#f97316', amber: '#f59e0b', yellow: '#eab308', lime: '#84cc16',
  green: '#22c55e', teal: '#14b8a6', cyan: '#06b6d4', blue: '#3b82f6', indigo: '#6366f1',
  purple: '#a855f7', magenta: '#d946ef', pink: '#ec4899', brown: '#92400e', gray: '#9ca3af',
  black: '#1f2937', white: '#f5f5f5',
};

const QUICK_FILTERS = ['all', 'uncategorized', 'untagged', 'recent', 'random'] as const;

/** 一枚小按钮（筛选维度里到处都用） */
function Chip(props: {
  active: boolean;
  label: React.ReactNode;
  title?: string;
  /** 这一版没有这份数据：不可点（画成灰的） */
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      title={props.title}
      disabled={props.disabled}
      onClick={props.onClick}
      className={`h-6 shrink-0 rounded-[6px] px-2 text-[12px] transition-colors ${
        props.disabled
          ? 'cursor-not-allowed text-[var(--text-faint)] opacity-60'
          : props.active
            ? 'bg-[var(--bg-pressed)] text-[var(--text)]'
            : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
      }`}
    >
      {props.label}
    </button>
  );
}

/** 一个数值输入框（空 = 不限） */
function NumberField(props: {
  label: string;
  value: number | null;
  min?: number;
  max?: number;
  step?: number;
  onChange: (next: number | null) => void;
}) {
  return (
    <label className="flex items-center gap-1 text-[12px] text-[var(--text-muted)]">
      <span className="shrink-0">{props.label}</span>
      <input
        type="number"
        inputMode="decimal"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value ?? ''}
        onChange={(e) => {
          const raw = e.target.value.trim();
          if (!raw) {
            props.onChange(null);
            return;
          }
          const parsed = Number.parseFloat(raw);
          props.onChange(Number.isFinite(parsed) ? parsed : null);
        }}
        className="h-6 w-16 rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[12px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]"
      />
    </label>
  );
}

/** 一组维度的标题 */
function GroupLabel(props: { children: React.ReactNode }) {
  return <span className="shrink-0 text-[11px] text-[var(--text-faint)]">{props.children}</span>;
}

export function SfxFilterBar(props: SfxFilterBarProps) {
  const t = useT();
  const { filter, onFilterChange, sortKey, onSortChange } = props;
  const [open, setOpen] = React.useState(props.defaultOpen ?? false);

  /* 一次改动 = 整份条件交回去；模型层靠引用比较判断「变了」 */
  const patch = React.useCallback(
    (next: Partial<LibraryFilter>) => {
      onFilterChange({ ...filter, ...next });
    },
    [filter, onFilterChange],
  );

  const toggleIn = <T,>(list: readonly T[], item: T): T[] =>
    list.includes(item) ? list.filter((one) => one !== item) : [...list, item];

  const sortKeys = props.sortKeys ?? ALL_SORT_KEYS;
  const folder = props.folders?.find((one) => one.path === filter.folder);
  /* 这一版没有数据的维度：不可点 */
  const missing = new Set<SfxUnavailableDimension>(props.unavailable ?? []);
  const missingTitle = t('audioWork.sfxLib.filter.dimensionMissing');

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-[var(--border)] px-3 pb-2">
      {/* 第一行：视角 + 排序 + 重置 */}
      <div className="flex items-center gap-1.5">
        <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto" role="group" aria-label={t('audioWork.sfxLib.filter.viewLabel')}>
          {QUICK_FILTERS.map((one) => (
            <Chip
              key={one}
              active={filter.quick === one}
              disabled={missing.has(one as SfxUnavailableDimension)}
              title={missing.has(one as SfxUnavailableDimension) ? missingTitle : undefined}
              label={t(`audioWork.sfxLib.filter.quick.${one}`)}
              onClick={() => patch({ quick: one })}
            />
          ))}
          {filter.quick === 'random' && props.onReroll ? (
            <button
              type="button"
              title={t('audioWork.sfxLib.filter.reroll')}
              aria-label={t('audioWork.sfxLib.filter.reroll')}
              onClick={props.onReroll}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
            >
              <RotateCcw size={12} />
            </button>
          ) : null}
        </div>

        <label className="ml-auto flex shrink-0 items-center gap-1 text-[12px] text-[var(--text-muted)]">
          <span>{t('audioWork.sfxLib.filter.sortLabel')}</span>
          <select
            value={sortKey}
            aria-label={t('audioWork.sfxLib.filter.sortLabel')}
            onChange={(e) => onSortChange(e.target.value as LibrarySort)}
            className="h-6 rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[12px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]"
          >
            {sortKeys.map((one) => (
              <option key={one} value={one}>{t(`audioWork.sfxLib.sort.${one}`)}</option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={() => setOpen((one) => !one)}
          aria-expanded={open}
          aria-label={t('audioWork.sfxLib.filter.more')}
          className="flex h-6 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
        >
          {t('audioWork.sfxLib.filter.more')}
          <ChevronDown size={12} className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
        </button>
      </div>

      {open ? (
        <div className="flex flex-col gap-1.5 rounded-[8px] bg-[var(--bg-field)] px-2 py-2">
          {/* 目录（含子目录） */}
          {props.folders?.length ? (
            <div className="flex items-center gap-2">
              <GroupLabel>{t('audioWork.sfxLib.filter.folder.label')}</GroupLabel>
              <select
                value={filter.folder ?? ''}
                aria-label={t('audioWork.sfxLib.filter.folder.label')}
                onChange={(e) => patch({ folder: e.target.value || null })}
                className="h-6 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-panel,#16181d)] px-1.5 text-[12px] text-[var(--text)] outline-none focus:ring-1 focus:ring-[var(--accent)]"
              >
                <option value="">{t('audioWork.sfxLib.filter.folder.any')}</option>
                {props.folders.map((one) => (
                  <option key={one.path} value={one.path}>{one.name || one.path}</option>
                ))}
              </select>
              <span className="shrink-0 text-[11px] text-[var(--text-faint)]">
                {t('audioWork.sfxLib.filter.folder.includeSub')}
                {folder ? `（${folder.name || folder.path}）` : ''}
              </span>
            </div>
          ) : null}

          {/* 时长 */}
          <div className="flex items-center gap-2">
            <GroupLabel>{t('audioWork.sfxLib.filter.duration.label')}</GroupLabel>
            <div className="flex min-w-0 flex-wrap items-center gap-0.5">
              <Chip
                active={filter.durationMin == null && filter.durationMax == null}
                label={t('audioWork.sfxLib.filter.duration.any')}
                onClick={() => patch({ durationMin: null, durationMax: null })}
              />
              {DURATION_PRESETS.map((one) => (
                <Chip
                  key={one.key}
                  active={filter.durationMin === one.min && filter.durationMax === one.max}
                  label={t(`audioWork.sfxLib.filter.duration.${one.key}`)}
                  onClick={() => patch({ durationMin: one.min, durationMax: one.max })}
                />
              ))}
            </div>
          </div>

          {/* 采样率 / 声道 */}
          <div className="flex items-center gap-2">
            <GroupLabel>{t('audioWork.sfxLib.filter.sampleRate.label')}</GroupLabel>
            <div className="flex min-w-0 flex-wrap items-center gap-0.5">
              <Chip
                active={filter.sampleRate == null}
                label={t('audioWork.sfxLib.filter.sampleRate.any')}
                onClick={() => patch({ sampleRate: null })}
              />
              {SAMPLE_RATES.map((one) => (
                <Chip
                  key={one.value}
                  active={filter.sampleRate === one.value}
                  label={t(`audioWork.sfxLib.filter.sampleRate.${one.key}`)}
                  onClick={() => patch({ sampleRate: filter.sampleRate === one.value ? null : one.value })}
                />
              ))}
            </div>
            <GroupLabel>{t('audioWork.sfxLib.filter.channels.label')}</GroupLabel>
            <div className="flex min-w-0 flex-wrap items-center gap-0.5">
              <Chip
                active={filter.channels == null}
                label={t('audioWork.sfxLib.filter.channels.any')}
                onClick={() => patch({ channels: null })}
              />
              {CHANNELS.map((one) => (
                <Chip
                  key={one.value}
                  active={filter.channels === one.value}
                  label={t(`audioWork.sfxLib.filter.channels.${one.key}`)}
                  onClick={() => patch({ channels: filter.channels === one.value ? null : one.value })}
                />
              ))}
            </div>
          </div>

          {/* 响度 / 峰值位置：没有分析结果的素材一律不通过（模型层的口径） */}
          <div className="flex flex-wrap items-center gap-3">
            <GroupLabel>{t('audioWork.sfxLib.filter.loudness.label')}</GroupLabel>
            <NumberField
              label={t('audioWork.sfxLib.filter.loudness.min')}
              value={filter.rmsMin ?? null}
              min={0}
              max={1}
              step={0.05}
              onChange={(next) => patch({ rmsMin: next })}
            />
            <NumberField
              label={t('audioWork.sfxLib.filter.loudness.max')}
              value={filter.rmsMax ?? null}
              min={0}
              max={1}
              step={0.05}
              onChange={(next) => patch({ rmsMax: next })}
            />
            <span className="text-[11px] text-[var(--text-faint)]">{t('audioWork.sfxLib.filter.loudness.hint')}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <GroupLabel>{t('audioWork.sfxLib.filter.peak.label')}</GroupLabel>
            <NumberField
              label={t('audioWork.sfxLib.filter.peak.min')}
              value={filter.peakOffsetMin ?? null}
              min={0}
              step={0.5}
              onChange={(next) => patch({ peakOffsetMin: next })}
            />
            <NumberField
              label={t('audioWork.sfxLib.filter.peak.max')}
              value={filter.peakOffsetMax ?? null}
              min={0}
              step={0.5}
              onChange={(next) => patch({ peakOffsetMax: next })}
            />
            <span className="text-[11px] text-[var(--text-faint)]">{t('audioWork.sfxLib.filter.peak.hint')}</span>
          </div>

          {/* 评分 */}
          <div className="flex items-center gap-2">
            <GroupLabel>{t('audioWork.sfxLib.filter.rating.label')}</GroupLabel>
            <div className="flex min-w-0 flex-wrap items-center gap-0.5">
              <Chip
                active={!filter.ratings.length}
                disabled={missing.has('rating')}
                title={missing.has('rating') ? missingTitle : undefined}
                label={t('audioWork.sfxLib.filter.rating.any')}
                onClick={() => patch({ ratings: [] })}
              />
              {RATINGS.map((one) => (
                <Chip
                  key={one}
                  active={filter.ratings.includes(one)}
                  disabled={missing.has('rating')}
                  title={missing.has('rating') ? missingTitle : one === 0 ? t('audioWork.sfxLib.filter.rating.unrated') : `${one}`}
                  label={one === 0 ? t('audioWork.sfxLib.filter.rating.unrated') : '★'.repeat(one)}
                  onClick={() => patch({ ratings: toggleIn(filter.ratings, one) })}
                />
              ))}
            </div>
          </div>

          {/* 颜色（色块内部是 OR） */}
          <div className="flex items-center gap-2">
            <GroupLabel>{t('audioWork.sfxLib.filter.color.label')}</GroupLabel>
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {COLOR_BUCKETS.map((one) => {
                const active = filter.colors.includes(one);
                const gone = missing.has('color');
                return (
                  <button
                    key={one}
                    type="button"
                    aria-pressed={active}
                    aria-disabled={gone || undefined}
                    disabled={gone}
                    title={gone ? missingTitle : t(`audioWork.sfxLib.filter.color.${one}`)}
                    onClick={() => patch({ colors: toggleIn(filter.colors, one) })}
                    style={{ background: COLOR_SWATCH[one] }}
                    className={`h-4 w-4 shrink-0 rounded-full border transition-transform ${
                      active ? 'scale-110 border-[var(--accent)]' : 'border-transparent'
                    } ${gone ? 'cursor-not-allowed opacity-40' : ''}`}
                  />
                );
              })}
            </div>
          </div>

          {/* 标签（多选；AND / OR 由 matchAllTags 决定） */}
          {props.tags?.length ? (
            <div className="flex items-start gap-2">
              <GroupLabel>{t('audioWork.sfxLib.filter.tag.label')}</GroupLabel>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center gap-1">
                  <Chip
                    active={filter.matchAllTags}
                    label={t('audioWork.sfxLib.filter.tag.matchAll')}
                    onClick={() => patch({ matchAllTags: true })}
                  />
                  <Chip
                    active={!filter.matchAllTags}
                    label={t('audioWork.sfxLib.filter.tag.matchAny')}
                    onClick={() => patch({ matchAllTags: false })}
                  />
                  {filter.tags.length ? (
                    <Chip
                      active={false}
                      label={t('audioWork.sfxLib.filter.tag.clear')}
                      onClick={() => patch({ tags: [] })}
                    />
                  ) : null}
                </div>
                <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                  {props.tags.map((one) => {
                    const active = filter.tags.includes(one.tag);
                    return (
                      <button
                        key={one.tag}
                        type="button"
                        aria-pressed={active}
                        onClick={() => patch({ tags: toggleIn(filter.tags, one.tag) })}
                        className={`h-6 shrink-0 rounded-[6px] px-2 text-[12px] ${
                          active
                            ? 'bg-[var(--bg-pressed)] text-[var(--text)]'
                            : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]'
                        }`}
                      >
                        {one.tag}
                        {typeof one.count === 'number' ? <span className="ml-1 text-[10px] text-[var(--text-faint)]">{one.count}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {props.onReset ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={props.onReset}
                className="h-6 rounded-[6px] px-2 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
              >
                {t('audioWork.sfxLib.filter.reset')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 「只作用于当前页」要写在筛选栏旁边：用户在这里改条件，就在这里说明它的范围 */}
      {props.pageOnly ? (
        <p className="text-[11px] text-[var(--text-faint)]">{t('audioWork.sfxLib.filter.pageOnly')}</p>
      ) : null}
    </div>
  );
}

export default SfxFilterBar;
