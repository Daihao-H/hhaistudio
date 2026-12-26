/**
 * 左栏的标签轨：这一库用过的标签，像 Eagle 那样「点标签即筛」。
 *
 * 搬移自 `SfxLibraryPanel`（纯搬移，行为不变）：这一块原来画在面板左栏的底部，
 * 和目录树挤在一个长文件里；现在自己成一个组件，面板只管「有哪些标签、现在选了哪些」。
 *
 * 这里管的事只有两件：
 *  - 标签清单（搜索词过滤后最多画 300 条，其余靠搜索收窄）；
 *  - 当前生效的标签筛选（多个是交集 / AND —— 与筛选栏同一套口径）。
 *
 * 筛选条件本身**不由这里持有**：面板拿着它去问服务端要列表，所以这里只负责画与改，
 * 改完通过 `onToggle` 交回去（面板那边是函数式更新，连点两次也不会丢）。
 */
import React from 'react';
import { ChevronDown, ChevronRight, Tag } from 'lucide-react';
import { useT } from '@/i18n';
import type { SfxTag } from './lib/api';

/** 侧栏标签列表最多画多少条（其余靠搜索收窄），避免几千个标签把面板拖慢 */
const TAG_RENDER_MAX = 300;

export interface SfxTagRailProps {
  /** 标签清单（服务端给的，带各自的条数） */
  tags: readonly SfxTag[];
  /** 当前生效的标签筛选（多个是 AND） */
  selected: readonly string[];
  /** 点一下：加上这个标签 / 去掉它 */
  onToggle: (tag: string) => void;
}

export function SfxTagRail({ tags, selected, onToggle }: SfxTagRailProps) {
  const t = useT();
  /* 清单区收起 / 展开（只是摆法，不影响筛选） */
  const [tagsOpen, setTagsOpen] = React.useState(true);
  /* 清单里的搜索词 */
  const [tagQuery, setTagQuery] = React.useState('');

  /* 搜索词过滤后最多画 300 条，其余用搜索收窄 */
  const tagNeedle = tagQuery.trim().toLowerCase();
  const tagMatches = tagNeedle ? tags.filter((one) => one.tag.toLowerCase().includes(tagNeedle)) : tags;
  const visibleTags = tagMatches.slice(0, TAG_RENDER_MAX);

  return (
    <div className="mt-2 border-t border-[var(--border)] pt-1">
      <button type="button" onClick={() => setTagsOpen((on) => !on)} aria-expanded={tagsOpen}
        aria-label={t('audioWork.sfxLib.tagsAriaLabel')}
        className="flex w-full items-center gap-1 rounded-[6px] px-1 py-1 text-[11px] font-medium text-[var(--text-faint)] hover:text-[var(--text)]">
        {tagsOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        <Tag size={11} />
        <span className="truncate">{t('audioWork.sfxLib.tagSection')}</span>
        {selected.length ? (
          <span className="ml-auto rounded-[6px] bg-[var(--bg-pressed)] px-1 text-[10px] tabular-nums text-[var(--text-muted)]">{selected.length}</span>
        ) : null}
      </button>
      {tagsOpen ? (
        <div className="px-1 pb-1">
          <input value={tagQuery} onChange={(e) => setTagQuery(e.target.value)}
            placeholder={t('audioWork.sfxLib.tagSearchPlaceholder')} aria-label={t('audioWork.sfxLib.tagSearchPlaceholder')}
            className="h-6 w-full rounded-[6px] bg-[var(--bg-field)] px-1.5 text-[11px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]" />
          <div className="mt-1 max-h-56 overflow-y-auto">
            {visibleTags.map((one) => {
              const on = selected.includes(one.tag);
              return (
                <button key={one.tag} type="button" onClick={() => onToggle(one.tag)} aria-pressed={on}
                  title={one.tag}
                  className={`flex w-full items-center gap-1 rounded-[6px] px-1 py-1 text-left text-[12px] ${on ? 'bg-[var(--bg-pressed)] font-medium text-[var(--accent)]' : 'text-[var(--text)] hover:bg-[var(--bg-hover)]'}`}>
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
  );
}

export default SfxTagRail;
