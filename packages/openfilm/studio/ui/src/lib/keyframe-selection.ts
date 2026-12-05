/** The one keyframe channel the timeline and inspectors are editing, shared without prop-drilling through FilmInspector. */
import { useSyncExternalStore } from 'react';

export interface KeyframeSelection {
  /** film.html location of the clip, so two clips never share a selection. */
  loc: string;
  clipId: string;
  /** KeyframeChannel.key: translate.x, scale, gainDb, effect.<instance>.<param>… */
  key: string;
  /** The selected point's own-clock second, when one is picked. */
  at?: number;
}

let current: KeyframeSelection | null = null;
const listeners = new Set<() => void>();

export function getKeyframeSelection(): KeyframeSelection | null { return current; }

export function setKeyframeSelection(selection: KeyframeSelection | null): void {
  if (current?.loc === selection?.loc && current?.clipId === selection?.clipId
    && current?.key === selection?.key && current?.at === selection?.at) return;
  current = selection;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useKeyframeSelection(): KeyframeSelection | null {
  return useSyncExternalStore(subscribe, getKeyframeSelection, () => null);
}
