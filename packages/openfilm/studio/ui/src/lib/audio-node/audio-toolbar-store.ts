/**
 * What the audio node's floating toolbar is doing right now (SPEC §13.1).
 *
 * Selection is kept as ids only. Where the toolbar sits is never remembered — `anchorRect` and `placement` are
 * written again by `useAudioNodeAnchor` every time it measures the clip in the document, so zooming the timeline or
 * moving the window cannot leave the toolbar where it no longer belongs.
 *
 * A popover (变速 / 分轨 / 导出) and a drawer (内容解析 / AI 分镜) are two layers above the toolbar itself; Escape
 * takes them one at a time, innermost first.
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
    /* a new selection starts from a clean slate: no popover of the clip before it */
    set({ selectedIds: next, activePopover: null, activeDrawer: null, visible: next.length > 0 });
  },

  setVisible: (visible) => {
    if (get().visible === visible) return;
    set(visible ? { visible } : { visible, activePopover: null, activeDrawer: null });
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
