import type { Player } from '../components/library/AudioList';
import type { AudioPreviewItem } from '../components/library/audio/AudioPreview';
import type { WorkspaceResource } from './workspace-resources';

export type PreviewTarget = { kind: 'file'; file: WorkspaceResource } | { kind: 'audition'; id: string };
export type AuditionPlayer = Player<AudioPreviewItem> & {slow?:boolean};

// The source monitor subscribes to time updates. ProjectView only sees a change of item.
export function createAuditionSource() {
  let value: AuditionPlayer | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; },
    publish(next: AuditionPlayer | null) {
      if (value === next) return;
      value = next;
      for (const notify of listeners) notify();
    },
  };
}
export type AuditionSource = ReturnType<typeof createAuditionSource>;
