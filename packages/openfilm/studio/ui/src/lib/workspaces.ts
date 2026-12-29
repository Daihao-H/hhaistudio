import { readDockTree, type DockNode } from './workspace-dock.ts';
import { PAGE_PROFILES, WORKSPACE_PAGES, isWorkspacePage, pageOfMode, type WorkspaceBaseMode, type WorkspacePage } from './workspace-pages.ts';
/** Workspace preferences are independent for every page. Preferred dimensions survive smaller windows. */
export type { WorkspacePage, WorkspaceBaseMode } from './workspace-pages.ts';
export type LibraryDock = 'left' | 'right' | 'bottom' | 'chat';
export type PanelSide = 'left' | 'right';
export interface WorkspaceLayout {
  page: WorkspacePage;
  mode: WorkspaceBaseMode;
  tree: DockNode | null;
  assets: boolean; layers: boolean; timeline: boolean; inspector: boolean; chat: boolean;
  /** mixer, scopes and exportQueue are reserved for their pages (P1/P2): always false in P0 */
  mixer: boolean; scopes: boolean; exportQueue: boolean;
  /** the picture's own pane: off while it is watched in a window of its own on a second screen (W2) */
  stage: boolean;
  libraryDock: LibraryDock;
  chatSide: PanelSide;
  layersSide: PanelSide;
  inspectorSide: PanelSide;
  timelineEdge: 'top' | 'bottom';
  assetsWidth: number; libraryHeight: number; layersWidth: number; inspectorWidth: number;
  mixerHeight: number; scopesWidth: number; exportQueueWidth: number;
  timelineHeight: number | null; chatWidth: number;
}
export interface SavedWorkspace { id: string; name: string; layout: WorkspaceLayout }
export const WORKSPACES_KEY = 'openfilm.workspaces.v3';
export const PREVIOUS_WORKSPACES_KEY = 'openfilm.workspaces.v2';
export const LEGACY_WORKSPACES_KEY = 'openfilm.workspaces.v1';
export const CURRENT_WORKSPACE_KEY = 'openfilm.workspace.current.v3';
/** the keys older builds wrote the live profiles to, newest first */
export const PREVIOUS_CURRENT_WORKSPACE_KEYS = ['openfilm.workspace.current.v2', 'openfilm.workspace.current.v1', 'openfilm.workspace.current'];
export const MAX_WORKSPACES = 24;
const BASE_WORKSPACE = {
  tree: null, assets: false, layers: false, timeline: true, inspector: true, chat: true,
  mixer: false, scopes: false, exportQueue: false, stage: true,
  libraryDock: 'chat' as const, chatSide: 'left' as const, layersSide: 'left' as const, inspectorSide: 'right' as const, timelineEdge: 'bottom' as const,
  assetsWidth: 320, libraryHeight: 280, layersWidth: 240, inspectorWidth: 360,
  mixerHeight: 260, scopesWidth: 320, exportQueueWidth: 320, timelineHeight: null, chatWidth: 420,
};
/** Canvas and Edit are the layouts of the old build, field for field; Audio and Deliver add their own geometry. */
/* Edit's own default (UI pass, docs/tasks/UI-apple-pass.md): the library is a real column of 460 px on the left — not
   a pane dropped inside the assistant, where the composer covered its bottom — and the inspector is 380 px on the right.
   The timeline keeps timelineHeight: null, so it still fits its content; with nothing to fit, editDockTree's own
   fallback is 320 px. A saved layout keeps its own shape. */
export const DEFAULT_WORKSPACE: WorkspaceLayout = {
  ...BASE_WORKSPACE, page: 'edit', mode: 'edit',
  assets: true, libraryDock: 'left', assetsWidth: 460, inspectorWidth: 380,
};
export const DEFAULT_CANVAS_WORKSPACE: WorkspaceLayout = { ...BASE_WORKSPACE, page: 'canvas', mode: 'canvas', timeline: false, inspector: false };
export const DEFAULT_AUDIO_WORKSPACE: WorkspaceLayout = { ...BASE_WORKSPACE, page: 'audio', mode: 'edit', libraryDock: 'left', assets: true, chatSide: 'right', mixer: false };
export const DEFAULT_DELIVER_WORKSPACE: WorkspaceLayout = { ...BASE_WORKSPACE, page: 'deliver', mode: 'edit', libraryDock: 'left', assets: true, inspector: false, exportQueue: true };
const PAGE_DEFAULTS: Record<WorkspacePage, WorkspaceLayout> = {
  media:{...DEFAULT_WORKSPACE,page:'media',chat:false,assets:true,assetsWidth:384,libraryDock:'left',timeline:false,inspector:false},
  composite:{...DEFAULT_WORKSPACE,page:'composite',libraryDock:'left',assets:false,chat:false,layers:true,layersSide:'left',inspector:true,inspectorSide:'right'},
  color:{...DEFAULT_WORKSPACE,page:'color',libraryDock:'left',assets:false,chat:false,scopes:true,scopesWidth:300,inspector:true,inspectorWidth:300,timelineHeight:160},
  canvas: DEFAULT_CANVAS_WORKSPACE, edit: DEFAULT_WORKSPACE, audio: DEFAULT_AUDIO_WORKSPACE, deliver: DEFAULT_DELIVER_WORKSPACE,
};
export const defaultWorkspace = (page: WorkspacePage): WorkspaceLayout => ({ ...(PAGE_DEFAULTS[page] ?? DEFAULT_WORKSPACE) });
const bound = (v: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, v)));
const cleanName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 40);

/** Legacy visibility/size layouts remain valid; new fields are validated before reaching CSS or native placement. A
 * page missing from older data is inferred from its mode. */
export function readWorkspaceLayout(value: unknown): WorkspaceLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const d = value as Record<string, unknown>;
  for (const k of ['assets', 'layers', 'timeline', 'inspector', 'chat']) if (typeof d[k] !== 'boolean') return null;
  for (const k of ['stage', 'mixer', 'scopes', 'exportQueue']) if (d[k] !== undefined && typeof d[k] !== 'boolean') return null;
  for (const k of ['assetsWidth', 'layersWidth', 'inspectorWidth', 'chatWidth']) if (typeof d[k] !== 'number' || !Number.isFinite(d[k])) return null;
  if (d.timelineHeight !== null && (typeof d.timelineHeight !== 'number' || !Number.isFinite(d.timelineHeight))) return null;
  for (const [key, choices] of Object.entries({ mode: ['edit', 'canvas'], libraryDock: ['left', 'right', 'bottom', 'chat'], chatSide: ['left', 'right'], layersSide: ['left', 'right'], inspectorSide: ['left', 'right'], timelineEdge: ['top', 'bottom'] })) {
    if (d[key] !== undefined && !choices.includes(d[key] as string)) return null;
  }
  if (d.libraryHeight !== undefined && (typeof d.libraryHeight !== 'number' || !Number.isFinite(d.libraryHeight))) return null;
  for (const k of ['mixerHeight', 'scopesWidth', 'exportQueueWidth']) if (d[k] !== undefined && (typeof d[k] !== 'number' || !Number.isFinite(d[k]))) return null;
  const page = isWorkspacePage(d.page) ? d.page : pageOfMode((d.mode as WorkspaceBaseMode) ?? 'edit');
  const profile = PAGE_PROFILES[page];
  /* M3-8: a stored tree may predate a panel joining its page (the scopes on Edit); it is read with its missing leaves
     added as hidden ones, so an old layout keeps its shape and its sizes instead of being thrown away. */
  const tree = d.tree == null ? null : readDockTree(d.tree, page, true);
  if (d.tree != null && !tree) return null;
  return {
    page, mode: profile.mode, tree,
    assets: d.assets as boolean, layers: d.layers as boolean, timeline: d.timeline as boolean, inspector: d.inspector as boolean, chat: d.chat as boolean,
    mixer: d.mixer === true, scopes: d.scopes === true, exportQueue: d.exportQueue === true,
    stage: d.stage !== false,
    libraryDock: (d.libraryDock as LibraryDock) ?? 'chat', chatSide: (d.chatSide as PanelSide) ?? 'left',
    layersSide: (d.layersSide as PanelSide) ?? 'left', inspectorSide: (d.inspectorSide as PanelSide) ?? 'right', timelineEdge: (d.timelineEdge as 'top' | 'bottom') ?? 'bottom',
    assetsWidth: bound(d.assetsWidth as number, 220, 800), libraryHeight: bound((d.libraryHeight as number) ?? 280, 160, 900),
    layersWidth: bound(d.layersWidth as number, 180, 600), inspectorWidth: bound(d.inspectorWidth as number, 280, 800), chatWidth: bound(d.chatWidth as number, 340, 800),
    mixerHeight: bound((d.mixerHeight as number) ?? 260, 160, 900), scopesWidth: bound((d.scopesWidth as number) ?? 320, 240, 900), exportQueueWidth: bound((d.exportQueueWidth as number) ?? 320, 240, 900),
    timelineHeight: d.timelineHeight === null ? null : bound(d.timelineHeight as number, 104, 1600),
  };
}
export function parseWorkspaces(raw: string | null): SavedWorkspace[] {
  try {
    const stored = JSON.parse(raw ?? 'null');
    if (![1, 2, 3].includes(stored?.version) || !Array.isArray(stored.layouts)) return [];
    const result: SavedWorkspace[] = [];
    for (const entry of stored.layouts.slice(0, 100)) {
      if (typeof entry?.id !== 'string' || !entry.id || typeof entry.name !== 'string') continue;
      const id = entry.id.slice(0, 128), name = cleanName(entry.name), layout = readWorkspaceLayout(entry.layout);
      if (name && layout && !result.some(row => row.id === id || row.name.toLocaleLowerCase() === name.toLocaleLowerCase())) result.push({ id, name, layout });
      if (result.length === MAX_WORKSPACES) break;
    }
    return result;
  } catch { return []; }
}
export const serializeWorkspaces = (rows: readonly SavedWorkspace[]) => JSON.stringify({ version: 3, layouts: rows.slice(0, MAX_WORKSPACES) });
/** Named layouts of the current build, else of the two before it; the oldest one that has valid rows wins. */
export function readSavedWorkspaces(storage: Pick<Storage, 'getItem'>): SavedWorkspace[] {
  for (const key of [WORKSPACES_KEY, PREVIOUS_WORKSPACES_KEY, LEGACY_WORKSPACES_KEY]) {
    const rows = parseWorkspaces(storage.getItem(key));
    if (rows.length) return rows;
  }
  return [];
}
export function sameWorkspace(a: WorkspaceLayout, b: WorkspaceLayout, hasChat: boolean): boolean {
  const editOnly: Array<keyof WorkspaceLayout> = ['layers', 'timeline', 'inspector', 'layersWidth', 'inspectorWidth', 'timelineHeight', 'layersSide', 'inspectorSide', 'timelineEdge', 'mixer', 'scopes', 'exportQueue', 'mixerHeight', 'scopesWidth', 'exportQueueWidth'];
  return (Object.keys(a) as Array<keyof WorkspaceLayout>).every(key =>
    !hasChat && ['chat', 'chatWidth', 'chatSide'].includes(key) || a.mode === 'canvas' && editOnly.includes(key) || (key === 'tree' ? JSON.stringify(a.tree) === JSON.stringify(b.tree) : a[key] === b[key]));
}
export function keepWorkspace(rows: readonly SavedWorkspace[], entry: SavedWorkspace): SavedWorkspace[] | null {
  const name = cleanName(entry.name), layout = readWorkspaceLayout(entry.layout);
  if (!name || !layout || (!rows.some(row => row.id === entry.id) && rows.length >= MAX_WORKSPACES)) return null;
  if (rows.some(row => row.id !== entry.id && row.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return null;
  const next = { ...entry, name, layout };
  return rows.some(row => row.id === entry.id) ? rows.map(row => row.id === entry.id ? next : row) : [...rows, next];
}
export function workspacePresets(page: WorkspacePage): Array<{ id: string; layout: WorkspaceLayout }> {
  return [
    { id: 'standard', layout: defaultWorkspace(page) },
    { id: 'library', layout: { ...defaultWorkspace(page), libraryDock: 'bottom', assets: true, libraryHeight: 280, chat: false, inspector: false } },
    { id: 'focus', layout: { ...defaultWorkspace(page), assets: false, chat: false, layers: false, timeline: false, inspector: false } },
  ];
}
export type WorkspaceProfiles = Record<WorkspacePage, WorkspaceLayout>;
const defaultProfiles = (): WorkspaceProfiles => Object.fromEntries(WORKSPACE_PAGES.map(page => [page, defaultWorkspace(page)])) as WorkspaceProfiles;
/** v2 (or v1) has only edit and canvas: those keep their trees and sizes; Audio and Deliver start from their defaults,
 * never from a copied edit tree, which would be missing their panels. */
const migrateProfiles = (raw: Record<string, unknown>, defaults: WorkspaceProfiles): WorkspaceProfiles => ({
  ...defaults,
  edit: readWorkspaceLayout({ ...(raw.edit as object ?? {}), page: 'edit' }) ?? defaults.edit,
  canvas: readWorkspaceLayout({ ...(raw.canvas as object ?? {}), page: 'canvas' }) ?? defaults.canvas,
});
const readCurrentProfiles = (raw: unknown, defaults: WorkspaceProfiles): WorkspaceProfiles | null => {
  if (!raw || typeof raw !== 'object') return null;
  const stored = raw as Record<string, unknown>;
  if (stored.version === 3) return Object.fromEntries(WORKSPACE_PAGES.map(page => [page, readWorkspaceLayout({ ...(stored[page] as object ?? {}), page }) ?? defaults[page]])) as WorkspaceProfiles;
  if ([1, 2].includes(stored.version as number) && ('edit' in stored || 'canvas' in stored)) return migrateProfiles(stored, defaults);
  return null;
};
export function readWorkspaceProfiles(storage: Pick<Storage, 'getItem'>): WorkspaceProfiles {
  const defaults = defaultProfiles();
  try {
    for (const key of [CURRENT_WORKSPACE_KEY, ...PREVIOUS_CURRENT_WORKSPACE_KEYS]) {
      const profiles = readCurrentProfiles(JSON.parse(storage.getItem(key) ?? 'null'), defaults);
      if (profiles) return profiles;
    }
    /* Only a profile written by the flat `openfilm.project.*` era is worth migrating. With no such key
       at all the answer is the page default: a first run must not inherit the old numbers, or the
       library stays closed at 320 and the new edit layout never shows up. */
    const legacyKeys = ['assets', 'layers', 'timeline', 'inspector', 'assetsW', 'layersW', 'inspectorW', 'timelineH'];
    if (!legacyKeys.some(key => storage.getItem(`openfilm.project.${key}`) !== null)) return defaults;
    const flag = (key: string, fallback: boolean) => { const v = storage.getItem(`openfilm.project.${key}`); return v === null ? fallback : v !== '0'; };
    const size = (key: string, fallback: number) => { const n = Number(storage.getItem(`openfilm.project.${key}`)); return Number.isFinite(n) && n > 0 ? n : fallback; };
    const legacy = readWorkspaceLayout({ ...defaults.edit, assets: flag('assets', defaults.edit.assets), layers: flag('layers', defaults.edit.layers), timeline: flag('timeline', defaults.edit.timeline), inspector: flag('inspector', defaults.edit.inspector),
      assetsWidth: size('assetsW', defaults.edit.assetsWidth), layersWidth: size('layersW', defaults.edit.layersWidth), inspectorWidth: size('inspectorW', defaults.edit.inspectorWidth), timelineHeight: storage.getItem('openfilm.project.timelineH') ? size('timelineH', 200) : null });
    return { ...defaults, edit: legacy ?? defaults.edit };
  } catch { return defaults; }
}

const localStore = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};
/**
 * Which page opening a project lands on: 'last' keeps each project on the page it was left on (the default), 'edit'
 * always the main editor, 'canvas' always the canvas. Set in Settings › General; read by readWorkspacePage, so every
 * way in (a tab, the launcher, a project reopened after a restart) answers the same.
 */
export type OpenPagePolicy = 'last' | 'edit' | 'canvas';
export const OPEN_PAGE_KEY = 'openfilm.openPagePolicy';
export function readOpenPagePolicy(storage: Pick<Storage, 'getItem'> | null = localStore()): OpenPagePolicy {
  try {
    const value = storage?.getItem(OPEN_PAGE_KEY);
    return value === 'edit' || value === 'canvas' ? value : 'last';
  } catch { return 'last'; }
}
export function writeOpenPagePolicy(policy: OpenPagePolicy, storage: Pick<Storage, 'setItem'> | null = localStore()) {
  try { storage?.setItem(OPEN_PAGE_KEY, policy); } catch { /* for this launch only */ }
}

/** The page a project was last on: a project keeps its own, and the old canvas flag is read as its first answer. */
export const workspacePageKey = (projectId: string) => `openfilm.workspacePage:${projectId}`;
export function readWorkspacePage(projectId: string, storage: Pick<Storage, 'getItem'> | null = localStore()): WorkspacePage {
  try {
    /* a setting that pins the page wins over what each project remembers (but it is not written into it: once the
       setting goes back to 'last', every project opens where it was last left) */
    const policy = readOpenPagePolicy(storage);
    if (policy !== 'last' && PAGE_PROFILES[policy].enabled) return policy;
    const page = storage?.getItem(workspacePageKey(projectId));
    /* a page this build cannot show yet (Audio or Deliver before P1/P2) is not restored onto: the last enabled page is */
    if (isWorkspacePage(page) && PAGE_PROFILES[page].enabled) return page;
    const canvas = storage?.getItem(`openfilm.canvas.open:${projectId}`);
    return canvas === '1' ? 'canvas' : 'edit';
  } catch { return 'edit'; }
}
export function writeWorkspacePage(projectId: string, page: WorkspacePage, storage: Pick<Storage, 'setItem'> | null = localStore()) {
  try { storage?.setItem(workspacePageKey(projectId), page); } catch { /* for this launch only */ }
}

/** The chat's width in the desktop shell, even when computing an inactive workspace's layout. */
export function workspaceChatWidth(width: number, preferred: number, min = 340, studioMin = 640): number {
  return Math.max(Math.min(preferred, width - studioMin), Math.min(min, width));
}

/** Geometry for the independent library. A narrow window temporarily uses the bottom without overwriting its dock. */
export function workspaceGeometry(layout: WorkspaceLayout, viewport: { width: number; height: number }, chatWidth = 0) {
  const width = Math.max(0, viewport.width), height = Math.max(0, viewport.height - 32);
  const chat = Math.max(0, Math.min(chatWidth, width));
  const left = layout.chat && layout.chatSide === 'left' ? chat : 0;
  const right = layout.chat && layout.chatSide === 'right' ? chat : 0;
  const room = Math.max(0, width - left - right);
  const requested = layout.libraryDock;
  const dock = (requested === 'left' || requested === 'right') && room < 580 ? 'bottom' : requested;
  const libraryWidth = Math.min(layout.assetsWidth, Math.max(0, room - 320));
  const workHeight = layout.mode === 'edit' && layout.timeline ? 360 : 240;
  const libraryHeight = Math.min(layout.libraryHeight, Math.max(0, height - workHeight));
  const independent = layout.assets && requested !== 'chat';
  const w = dock === 'bottom' ? room : libraryWidth;
  const h = dock === 'bottom' ? libraryHeight : height;
  return {
    dock, responsive: dock !== requested,
    library: { left: dock === 'right' ? width - right - w : left, top: dock === 'bottom' ? 32 + height - h : 32, width: w, height: h },
    inset: { left: left + (independent && dock === 'left' ? w + 1 : 0), right: right + (independent && dock === 'right' ? w + 1 : 0), bottom: independent && dock === 'bottom' ? h + 1 : 0 },
  };
}
