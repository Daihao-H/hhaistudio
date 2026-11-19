/**
 * What the audio workbench's result list remembers about its own shape, kept on this machine per project:
 *   · `folders` — the folders the person made (a name and an id);
 *   · `assign` — which result sits in which folder (a result not named here is in the automatic one);
 *   · `collapsed` — the sections folded away;
 *   · `hidden` — the results put away from the list only: the file stays on disk.
 *
 * An automatic section is chosen by the run's verb, else by the filename prefix the route leaves in Saved (Saved is
 * flat, so only the prefix tells the three routes apart), else nothing was said. Kept under one key scoped by the
 * project's root, so two projects never share their folders. A read that finds anything but a clean v1 shape gives the
 * empty one back: a broken store must not blank the panel.
 */

export type AudioDomain = 'music' | 'sfx' | 'tts';

/** The filename prefix each kind's generations carry in Saved (the same list the workbench lists by). */
export const GENERATED_PREFIX: Record<AudioDomain, string[]> = {
  music: ['music-'],
  sfx: ['sfx-'],
  tts: ['vo-', 'voice-'],
};

/** An automatic section: the three kinds of work, and what could not be told apart. */
export type AudioAutoSection = AudioDomain | 'other';

/** The order automatic sections are shown in, when they have anything. */
export const AUTO_SECTIONS: readonly AudioAutoSection[] = ['music', 'sfx', 'tts', 'other'];

export interface ResultFolder {
  id: string;
  name: string;
}

export interface ResultFolders {
  folders: ResultFolder[];
  assign: Record<string, string>;
  collapsed: string[];
  hidden: string[];
}

/** What the list groups: a worked-out result, as the row reads it. */
export interface ResultEntry {
  id: string;
  name?: string;
  /** the file in the project */
  path?: string;
  /** the file in Saved */
  play?: string;
  /** what it was made as, when the run that made it said so */
  verb?: AudioDomain;
}

/** One section as the list draws it: a folder of the person's, or one of the automatic ones. */
export interface ResultSection<T extends ResultEntry> {
  id: string;
  folder: ResultFolder | null;
  auto: AudioAutoSection | null;
  items: T[];
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function emptyResultFolders(): ResultFolders {
  return { folders: [], assign: {}, collapsed: [], hidden: [] };
}

/** The store's key: one per project, and the shape's version in it (`v1`). */
export const resultFoldersKey = (root: string) => `hhai.audioResults.v1:${root.trim()}`;

/** What a result is known by: its Saved copy when there is one, else the project's file, else the run itself. */
export const resultKeyOf = (item: ResultEntry) => item.play ?? item.path ?? item.id;

export const autoSectionId = (section: AudioAutoSection) => `auto:${section}`;

const basenameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

function defaultStore(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Strings only, each once, nothing empty: a dirty list is cut down rather than thrown away. */
function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((one): one is string => typeof one === 'string' && one.length > 0))];
}

/**
 * The stored shape read defensively: folders without a name or with a repeated id are dropped, an assignment to a
 * folder that is gone is dropped, and a folded section that is neither automatic nor a folder is dropped.
 */
function normalize(value: unknown): ResultFolders {
  const raw = value as Partial<Record<keyof ResultFolders, unknown>> | null;
  if (!raw || typeof raw !== 'object') return emptyResultFolders();
  const folders: ResultFolder[] = [];
  const ids = new Set<string>();
  if (Array.isArray(raw.folders)) {
    for (const one of raw.folders) {
      const folder = one as { id?: unknown; name?: unknown } | null;
      if (!folder || typeof folder.id !== 'string' || !folder.id || ids.has(folder.id)) continue;
      if (typeof folder.name !== 'string' || !folder.name.trim()) continue;
      ids.add(folder.id);
      folders.push({ id: folder.id, name: folder.name });
    }
  }
  const assign: Record<string, string> = {};
  if (raw.assign && typeof raw.assign === 'object' && !Array.isArray(raw.assign)) {
    for (const [key, id] of Object.entries(raw.assign as Record<string, unknown>)) {
      if (key && typeof id === 'string' && ids.has(id)) assign[key] = id;
    }
  }
  const autoIds = new Set(AUTO_SECTIONS.map(autoSectionId));
  return {
    folders,
    assign,
    collapsed: strings(raw.collapsed).filter((id) => ids.has(id) || autoIds.has(id)),
    hidden: strings(raw.hidden),
  };
}

/** The shape kept for this project, or the empty one when nothing was kept (or what was is unreadable). */
export function readResultFolders(root: string, store: Store | null = defaultStore()): ResultFolders {
  if (!store) return emptyResultFolders();
  try {
    const raw = store.getItem(resultFoldersKey(root));
    return raw ? normalize(JSON.parse(raw)) : emptyResultFolders();
  } catch {
    return emptyResultFolders();
  }
}

/** Kept for this project; without a store (or with one that refuses) it lasts this session only, in the caller. */
export function writeResultFolders(root: string, folders: ResultFolders, store: Store | null = defaultStore()): void {
  if (!store) return;
  try {
    store.setItem(resultFoldersKey(root), JSON.stringify(folders));
  } catch { /* not stored: the caller still has it */ }
}

/** The automatic section a result is shown in: its verb first, then the filename prefix, else nothing said. */
export function autoSectionOf(item: ResultEntry): AudioAutoSection {
  if (item.verb) return item.verb;
  for (const path of [item.path, item.play, item.name]) {
    if (!path) continue;
    const base = basenameOf(path).toLowerCase();
    for (const domain of Object.keys(GENERATED_PREFIX) as AudioDomain[]) {
      if (GENERATED_PREFIX[domain].some((prefix) => base.startsWith(prefix))) return domain;
    }
  }
  return 'other';
}

/**
 * The sections to draw: the person's folders in their own order (an empty one stays, it is a place to drop into), then
 * the automatic ones that have anything. A hidden result and a repeated one are left out.
 */
export function groupResults<T extends ResultEntry>(items: readonly T[], folders: ResultFolders): ResultSection<T>[] {
  const hidden = new Set(folders.hidden);
  const made = new Map(folders.folders.map((folder) => [folder.id, [] as T[]]));
  const auto = new Map<AudioAutoSection, T[]>(AUTO_SECTIONS.map((one) => [one, []]));
  const seen = new Set<string>();
  for (const item of items) {
    const key = resultKeyOf(item);
    if (hidden.has(key) || seen.has(key)) continue;
    seen.add(key);
    const folder = folders.assign[key];
    if (folder && made.has(folder)) made.get(folder)!.push(item);
    else auto.get(autoSectionOf(item))!.push(item);
  }
  const sections: ResultSection<T>[] = folders.folders.map((folder) => (
    { id: folder.id, folder, auto: null, items: made.get(folder.id)! }
  ));
  for (const section of AUTO_SECTIONS) {
    const list = auto.get(section)!;
    if (list.length) sections.push({ id: autoSectionId(section), folder: null, auto: section, items: list });
  }
  return sections;
}

export function isSectionCollapsed(folders: ResultFolders, id: string): boolean {
  return folders.collapsed.includes(id);
}

export function toggleSection(folders: ResultFolders, id: string): ResultFolders {
  const collapsed = folders.collapsed.includes(id)
    ? folders.collapsed.filter((one) => one !== id)
    : [...folders.collapsed, id];
  return { ...folders, collapsed };
}

/** A new folder's id: unique on this machine and readable in the store. */
export function newFolderId(): string {
  return `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** A folder under a name given; a blank name makes no folder (the same shape comes back). */
export function addFolder(folders: ResultFolders, name: string, id: string = newFolderId()): ResultFolders {
  const called = name.trim();
  if (!called) return folders;
  return { ...folders, folders: [...folders.folders, { id, name: called }] };
}

export function renameFolder(folders: ResultFolders, id: string, name: string): ResultFolders {
  const called = name.trim();
  if (!called) return folders;
  return { ...folders, folders: folders.folders.map((folder) => (folder.id === id ? { ...folder, name: called } : folder)) };
}

/** A folder gone: its results go back to the automatic sections, its folding with it. */
export function removeFolder(folders: ResultFolders, id: string): ResultFolders {
  const assign = Object.fromEntries(Object.entries(folders.assign).filter(([, folder]) => folder !== id));
  return {
    ...folders,
    folders: folders.folders.filter((folder) => folder.id !== id),
    assign,
    collapsed: folders.collapsed.filter((one) => one !== id),
  };
}

/** A result into a folder, or back to its automatic section when `folderId` is null (or names no folder). */
export function assignResult(folders: ResultFolders, key: string, folderId: string | null): ResultFolders {
  const assign = { ...folders.assign };
  if (!folderId || !folders.folders.some((folder) => folder.id === folderId)) delete assign[key];
  else assign[key] = folderId;
  return { ...folders, assign };
}

/** Put a result away from the list only: the file is not touched. */
export function hideResult(folders: ResultFolders, key: string): ResultFolders {
  if (folders.hidden.includes(key)) return folders;
  return { ...folders, hidden: [...folders.hidden, key] };
}
