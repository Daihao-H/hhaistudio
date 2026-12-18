/**
 * A drop that crosses a window (V3.5 C2): the library in the window of its own hands what it carries to the window
 * that owns the film.
 *
 * The browser's own drag does not cross windows, so the payload travels through the app instead: the window that
 * carries the panel sends it, the window that owns the film takes it and lets the timeline land it by the same
 * rule as any other drop — the same row, the same time, one undo.
 */

import { normalizeResourceDragItem, type ResourceDragItem } from './resource-drag';

/** How the payload is announced in the window that owns the film. */
export const CARRIED_DROP_EVENT = 'openfilm:carried-drop';

/** What a drag of a card carries, and where the pointer was let go. */
export interface CarriedDrop {
  item: ResourceDragItem;
  clientX: number;
  clientY: number;
}

/** The window that owns the film: it takes what another window carries and hands it to the timeline. */
export function onCarriedDrop(listener: (drop: CarriedDrop) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ item?: unknown; clientX?: number; clientY?: number }>).detail;
    const item = normalizeResourceDragItem(detail?.item);
    if (!item) return;
    listener({ item, clientX: Number(detail?.clientX ?? 0), clientY: Number(detail?.clientY ?? 0) });
  };
  window.addEventListener(CARRIED_DROP_EVENT, handler);
  return () => window.removeEventListener(CARRIED_DROP_EVENT, handler);
}

/** The window that owns the film: it announces what it has taken, so the timeline can land it. */
export function emitCarriedDrop(item: ResourceDragItem, clientX: number, clientY: number): void {
  window.dispatchEvent(new CustomEvent(CARRIED_DROP_EVENT, { detail: { item, clientX, clientY } }));
}
