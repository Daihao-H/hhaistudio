/**
 * Local, per-machine effect catalogue preferences: favorites, a bounded recent-use list and custom bins.
 *
 * Everything here is a list of **references**: an effect's id (`adjust.brightness`) or a transition card's id
 * (`transition.dissolve`). No bin ever holds a copy of an effect instance — an instance id belongs to one clip's chain
 * (`newInstanceId`), and a bin is a shelf of cards, not a clip. So adding the same effect to a bin twice is the same
 * card twice: it is de-duplicated, and adding it again to a clip always makes a fresh instance.
 *
 * The lists are kept in `localStorage` under one key each and mirrored in memory, so a browser that refuses storage
 * (private mode, a quota) still has a working session. Every write notifies the subscribers, which is how the open
 * catalogue redraws its favorites and bins without polling.
 */
import { isTransitionEntryId } from './catalog.ts';

const FAVORITES_KEY = 'openfilm.effects.favorites.v1';
const RECENT_KEY = 'openfilm.effects.recent.v1';
const BINS_KEY = 'openfilm.effects.bins.v1';
const RECENT_LIMIT = 50;
const BIN_LIMIT = 24;
const BIN_REF_LIMIT = 60;

const memory = new Map<string, string>();
const listeners = new Set<() => void>();

/** A card a bin holds: an effect, or a transition, by id. A reference, never an instance. */
export interface BinRef {
  kind: 'effect' | 'transition';
  id: string;
}

/** A custom bin: a name the user gave it, and the cards on it. */
export interface CatalogBin {
  id: string;
  name: string;
  refs: BinRef[];
}

function clean(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))] : [];
}

/** One reference, or null when the shape is not one (an unknown kind, a blank id, a stray object). */
function refOf(value: unknown): BinRef | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { kind, id } = value as { kind?: unknown; id?: unknown };
  if (kind !== 'effect' && kind !== 'transition') return null;
  if (typeof id !== 'string' || id.trim().length === 0) return null;
  return { kind, id };
}

/** The same reference: same kind, same id. A transition card is never the same card as an effect of that id. */
export function sameRef(a: BinRef, b: BinRef): boolean {
  return a.kind === b.kind && a.id === b.id;
}

/** An effect's reference: what a bin stores for a card of the effects list. */
export const effectRef = (effectId: string): BinRef => ({ kind: 'effect', id: effectId });

/** A transition card's reference (`transition.dissolve`). */
export const transitionRef = (transitionId: string): BinRef => ({ kind: 'transition', id: transitionId });

/** Whether a card id names a transition rather than an effect (the same rule the catalogue's cards use). */
export const refKindOfId = (id: string): BinRef['kind'] => (isTransitionEntryId(id) ? 'transition' : 'effect');

/** The reference a bare card id stands for — what the favorites and recents lists (plain ids) resolve to. */
export const refOfId = (id: string): BinRef => ({ kind: refKindOfId(id), id });

/** The stored text of a key, or null. */
function readRaw(key: string): string | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw != null) return raw;
  } catch { /* private mode or a malformed value: the session's own */ }
  return memory.get(key) ?? null;
}

/** Write a key and tell the subscribers. */
function writeRaw(key: string, text: string): void {
  memory.set(key, text);
  try { localStorage.setItem(key, text); } catch { /* kept in memory */ }
  for (const listener of [...listeners]) listener();
}

function read(key: string): string[] {
  const raw = readRaw(key);
  if (raw == null) return [];
  try {
    return clean(JSON.parse(raw));
  } catch {
    return [];
  }
}

function write(key: string, ids: string[]): string[] {
  const next = clean(ids);
  writeRaw(key, JSON.stringify(next));
  return next;
}

/** One bin as stored, or null when the shape is not one. */
function binOf(value: unknown): CatalogBin | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { id, name, refs } = value as { id?: unknown; name?: unknown; refs?: unknown };
  if (typeof id !== 'string' || id.trim().length === 0) return null;
  const seen: BinRef[] = [];
  for (const item of Array.isArray(refs) ? refs : []) {
    const ref = refOf(item);
    if (ref && !seen.some((one) => sameRef(one, ref))) seen.push(ref);
  }
  return { id, name: typeof name === 'string' ? name : '', refs: seen.slice(0, BIN_REF_LIMIT) };
}

/** The bins as stored; a value this version cannot read is dropped rather than guessed at. */
function readBins(): CatalogBin[] {
  const raw = readRaw(BINS_KEY);
  if (raw == null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: CatalogBin[] = [];
  for (const value of parsed) {
    const bin = binOf(value);
    if (bin && !out.some((one) => one.id === bin.id)) out.push(bin);
  }
  return out.slice(0, BIN_LIMIT);
}

function writeBins(bins: readonly CatalogBin[]): CatalogBin[] {
  const next = bins.slice(0, BIN_LIMIT).map((bin) => ({
    id: bin.id,
    name: bin.name,
    refs: bin.refs.slice(0, BIN_REF_LIMIT),
  }));
  writeRaw(BINS_KEY, JSON.stringify(next));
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

/* ── custom bins (M2-6) ── */

/** The bins, in the order they were made. */
export const catalogBins = (): CatalogBin[] => readBins();

/** The bin with this id, or null. */
export function catalogBinOf(id: string): CatalogBin | null {
  return catalogBins().find((bin) => bin.id === id) ?? null;
}

/** A bin id nothing uses yet (`bin-1`, `bin-2`, …). Stable across reloads: it is derived from the names in use. */
function nextBinId(bins: readonly CatalogBin[]): string {
  for (let n = 1; n <= BIN_LIMIT + 1; n += 1) {
    const id = `bin-${n}`;
    if (!bins.some((bin) => bin.id === id)) return id;
  }
  return `bin-${Date.now()}`;
}

/**
 * Make a bin. `name` is what the user calls it (the panel passes a localized default); an empty name is allowed and the
 * panel shows a placeholder. The new bin is empty and last in the row.
 */
export function createCatalogBin(name = ''): CatalogBin[] {
  const bins = readBins();
  if (bins.length >= BIN_LIMIT) return bins;
  const id = nextBinId(bins);
  return writeBins([...bins, { id, name: typeof name === 'string' ? name : '', refs: [] }]);
}

/** Rename a bin; a blank name is kept as blank (the panel then shows its placeholder). */
export function renameCatalogBin(id: string, name: string): CatalogBin[] {
  return writeBins(readBins().map((bin) => (bin.id === id ? { ...bin, name: typeof name === 'string' ? name : bin.name } : bin)));
}

/** Forget a bin. The cards it held are untouched: a bin holds references, so nothing is deleted with it. */
export function deleteCatalogBin(id: string): CatalogBin[] {
  return writeBins(readBins().filter((bin) => bin.id !== id));
}

/** Whether a bin already holds this card. */
export function binHasRef(bin: CatalogBin, ref: BinRef): boolean {
  return bin.refs.some((one) => sameRef(one, ref));
}

/** Put a card on a bin (once: a shelf holds one of each card). Unknown bins are left alone. */
export function addToCatalogBin(binId: string, ref: BinRef): CatalogBin[] {
  const wanted = refOf(ref);
  if (!wanted) return readBins();
  return writeBins(readBins().map((bin) => (
    bin.id === binId && !binHasRef(bin, wanted)
      ? { ...bin, refs: [...bin.refs, wanted].slice(0, BIN_REF_LIMIT) }
      : bin
  )));
}

/** Take a card off a bin. */
export function removeFromCatalogBin(binId: string, ref: BinRef): CatalogBin[] {
  return writeBins(readBins().map((bin) => (
    bin.id === binId ? { ...bin, refs: bin.refs.filter((one) => !sameRef(one, ref)) } : bin
  )));
}

/** On the bin or off it: what the card's bin button does. */
export function toggleCatalogBinRef(binId: string, ref: BinRef): CatalogBin[] {
  const bin = catalogBinOf(binId);
  if (!bin) return readBins();
  return binHasRef(bin, ref) ? removeFromCatalogBin(binId, ref) : addToCatalogBin(binId, ref);
}
