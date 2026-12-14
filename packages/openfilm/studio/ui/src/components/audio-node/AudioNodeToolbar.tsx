/**
 * The floating toolbar over a picked audio clip: 内容解析 ｜ 截取 ｜ 变速 ｜ 音频分轨 ｜ AI 分镜 · 加入素材库 · 导出
 * (SPEC §2–§5).
 *
 * The bar itself is not raised any more: the clip disc (⇧-click) carries the seven actions as sectors, and what is
 * left living here are the layers a sector raises — a popover and a drawer — which must draw whether or not the bar
 * is out (`visible` stays false in the app). The bar's own drawing and its keyboard walk are kept: the store can
 * still show it, and the fixture test does.
 *
 * It is drawn outside the timeline — through a portal onto the document — because the timeline's own box clips
 * what overflows it and its stacking context would keep the toolbar under the panes around it. It sits above the
 * clip disc (10055) and under the context menu (10060), so a right-click menu still opens over it.
 *
 * A popover hangs off it at 10057 and a drawer at 10058: both above the toolbar, both under the context menu,
 * which keeps Escape's one-layer-at-a-time order (popover → drawer → toolbar) the same on screen as in the store.
 *
 * Keyboard: one tab stop into the bar, then Left/Right (and Home/End) walk the seven buttons. A button that
 * cannot be used stays reachable — it is `aria-disabled`, not `disabled` — so the reason is announced and its
 * tooltip shows, which a disabled element would swallow.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import {
  Download, Gauge, Layers, MoreHorizontal, ScanText, Scissors, Sparkles, FolderPlus,
} from 'lucide-react';
import { useAudioNodeToolbar, TOOLBAR_PRIMARY, TOOLBAR_SECONDARY, type ToolbarAction } from '../../lib/audio-node/audio-toolbar-store.ts';
import { toolbarAvailability, type ToolbarContext } from '../../lib/audio-node/audio-node-actions.ts';
import { boxOf, popoverPlacement, toolbarFolds, toolbarPlacement, TOOLBAR_SAFE } from '../../lib/audio-node/audio-node-anchor.ts';
import { useAudioNodeAnchor, type AnchorLookup } from './useAudioNodeAnchor.ts';
import { useT } from '@/i18n';

export const TOOLBAR_Z = 10056;
export const POPOVER_Z = 10057;
export const DRAWER_Z = 10058;

/** The icon of each of the seven (SPEC §3 分组顺序); the words come from the language table. */
const ACTIONS: Record<ToolbarAction, { icon: React.ComponentType<{ size?: number; className?: string }> }> = {
  analyze: { icon: ScanText },
  trim: { icon: Scissors },
  speed: { icon: Gauge },
  stem: { icon: Layers },
  storyboard: { icon: Sparkles },
  library: { icon: FolderPlus },
  export: { icon: Download },
};

const BAR = 'fixed flex h-10 items-center gap-[2px] rounded-[8px] px-[6px] '
  + 'border border-[var(--border)] bg-[var(--bg-raised)]/95 backdrop-blur-[20px] '
  + 'shadow-[0_8px_24px_rgba(0,0,0,0.45)] outline-none';

const BUTTON = 'flex h-7 items-center gap-[6px] rounded-[6px] px-[8px] text-[12px] font-normal text-[var(--text)] '
  + 'transition-colors hover:bg-[var(--bg-hover)] active:bg-[var(--bg-pressed)] '
  + 'aria-disabled:cursor-not-allowed aria-disabled:opacity-35 aria-disabled:hover:bg-transparent '
  + 'aria-expanded:bg-[var(--accent)]/18 aria-expanded:text-[var(--accent)]';

const DIVIDER = 'mx-[4px] h-4 w-px bg-[var(--border-strong)]';

/**
 * Where the fold's idea of the bar's full width starts, before the bar has ever been measured out in full. The
 * exact number is what the bar measured the last time all seven were out (`fullWidth` below); this is what is used
 * until then, and it is deliberately a little under the real width so the first fold errs towards showing more.
 */
export const TOOLBAR_FULL_WIDTH = 470;

/** SPEC §3: 出现 scale(0.96)→1 + 淡入 140ms，位移 4px；节点滚出可视区时淡出 120ms（§2.3）。 */
const ENTER_MS = 140;
const ENTER_EASE = 'cubic-bezier(0.2,0.8,0.2,1)';

export interface AudioNodeToolbarProps {
  /** How to find the clip in the document and what it scrolls inside. */
  lookup: AnchorLookup | null;
  /** Changes whenever the timeline's view changes, so the toolbar follows. */
  anchorKey: string;
  /** What can be done right now (how many clips, locked, missing…). */
  context: ToolbarContext;
  /** The actions whose work is not built: refused with a reason rather than left enabled and doing nothing. */
  notWired?: readonly ToolbarAction[];
  /** What each button does. */
  onAction(action: ToolbarAction): void;
  /** The popover drawn off the toolbar, when one is open. */
  popover?: React.ReactNode;
  /** The drawer drawn beside the timeline, when one is open. */
  drawer?: React.ReactNode;
}

export function AudioNodeToolbar({ lookup, anchorKey, context, notWired, onAction, popover, drawer }: AudioNodeToolbarProps) {
  const t = useT();
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const toolbar = useAudioNodeToolbar;
  const visible = toolbar((s) => s.visible);
  const anchored = toolbar((s) => s.selectedIds.length > 0);
  const anchorRect = toolbar((s) => s.anchorRect);
  const activePopover = toolbar((s) => s.activePopover);
  const activeDrawer = toolbar((s) => s.activeDrawer);
  const busy = toolbar((s) => s.busy);
  const escape = toolbar((s) => s.escape);
  const { inView, fadeMs } = useAudioNodeAnchor(lookup, barRef, anchorKey);

  const available = React.useMemo(() => toolbarAvailability(context, notWired), [context, notWired]);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [entered, setEntered] = React.useState(false);
  /** the one button a Tab lands on; the arrows move it (the toolbar pattern's roving tab stop) */
  const [current, setCurrent] = React.useState<string>(TOOLBAR_PRIMARY[0]);

  /* Escape, in the capture phase, before the timeline's own handler can clear the selection. The gate is the
     picked clip, not the bar: the bar is never out any more, but the popover and the drawer a disc sector raised
     still are, and they close the same way. */
  React.useEffect(() => {
    if (!anchored) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (moreOpen) { e.stopImmediatePropagation(); setMoreOpen(false); return; }
      const closed = escape();
      if (!closed) return;
      /* the timeline must not also clear the selection under us while we are closing a layer */
      if (closed !== 'toolbar') e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [anchored, escape, moreOpen]);

  /* the appear motion runs once per showing */
  React.useEffect(() => {
    if (!visible) { setEntered(false); return; }
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, [visible]);

  const [size, setSize] = React.useState({ width: 0, height: 40 });
  /**
   * How wide the bar is with all seven buttons out, remembered from the last time it was out in full. The fold has
   * to be decided from this and the bar cannot be asked for it while it is folded — folding is what makes it
   * narrower. The stated number is only where it starts: the words are a different width in every language, and a
   * fold decided from a number that is too small leaves the bar wider than the room it was given.
   *
   * It is **state, not a ref**: the fold is read from it while drawing, so a number written into a ref would not
   * make the bar draw again — the bar would stay out in full in a window it does not fit, until something else
   * happened to re-render it. (A ref was the bug: the width was remembered and never used.)
   */
  const [fullWidth, setFullWidth] = React.useState(TOOLBAR_FULL_WIDTH);

  const placed = React.useMemo(() => {
    if (!anchorRect) return null;
    /* the bar is not out any more, so nothing measures it and its width stays 0 — a placement drawn from 0 sits the
       popover beside the clip instead of over it, so the stated full width stands in for the measurement */
    const box = visible ? size : { width: TOOLBAR_FULL_WIDTH, height: size.height };
    return toolbarPlacement(
      boxOf(anchorRect), { width: window.innerWidth, height: window.innerHeight }, box,
    );
  }, [anchorRect, size, visible]);

  /**
   * The bar is drawn only once it has an anchor to sit on, so the first time it shows this effect would run before
   * the bar exists, find nothing to observe and never measure it — and a bar measured as 0 wide is placed from the
   * clip's centre instead of centred on it, because the width it is centred by is 0. So it runs again when the bar
   * starts being drawn.
   */
  const drawn = Boolean(placed);
  React.useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setSize({ width: el.offsetWidth, height: el.offsetHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, drawn]);

  /* the room the toolbar has decides whether its last three fold away; the window's size is watched for it,
     because the bar's own width does not change when the window does */
  const [room, setRoom] = React.useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth - TOOLBAR_SAFE * 2));
  React.useEffect(() => {
    const onResize = () => setRoom(window.innerWidth - TOOLBAR_SAFE * 2);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const folded = toolbarFolds(room, fullWidth);
  /* while the bar is out in full, what it measures is what the next fold has to be decided from */
  React.useEffect(() => {
    if (!folded && size.width > 0) setFullWidth(size.width);
  }, [folded, size.width]);

  /* the popover's own size, measured before it is painted and again whenever its content changes height */
  const [popoverSize, setPopoverSize] = React.useState({ width: 0, height: 0 });
  React.useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) { setPopoverSize({ width: 0, height: 0 }); return; }
    const measure = () => setPopoverSize({ width: el.offsetWidth, height: el.offsetHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
    /* `placed` is in the deps because the popover is drawn only once there is a place for it: before that the
       element is not in the document, there is nothing to measure, and a popover-only effect on `popover` alone
       would never run again — the prop does not change when the anchor arrives */
  }, [popover, placed]);

  const popoverPlaced = React.useMemo(() => {
    if (!placed || !popover || !popoverSize.width) return null;
    const box = visible ? size : { width: TOOLBAR_FULL_WIDTH, height: size.height };
    return popoverPlacement(
      { left: placed.left, top: placed.top, width: box.width, height: box.height },
      placed.placement,
      popoverSize,
      { width: window.innerWidth, height: window.innerHeight },
    );
  }, [placed, popover, popoverSize, size, visible]);

  /* opening a popover moves the keyboard into it, so the next key press lands where the person is looking */
  React.useEffect(() => {
    const host = popoverRef.current;
    if (!host || !activePopover) return;
    if (!barRef.current?.contains(document.activeElement)) return;
    const first = host.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), button:not([disabled]), textarea:not([disabled])');
    first?.focus();
  }, [activePopover, popoverPlaced]);

  const onBarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
    const host = barRef.current;
    if (!host) return;
    const items = Array.from(host.querySelectorAll<HTMLElement>('[data-toolbar-item]'));
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
      : e.key === 'ArrowRight' ? (at < 0 ? 0 : (at + 1) % items.length)
      : (at <= 0 ? items.length - 1 : at - 1);
    e.preventDefault();
    items[next].focus();
  };

  /* what is drawn waits for a place to sit; the bar body itself only while `visible` — which the timeline never
     sets any more (the disc's sectors carry the actions) — while the popover and the drawer are drawn whenever
     they are open, bar or no bar */
  if (!placed || typeof document === 'undefined') return null;

  const one = (action: ToolbarAction) => {
    const { icon: Icon } = ACTIONS[action];
    const state = available[action];
    /* what is running is kept by clip; the button asks whether any picked clip is busy with this one thing */
    const running = Object.values(busy).filter((b) => b.type === action);
    const furthest = running.reduce((most, b) => Math.max(most, b.progress), 0);
    const open = (action === 'speed' || action === 'stem' || action === 'export') && activePopover === action
      || (action === 'analyze' || action === 'storyboard') && activeDrawer === action;
    const words = t(`audioNode.action.${action}`);
    /* the reason is a code; the words come from the language shown */
    const why = state.reason ? t(`audioNode.reason.${state.reason}`) : null;
    return (
      <button
        key={action}
        type="button"
        className={BUTTON}
        data-toolbar-item={action}
        tabIndex={current === action ? 0 : -1}
        /* kept focusable so the reason is announced and the tooltip shows */
        aria-disabled={!state.enabled || undefined}
        aria-expanded={open || undefined}
        aria-label={why ? `${words} — ${why}` : words}
        title={why ?? words}
        onFocus={() => setCurrent(action)}
        onClick={() => { if (state.enabled) onAction(action); }}
      >
        <Icon size={14} />
        <span>{words}</span>
        {running.length ? (
          <span
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(furthest * 100)}
            aria-label={`${words} ${Math.round(furthest * 100)}%`}
            className="h-3 w-3 animate-spin rounded-full border-2 border-[var(--border-strong)] border-t-[var(--accent)]"
          />
        ) : null}
      </button>
    );
  };

  const moreWords = t('audioNode.more');

  const bar = visible ? (
      <div
        ref={barRef}
        role="toolbar"
        aria-orientation="horizontal"
        aria-label={t('audioNode.toolbar')}
        data-audio-node-toolbar=""
        style={{
          left: placed.left,
          top: placed.top,
          zIndex: TOOLBAR_Z,
          opacity: inView && entered ? 1 : 0,
          transform: entered ? 'none' : 'scale(0.96) translateY(4px)',
          transition: `opacity ${inView ? ENTER_MS : fadeMs}ms ease, transform ${ENTER_MS}ms ${ENTER_EASE}`,
          pointerEvents: inView ? 'auto' : 'none',
        }}
        className={BAR}
        onKeyDown={onBarKeyDown}
        /* a press on the toolbar is not a press on the timeline under it */
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
      >
        {TOOLBAR_PRIMARY.map(one)}
        <span className={DIVIDER} aria-hidden="true" />
        {folded ? (
          <>
            <button
              type="button"
              className={`${BUTTON} w-7 justify-center px-0`}
              data-toolbar-item="more"
              tabIndex={current === 'more' ? 0 : -1}
              aria-expanded={moreOpen || undefined}
              aria-label={moreWords}
              title={moreWords}
              onFocus={() => setCurrent('more')}
              onClick={() => setMoreOpen((open2) => !open2)}
            >
              <MoreHorizontal size={14} />
            </button>
            {moreOpen ? (
              <div
                role="menu"
                style={{ zIndex: POPOVER_Z }}
                className="absolute right-0 top-11 flex flex-col gap-[2px] rounded-[8px] border border-[var(--border)] bg-[var(--bg-raised)] p-1 shadow-[var(--shadow-lg)]"
              >
                {TOOLBAR_SECONDARY.map(one)}
              </div>
            ) : null}
          </>
        ) : (
          TOOLBAR_SECONDARY.map(one)
        )}
      </div>
  ) : null;

  return createPortal(
    <>
      {bar}
      {popover ? (
        <div
          ref={popoverRef}
          data-audio-node-popover=""
          style={popoverPlaced
            ? { left: popoverPlaced.left, top: popoverPlaced.top, zIndex: POPOVER_Z }
            : undefined}
          className={popoverPlaced ? 'fixed' : 'fixed -left-[9999px] top-0 invisible'}
        >
          {popover}
        </div>
      ) : null}
      {drawer ? (
        <div
          data-audio-node-drawer=""
          style={{ zIndex: DRAWER_Z }}
          className="fixed bottom-0 right-0 top-0 flex shadow-[var(--shadow-lg)]"
        >
          {drawer}
        </div>
      ) : null}
    </>,
    document.body,
  );
}
