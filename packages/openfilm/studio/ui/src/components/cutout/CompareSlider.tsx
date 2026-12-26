/**
 * 前后对比滑块（Before/After Slider）：原图与抠图结果叠在同一位置，拖中间的分割线左右对比。
 * 左边是原图，右边是抠图结果（垫棋盘格，透明处看得见）；点哪儿跳哪儿，手柄也能用方向键微调。
 * 两张图必须同尺寸（抠图输出就是整幅同尺寸 PNG），否则叠不齐。
 */
import * as React from 'react';

/** 棋盘格：抠出来的透明处看得见 */
export const CHECKER: React.CSSProperties = {
  backgroundImage: 'linear-gradient(45deg, rgba(128,128,128,.22) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.22) 75%), linear-gradient(45deg, rgba(128,128,128,.22) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.22) 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 8px 8px',
};

const clamp = (n: number) => Math.min(100, Math.max(0, n));

export function CompareSlider({ before, after, beforeLabel, afterLabel, handleLabel }: {
  /** 原图地址（显示在分割线左侧） */
  before: string;
  /** 结果图地址（显示在右侧，透明处露出棋盘格） */
  after: string;
  beforeLabel: string;
  afterLabel: string;
  /** 手柄的无障碍名称 */
  handleLabel: string;
}) {
  const [pos, setPos] = React.useState(50);
  const box = React.useRef<HTMLDivElement | null>(null);
  /** 按着才拖：指针捕获后个别设备 e.buttons 给 0，自己记 */
  const dragging = React.useRef(false);

  /* 换了原图就回到中间，重新对比 */
  React.useEffect(() => { setPos(50); }, [before]);

  const posAt = (e: React.PointerEvent) => {
    const el = box.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return clamp(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') { e.preventDefault(); setPos((p) => clamp(p - step)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setPos((p) => clamp(p + step)); }
    else if (e.key === 'Home') { e.preventDefault(); setPos(0); }
    else if (e.key === 'End') { e.preventDefault(); setPos(100); }
  };

  return (
    <div
      ref={box}
      className="relative touch-none select-none overflow-hidden rounded-[6px] border border-[var(--border)]"
      style={{ ...CHECKER, cursor: 'ew-resize' }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        const p = posAt(e);
        if (p !== null) setPos(p);
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return;
        const p = posAt(e);
        if (p !== null) setPos(p);
      }}
      onPointerUp={() => { dragging.current = false; }}
      onPointerCancel={() => { dragging.current = false; }}
      onDoubleClick={() => setPos(50)}
    >
      {/* 底层：抠图结果，撑起容器高度；透明处露出棋盘格 */}
      <img src={after} alt={afterLabel} draggable={false} className="block h-auto w-full select-none" />
      {/* 顶层：原图，按分割线位置从右侧裁掉 */}
      <img
        src={before} alt={beforeLabel} draggable={false} aria-hidden={pos <= 0}
        className="pointer-events-none absolute inset-0 h-full w-full select-none"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
      />
      {/* 分割线与手柄 */}
      <div className="pointer-events-none absolute inset-y-0" style={{ left: `${pos}%` }}>
        <div className="absolute inset-y-0 -ml-px w-0.5 bg-white/90 shadow-[0_0_4px_rgba(0,0,0,.5)]" />
        <button
          type="button" role="slider"
          aria-label={handleLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pos)}
          aria-orientation="horizontal"
          onKeyDown={onKey}
          className="pointer-events-auto absolute top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-black/20 bg-white text-[10px] text-neutral-700 shadow-md outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
          style={{ cursor: 'ew-resize' }}
        >
          ◂▸
        </button>
      </div>
      {/* 两侧的角标：哪边是原图、哪边是结果 */}
      {pos > 10 ? (
        <span className="pointer-events-none absolute left-2 top-2 rounded-[6px] bg-black/55 px-1.5 py-0.5 text-[11px] leading-none text-white">{beforeLabel}</span>
      ) : null}
      {pos < 90 ? (
        <span className="pointer-events-none absolute right-2 top-2 rounded-[6px] bg-black/55 px-1.5 py-0.5 text-[11px] leading-none text-white">{afterLabel}</span>
      ) : null}
    </div>
  );
}