/**
 * What the audio node's floating toolbar is doing right now (SPEC §13.1).
 *
 * Selection is kept as ids only. Where the toolbar sits is never remembered — `anchorRect` and `placement` are
 * written again by `useAudioNodeAnchor` every time it measures the clip in the document, so zooming the timeline or
 * moving the window cannot leave the toolbar where it no longer belongs.
 *
 * The bar itself is not raised any more: the clip disc (⇧-click) carries the actions as sectors, and what is left of
 * the toolbar are the layers a sector raises — a popover (变速 / 分轨 / 导出) and a drawer (内容解析 / AI 分镜).
 * `visible` stays false in the app, and `selectedIds` keeps following the picked audio clips, because the layers
 * hang off the measured clip. Escape takes the layers one at a time, innermost first.
 */
import { create } from 'zustand';

/** The seven things the toolbar can do, in the order they are shown. */
export type ToolbarAction = 'analyze' | 'trim' | 'speed' | 'stem' | 'storyboard' | 'library' | 'export';

export const TOOLBAR_ACTIONS: readonly ToolbarAction[] = ['analyze', 'trim', 'speed', 'stem', 'storyboard', 'library', 'export'];

/** The first four, then a divider, then these three (SPEC §3). */
export const TOOLBAR_PRIMARY: readonly ToolbarAction[] = ['analyze', 'trim', 'speed', 'stem'];
export const TOOLBAR_SECONDARY: readonly ToolbarAction[] = ['storyboard', 'library', 'export'];

export type ToolbarPopover = 'speed' | 'stem' | 'export';
export type ToolbarDrawer = 'analyze' | 'storyboard';

export interface ToolbarBusy {
  type: ToolbarAction;
  /** 0–1; the button draws it as a ring. */
  progress: number;
}

export interface AudioNodeToolbarState {
  /** The audio clips picked on the timeline. */
  selectedIds: string[];
  visible: boolean;
  /** Measured from the document, never remembered across renders. */
  anchorRect: DOMRect | null;
  placement: 'top' | 'bottom';
  activePopover: ToolbarPopover | null;
  activeDrawer: ToolbarDrawer | null;
  /** By clip id: what is being done to it, and how far along. */
  busy: Record<string, ToolbarBusy>;

  select(ids: readonly string[]): void;
  setVisible(visible: boolean): void;
  /** Where the clip is now, and which side the toolbar chose for it. */
  setAnchor(rect: DOMRect | null, placement: 'top' | 'bottom'): void;
  openPopover(popover: ToolbarPopover): void;
  closePopover(): void;
  openDrawer(drawer: ToolbarDrawer): void;
  closeDrawer(): void;
  setBusy(clipId: string, type: ToolbarAction, progress: number): void;
  clearBusy(clipId: string): void;
  /** Escape, one layer at a time: a popover, else a drawer, else the toolbar itself. Returns what it closed. */
  escape(): 'popover' | 'drawer' | 'toolbar' | null;
  reset(): void;
}

const initial = {
  selectedIds: [] as string[],
  visible: false,
  anchorRect: null as DOMRect | null,
  placement: 'top' as const,
  activePopover: null as ToolbarPopover | null,
  activeDrawer: null as ToolbarDrawer | null,
  busy: {} as Record<string, ToolbarBusy>,
};

export const useAudioNodeToolbar = create<AudioNodeToolbarState>((set, get) => ({
  ...initial,

  select: (ids) => {
    const next = [...new Set(ids)];
    const same = next.length === get().selectedIds.length && next.every((id, i) => id === get().selectedIds[i]);
    if (same) return;
    /* a new selection starts from a clean slate: no popover of the clip before it. The bar itself is not raised —
       the disc carries the actions — so `visible` is left as it is (false, in the app) */
    set({ selectedIds: next, activePopover: null, activeDrawer: null });
  },

  setVisible: (visible) => {
    if (visible) {
      if (get().visible) return;
      set({ visible });
      return;
    }
    /* hiding takes the layers with it, whether or not the bar itself was out: since the disc's sectors raise them,
       a hidden bar can have a popover or a drawer open under it, and e.g. the SeedAudio panel must close those */
    if (!get().visible && !get().activePopover && !get().activeDrawer) return;
    set({ visible: false, activePopover: null, activeDrawer: null });
  },

  setAnchor: (rect, placement) => {
    const now = get();
    /* re-measuring must not cause a re-render when nothing moved */
    const same = now.placement === placement && (now.anchorRect === rect || (
      now.anchorRect !== null && rect !== null
      && now.anchorRect.x === rect.x && now.anchorRect.y === rect.y
      && now.anchorRect.width === rect.width && now.anchorRect.height === rect.height));
    if (same) return;
    set({ anchorRect: rect, placement });
  },

  openPopover: (popover) => set({ activePopover: popover, activeDrawer: null }),
  closePopover: () => set({ activePopover: null }),
  openDrawer: (drawer) => set({ activeDrawer: drawer, activePopover: null }),
  closeDrawer: () => set({ activeDrawer: null }),

  setBusy: (clipId, type, progress) => set((state) => ({
    busy: { ...state.busy, [clipId]: { type, progress: progress < 0 ? 0 : progress > 1 ? 1 : progress } },
  })),
  clearBusy: (clipId) => set((state) => {
    if (!(clipId in state.busy)) return state;
    const busy = { ...state.busy };
    delete busy[clipId];
    return { busy };
  }),

  escape: () => {
    const state = get();
    if (state.activePopover) { set({ activePopover: null }); return 'popover'; }
    if (state.activeDrawer) { set({ activeDrawer: null }); return 'drawer'; }
    if (state.visible) { set({ visible: false }); return 'toolbar'; }
    return null;
  },

  reset: () => set({ ...initial }),
}));

/** The toolbar's state read without React (the panel opens and closes it; tests read it). */
export const audioNodeToolbar = useAudioNodeToolbar;

/**
 * What an action does, wherever it is started from — the bar's own buttons (the host) and the disc's sectors
 * (Timeline's `audioNodeAction` dep) call this one function. 变速 / 音频分轨 / 导出 open a popover, 内容解析 /
 * AI 分镜 open a drawer; 截取 / 加入素材库 open nothing (they are refused before they can run).
 */
export function runToolbarAction(action: ToolbarAction): void {
  const state = useAudioNodeToolbar.getState();
  if (action === 'speed' || action === 'stem' || action === 'export') { state.openPopover(action); return; }
  if (action === 'analyze' || action === 'storyboard') { state.openDrawer(action); return; }
}
