/**
 * Keeps the floating toolbar on its clip.
 *
 * The clip's box is measured from the document every time anything can have moved it — the timeline scrolling
 * (taken in the capture phase, because scroll does not bubble), the window resizing, the zoom changing (through
 * `anchorKey`, the way the clip disc follows its clip) — and at most once a frame, so a fast scroll does not
 * measure more often than the screen is drawn. When the clip leaves the area it scrolls in, the toolbar fades
 * out instead of hanging in the air.
 *
 * Only the clip's measured box is written to the store, and it is rewritten on every measure: it is never a
 * remembered position that a zoom could leave stale (SPEC §13: 位置从 DOM 实时测量，不存像素).
 */
import React from 'react';
import { anchorInView, boxOf, toolbarPlacement, type AnchorBox } from '../../lib/audio-node/audio-node-anchor.ts';
import { useAudioNodeToolbar } from '../../lib/audio-node/audio-toolbar-store.ts';

/** What the hook needs from the timeline: where the clip is drawn and what it scrolls inside. */
export interface AnchorLookup {
  /** The clip's element, or null when it is not drawn (deleted, or filtered out). */
  clip(): HTMLElement | null;
  /**
   * The box the toolbar belongs over, when it is not one clip's own: the bounding box of a multi-selection
   * (SPEC §5: 多选时浮在选区包围盒上方居中). Null falls back to `clip()`'s own box.
   */
  box?(): DOMRect | null;
  /** The element the clip scrolls inside; null to use the window. */
  scroller(): HTMLElement | null;
}

/** How long the toolbar takes to fade when its clip scrolls away (SPEC §2.3). */
export const FADE_MS = 120;

export function useAudioNodeAnchor(
  lookup: AnchorLookup | null,
  toolbarRef: React.RefObject<HTMLElement | null>,
  /** Changes whenever the timeline's view changes (scroll offset, width, zoom): a re-measure then. */
  anchorKey: string,
) {
  const toolbar = useAudioNodeToolbar;
  /* the bar itself is not drawn any more (the disc's sectors carry its actions), but the popover and the drawer a
     sector raises still hang off the clip's measured box: keep measuring while a clip is picked */
  const selectedIds = toolbar((s) => s.selectedIds);
  const anchored = selectedIds.length > 0;
  const setAnchor = toolbar((s) => s.setAnchor);
  const [inView, setInView] = React.useState(true);
  /* the lookup changes every render (it closes over the timeline's state): keep the latest in a ref */
  const lookupRef = React.useRef(lookup);
  lookupRef.current = lookup;
  const frame = React.useRef<number | null>(null);

  const measure = React.useCallback(() => {
    const now = lookupRef.current;
    if (!now) return;
    const el = now.clip();
    if (!el) { setInView(false); setAnchor(null, 'top'); return; }
    /* with several clips picked the toolbar floats over the box around them all, not over the first one */
    const clipRect = now.box?.() ?? el.getBoundingClientRect();
    const scroller = now.scroller();
    const viewBox: AnchorBox = scroller
      ? boxOf(scroller.getBoundingClientRect())
      : { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight };
    if (!anchorInView(boxOf(clipRect), viewBox)) { setInView(false); return; }
    setInView(true);
    const bar = toolbarRef.current;
    const size = bar ? { width: bar.offsetWidth, height: bar.offsetHeight } : { width: 0, height: 0 };
    const placement = toolbarPlacement(
      boxOf(clipRect), { width: window.innerWidth, height: window.innerHeight }, size,
    );
    setAnchor(clipRect, placement.placement);
  }, [setAnchor, toolbarRef]);

  const schedule = React.useCallback(() => {
    if (frame.current !== null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      measure();
    });
  }, [measure]);

  React.useLayoutEffect(() => {
    if (!anchored) return;
    measure();
  }, [anchored, selectedIds, anchorKey, measure]);

  React.useEffect(() => {
    if (!anchored) return;
    /* scroll does not bubble, so it is taken in the capture phase: that is how a scroll of any inner element
       reaches the toolbar, not only one of the timeline itself */
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => schedule());
    if (observer) {
      if (toolbarRef.current) observer.observe(toolbarRef.current);
      const clip = lookupRef.current?.clip();
      if (clip) observer.observe(clip);
    }
    return () => {
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
      if (frame.current !== null) { window.cancelAnimationFrame(frame.current); frame.current = null; }
    };
  }, [anchored, schedule, toolbarRef]);

  return { inView, fadeMs: FADE_MS, remeasure: measure };
}
