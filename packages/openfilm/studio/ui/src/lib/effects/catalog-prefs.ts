/** Local, per-machine effect catalogue preferences: favorites and a bounded recent-use list. */
const FAVORITES_KEY = 'openfilm.effects.favorites.v1';
const RECENT_KEY = 'openfilm.effects.recent.v1';
const RECENT_LIMIT = 50;

const memory = new Map<string, string[]>();
const listeners = new Set<() => void>();

function clean(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))] : [];
}

function read(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw != null) return clean(JSON.parse(raw));
  } catch { /* private mode or a malformed value: the session's list */ }
  return [...(memory.get(key) ?? [])];
}

function write(key: string, ids: string[]): string[] {
  const next = clean(ids);
  memory.set(key, next);
  try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* kept in memory */ }
  for (const listener of [...listeners]) listener();
  return next;
}

export const favoriteEffectIds = (): string[] => read(FAVORITES_KEY);
export const recentEffectIds = (): string[] => read(RECENT_KEY);

export function toggleFavoriteEffect(id: string): string[] {
  const current = favoriteEffectIds();
  return write(FAVORITES_KEY, current.includes(id) ? current.filter((one) => one !== id) : [id, ...current]);
}

export function recordRecentEffect(id: string): string[] {
  if (!id) return recentEffectIds();
  return write(RECENT_KEY, [id, ...recentEffectIds().filter((one) => one !== id)].slice(0, RECENT_LIMIT));
}

export function subscribeCatalogPrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
