/**
 * 框选匹配候选浮层（P-003）：由 ProjectView 挂在 studio 根 overlay，候选行复用 SfxRow 的候选模式。
 *
 * 位置由选区像素框推算（A-P3-10 硬约束）：上下取空间大的一侧弹出，卡片高度钳到该侧剩余空间，
 * 因此任何情况都不压盖选区矩形；水平方向按 anchor 居中并吸附到可视区边缘。
 * 试听不关浮层；点浮层外 / Esc 关闭。加载/空/错误/降级四态见 DESIGN §6.7。
 * R6：顶部受控检索框（防抖在 ProjectView），↑↓ 移动高亮、Enter 插入当前行；插入后浮层不关，query 保留。
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/i18n';
import { StatusNote } from './StatusNote';
import { SfxRow } from './sfx/SfxRow';
import type { SfxAsset } from './sfx/lib/api';
import type { SfxCandidate, SfxRange } from './sfx/lib/match';

const PAD = 12;
const GAP = 8;
const WIDTH = 340;

/** 选区的视口像素矩形：U-203 用 pxPerMs 与轨道区 rect 算出；缺省时以 anchor 点退化处理。 */
type SelBox = { left: number; top: number; right: number; bottom: number };

export function SfxMatchPopover({
  range, candidates, loading, error, degraded = false, anchor, selRect, hearing, query, onQueryChange, onRetry, onPlay, onInsert, onClose,
}: {
  range: SfxRange;
  candidates: SfxCandidate[];
  loading: boolean;
  error: string | null;
  /** 语义降级：顶部降级条必显（§4.7.4） */
  degraded?: boolean;
  anchor: { clientX: number; clientY: number };
  selRect?: SelBox | null;
  /** 试听态由 U-203 持有：正在试听/试听失败的候选 id */
  hearing?: { id: string; failed?: boolean } | null;
  /** 检索词（受控）：空串按时长推荐；200 ms 防抖与请求由 ProjectView 负责 */
  query: string;
  onQueryChange: (query: string) => void;
  onRetry?: () => void;
  onPlay: (asset: SfxAsset) => void;
  onInsert: (asset: SfxAsset) => void;
  onClose: () => void;
}) {
  const t = useT();
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = React.useState<React.CSSProperties | null>(null);
  /* 键盘高亮：候选一变就回到第一行 */
  const [active, setActive] = React.useState(0);
  React.useEffect(() => { setActive(0); }, [candidates]);
  /* 高亮行跟着键盘走：滚到可见处，不整页跳 */
  React.useEffect(() => {
    const row = ref.current?.querySelectorAll('[data-sfx-row]')[active];
    row?.scrollIntoView({ block: 'nearest' });
  }, [active, candidates]);

  /* 卡片高度不需要测量：maxHeight 钳到所选一侧的剩余空间，above 时用 translateY(-100%) 把底边贴在选区上沿之上 */
  React.useLayoutEffect(() => {
    const sel = selRect ?? { left: anchor.clientX, right: anchor.clientX, top: anchor.clientY, bottom: anchor.clientY };
    const roomAbove = sel.top - GAP - PAD;
    const roomBelow = window.innerHeight - PAD - sel.bottom - GAP;
    const above = roomAbove >= roomBelow;
    const left = Math.min(Math.max(anchor.clientX - WIDTH / 2, PAD), window.innerWidth - PAD - WIDTH);
    setPos({
      position: 'fixed',
      left,
      top: above ? sel.top - GAP : sel.bottom + GAP,
      transform: above ? 'translateY(-100%)' : undefined,
      maxHeight: Math.max(80, above ? roomAbove : roomBelow),
      zIndex: 10060,
    });
  }, [anchor.clientX, anchor.clientY, selRect]);

  /* 点外 / Esc 关闭：监听 window 捕获段（React 在根容器委托，冒泡段会被 stopPropagation 截住） */
  React.useEffect(() => {
    const close = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  /* ↑↓ 移动高亮、Enter 插入高亮行；Esc 交给上面的 window 捕获监听 */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (candidates.length) setActive((i) => (i + 1) % candidates.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (candidates.length) setActive((i) => (i - 1 + candidates.length) % candidates.length);
    } else if (e.key === 'Enter') {
      const picked = candidates[active];
      if (!picked) return;
      e.preventDefault();
      onInsert(picked.asset);
    }
  };

  const body = (
    <div
      ref={ref}
      data-sfx-match-popover=""
      style={pos ?? undefined}
      onKeyDown={onKeyDown}
      className="flex w-[340px] flex-col overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--bg-raised)] shadow-[var(--shadow-lg)]"
    >
      {degraded ? <StatusNote tone="warn" text={t('audioWork.sfxLib.semanticFallback')} /> : null}
      <div className="shrink-0 px-2 pt-2">
        <input
          autoFocus
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={t('audioWork.sfxLib.searchPlaceholder')}
          aria-label={t('audioWork.sfxLib.searchPlaceholder')}
          className="w-full rounded-[6px] bg-[var(--bg-field)] px-2 py-1 text-[12px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--accent)]"
        />
      </div>
      <p className="shrink-0 px-3 pb-1 pt-2 text-[12px] font-medium text-[var(--text)]">
        {range.dMs > 0
          ? t('audioWork.sfxMatch.title').replace('{d}', (range.dMs / 1000).toFixed(1))
          : t('audioWork.sfxMatch.searchTitle')}
      </p>
      {error ? (
        <>
          <StatusNote tone="error" text={error} />
          {onRetry ? (
            <button type="button" onClick={onRetry}
              className="mx-3 mb-2 w-fit rounded-[6px] bg-[var(--bg-hover)] px-2 py-1 text-[12px] text-[var(--text)] hover:bg-[var(--bg-pressed)]">
              {t('audioWork.sfxMatch.retry')}
            </button>
          ) : null}
        </>
      ) : loading ? (
        <StatusNote tone="info" text={t('audioWork.sfxMatch.matching')} />
      ) : !candidates.length ? (
        <StatusNote tone="info" text={query.trim() ? t('audioWork.sfxMatch.emptyQuery') : t('audioWork.sfxMatch.empty')} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
          {candidates.map((c, i) => (
            <SfxRow
              key={c.asset.id}
              asset={c.asset}
              picked={i === active}
              playing={hearing?.id === c.asset.id && !hearing.failed}
              failed={hearing?.id === c.asset.id && !!hearing.failed}
              onPlay={() => onPlay(c.asset)}
              candidate={range.dMs > 0 ? { durationDiff: c.durationDiff, semanticScore: c.semanticScore, matchSource: c.matchSource } : undefined}
              onInsert={() => onInsert(c.asset)}
            />
          ))}
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined' && pos ? createPortal(body, document.body) : null;
}
