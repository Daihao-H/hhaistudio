/**
 * The floating toolbar over a picked audio clip: 内容解析 ｜ 截取 ｜ 变速 ｜ 音频分轨 ｜ AI 分镜 · 加入素材库 · 导出
 * (SPEC §2–§5).
 *
 * It is drawn outside the timeline — through a portal onto the document — because the timeline's own box clips
 * what overflows it and its stacking context would keep the toolbar under the panes around it. It sits above the
 * clip disc (10055) and under the context menu (10060), so a right-click menu still opens over it.
 *
 * A popover hangs below it at 10057 and a drawer at 10058: both above the toolbar, both under the context menu,
 * which keeps Escape's one-layer-at-a-time order (popover → drawer → toolbar) the same on screen as in the store.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import {
  Download, Gauge, Layers, MoreHorizontal, ScanText, Scissors, Sparkles, FolderPlus,
} from 'lucide-react';
import { useAudioNodeToolbar, TOOLBAR_PRIMARY, TOOLBAR_SECONDARY, type ToolbarAction } from '../../lib/audio-node/audio-toolbar-store.ts';
import { toolbarAvailability, type ToolbarContext } from '../../lib/audio-node/audio-node-actions.ts';
import { boxOf, toolbarFolds, toolbarPlacement, TOOLBAR_SAFE } from '../../lib/audio-node/audio-node-anchor.ts';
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
  + 'disabled:cursor-not-allowed disabled:opacity-35 aria-expanded:bg-[var(--accent)]/18 aria-expanded:text-[var(--accent)]';

const DIVIDER = 'mx-[4px] h-4 w-px bg-[var(--border-strong)]';

export interface AudioNodeToolbarProps {
  /** How to find the clip in the document and what it scrolls inside. */
  lookup: AnchorLookup | null;
  /** Changes whenever the timeline's view changes, so the toolbar follows. */
  anchorKey: string;
  /** What can be done right now (how many clips, locked, missing…). */
  context: ToolbarContext;
  /** What each button does. */
  onAction(action: ToolbarAction): void;
  /** The popover drawn under the toolbar, when one is open. */
  popover?: React.ReactNode;
  /** The drawer drawn beside the timeline, when one is open. */
  drawer?: React.ReactNode;
}

export function AudioNodeToolbar({ lookup, anchorKey, context, onAction, popover, drawer }: AudioNodeToolbarProps) {
  const t = useT();
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const toolbar = useAudioNodeToolbar;
  const visible = toolbar((s) => s.visible);
  const anchorRect = toolbar((s) => s.anchorRect);
  const activePopover = toolbar((s) => s.activePopover);
  const activeDrawer = toolbar((s) => s.activeDrawer);
  const busy = toolbar((s) => s.busy);
  const escape = toolbar((s) => s.escape);
  const { inView, fadeMs } = useAudioNodeAnchor(lookup, barRef, anchorKey);

  const available = React.useMemo(() => toolbarAvailability(context), [context]);
  const [folded, setFolded] = React.useState(false);
  const [moreOpen, setMoreOpen] = React.useState(false);

  /* Escape, in the capture phase, before the timeline's own handler can clear the selection */
  React.useEffect(() => {
    if (!visible) return;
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
  }, [visible, escape, moreOpen]);

  const [size, setSize] = React.useState({ width: 0, height: 40 });
  React.useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setSize({ width: el.offsetWidth, height: el.offsetHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  const placed = React.useMemo(() => {
    if (!anchorRect) return null;
    return toolbarPlacement(
      boxOf(anchorRect), { width: window.innerWidth, height: window.innerHeight }, size,
    );
  }, [anchorRect, size]);

  /* the room the toolbar has decides whether its last three fold away */
  React.useEffect(() => {
    const room = window.innerWidth - TOOLBAR_SAFE * 2;
    setFolded(toolbarFolds(room, 470));
  }, [size.width]);

  if (!visible || !placed || typeof document === 'undefined') return null;

  const one = (action: ToolbarAction) => {
    const { icon: Icon } = ACTIONS[action];
    const state = available[action];
    /* what is running is kept by clip; the button asks whether any picked clip is busy with this one thing */
    const running = Object.values(busy).filter((b) => b.type === action);
    const furthest = running.reduce((most, b) => Math.max(most, b.progress), 0);
    const open = (action === 'speed' || action === 'stem' || action === 'export') && activePopover === action
      || (action === 'analyze' || action === 'storyboard') && activeDrawer === action;
    const words = t(`audioNode.action.${action}`);
    return (
      <button
        key={action}
        type="button"
        className={BUTTON}
        disabled={!state.enabled}
        aria-expanded={open || undefined}
        aria-label={words}
        title={state.reason ?? words}
        onClick={() => onAction(action)}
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

  return createPortal(
    <>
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
          opacity: inView ? 1 : 0,
          transition: `opacity ${fadeMs}ms ease`,
          pointerEvents: inView ? 'auto' : 'none',
        }}
        className={BAR}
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
              aria-expanded={moreOpen || undefined}
              aria-label="更多"
              title="更多"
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
      {popover ? (
        <div style={{ zIndex: POPOVER_Z }} data-audio-node-popover="">
          {popover}
        </div>
      ) : null}
      {drawer ? (
        <div style={{ zIndex: DRAWER_Z }} data-audio-node-drawer="">
          {drawer}
        </div>
      ) : null}
    </>,
    document.body,
  );
}
