/** The pages of the workspace: Canvas, Edit, Media, Composite, Color, Audio and Deliver. A page is a role, its base mode
 * the geometry that draws it. Both keep the original edit and canvas trees exactly, so old layouts never change shape.
 * (The AI page is gone: what it held is on the canvas as tool nodes, its workflow catalog in Settings.) */
import type { DockNode, DockPanel } from './workspace-dock.ts';
import type { WorkspaceLayout } from './workspaces.ts';

export type WorkspacePage = 'media' | 'composite' | 'color' | 'canvas' | 'edit' | 'audio' | 'deliver';
export type WorkspaceBaseMode = 'edit' | 'canvas';

export const WORKSPACE_PAGES: readonly WorkspacePage[] = ['media', 'edit', 'composite', 'color', 'audio', 'deliver', 'canvas'];

/**
 * The pages the layout menu switches between: the whole workshop, in the order a film is made (素材 → 剪辑 → 合成 →
 * 调色 → 音频 → 交付). 素材/合成/调色 used to be reachable only from the 视图 menu, which read as a dead end next to
 * 剪辑/音频/交付（QA B12）；they are real pages with their own panels (PAGE_PROFILES), so they belong in the switch.
 * Canvas is its own mode (a creative board, not an editing structure), so it keeps its own switch.
 */
export const LAYOUT_STRUCTURES: readonly WorkspacePage[] = ['media', 'edit', 'composite', 'color', 'audio', 'deliver'];

export const isWorkspacePage = (value: unknown): value is WorkspacePage =>
  typeof value === 'string' && (WORKSPACE_PAGES as readonly string[]).includes(value);

/** A layout written before pages knew their own name: its geometry mode says which page it was. */
export const pageOfMode = (mode: WorkspaceBaseMode): WorkspacePage => mode === 'canvas' ? 'canvas' : 'edit';
export const pageOfLayout = (layout: { page?: WorkspacePage; mode?: WorkspaceBaseMode }): WorkspacePage =>
  layout.page ?? pageOfMode(layout.mode ?? 'edit');

export interface PageProfile {
  id: WorkspacePage;
  mode: WorkspaceBaseMode;
  allowedPanels: DockPanel[];
  defaultVisibility: Partial<Record<DockPanel, boolean>>;
  defaultTree: (layout: WorkspaceLayout, timelineHeight?: number) => DockNode;
  accent: string;
  agentRole: 'director' | 'editor' | 'audio' | 'delivery';
  /** All five pages are selectable in the one switcher; their own panels (mixer/scopes, export queue) are in place. */
  enabled: boolean;
}

const leaf = (panel: DockPanel): DockNode => ({ panel });
const split = (axis: 'x' | 'y', first: DockNode, second: DockNode, size: number, anchor: 'first' | 'second'): DockNode =>
  ({ axis, first, second, ratio: .5, size, anchor });

/** The default tree of every page: the original edit and canvas trees, unchanged; Audio adds its mixer and scopes, Deliver its queue. */
export function defaultDockTree(layout: WorkspaceLayout, timelineHeight = 320): DockNode {
  const base = editDockTree(layout, timelineHeight);
  if (layout.page === 'audio') {
    const withScopes = split('x', base, leaf('scopes'), layout.scopesWidth ?? 300, 'second');
    return split('y', withScopes, leaf('mixer'), layout.mixerHeight ?? 260, 'second');
  }
  if (layout.page === 'deliver') return split('x', base, leaf('exportQueue'), layout.exportQueueWidth ?? 340, 'second');
  /* M3-8: the scopes are an Edit panel as well (the Color workspace shows them beside the picture). Edit's own default
     layout keeps the leaf hidden — `layout.scopes` is false — so no panel of an existing layout moves. */
  if (layout.page === 'edit' || layout.page === 'media' || layout.page === 'color' || layout.page === 'composite') return split('x', base, leaf('scopes'), layout.scopesWidth ?? 320, 'second');
  return base;
}

function editDockTree(layout: WorkspaceLayout, timelineHeight = 320): DockNode {
  let node = leaf(layout.mode === 'canvas' ? 'canvas' : 'viewer');
  if (layout.mode === 'edit') {
    if (layout.inspectorSide === 'left') node = split('x', leaf('inspector'), node, layout.inspectorWidth, 'first');
    /* only Edit has layers: the audio page reads sounds, Deliver reads finished files */
    if (layout.page === 'edit' || layout.page === 'media' || layout.page === 'color' || layout.page === 'composite') {
      if (layout.layersSide === 'left') node = split('x', leaf('layers'), node, layout.layersWidth, 'first');
      if (layout.layersSide === 'right') node = split('x', node, leaf('layers'), layout.layersWidth, 'second');
    }
    if (layout.inspectorSide === 'right') node = split('x', node, leaf('inspector'), layout.inspectorWidth, 'second');
  }
  /* the library joins the picture's row before the timeline is placed, so the timeline runs the full width below
     library + picture + inspector — the shape every editor (DaVinci, Premiere, FCP) has, instead of a timeline that
     stops where the library begins */
  node = layout.libraryDock === 'bottom' ? split('y', node, leaf('library'), layout.libraryHeight, 'second') : layout.libraryDock === 'right' ? split('x', node, leaf('library'), layout.assetsWidth, 'second') : split('x', leaf('library'), node, layout.assetsWidth, 'first');
  if (layout.mode === 'edit') {
    node = layout.timelineEdge === 'top' ? split('y', leaf('timeline'), node, layout.timelineHeight ?? timelineHeight, 'first') : split('y', node, leaf('timeline'), layout.timelineHeight ?? timelineHeight, 'second');
  }
  /* the assistant is a column of its own, so it stays outside the timeline's width */
  return layout.chatSide === 'left' ? split('x', leaf('chat'), node, layout.chatWidth, 'first') : split('x', node, leaf('chat'), layout.chatWidth, 'second');
}

/* M3-8: the scopes joined Edit — the Color workspace shows them beside the picture. A tree written before that is read
   with the leaf added as a hidden one (readDockTree's `pad`), so every old layout still validates. */
const EDIT_PANELS: DockPanel[] = ['viewer', 'chat', 'library', 'layers', 'inspector', 'timeline', 'scopes'];
const AUDIO_PANELS: DockPanel[] = ['viewer', 'chat', 'library', 'inspector', 'timeline', 'mixer', 'scopes'];
const DELIVER_PANELS: DockPanel[] = ['viewer', 'chat', 'library', 'inspector', 'timeline', 'exportQueue'];

function editProfile(id:'media'|'color'|'composite'):PageProfile {
  return {
    id,mode:'edit',allowedPanels:EDIT_PANELS,
    defaultVisibility:{canvas:false,viewer:true,chat:false,library:id==='media',layers:id==='composite',
      inspector:id!=='media',timeline:id!=='media',scopes:id==='color'},
    defaultTree:defaultDockTree,accent:'var(--accent)',agentRole:'editor',enabled:true,
  };
}

export const PAGE_PROFILES: Record<WorkspacePage, PageProfile> = {
  media:editProfile('media'), composite:editProfile('composite'), color:editProfile('color'),
  canvas: {
    id: 'canvas', mode: 'canvas', allowedPanels: ['canvas', 'chat', 'library'],
    defaultVisibility: { canvas: true, viewer: false, chat: true, library: false, layers: false, inspector: false, timeline: false },
    defaultTree: defaultDockTree, accent: '#c9854b', agentRole: 'director', enabled: true,
  },
  edit: {
    id: 'edit', mode: 'edit', allowedPanels: EDIT_PANELS,
    defaultVisibility: { canvas: false, viewer: true, chat: true, library: false, layers: false, inspector: true, timeline: true },
    defaultTree: defaultDockTree, accent: '#4b83c9', agentRole: 'editor', enabled: true,
  },
  // Audio carries its mixer and scopes; Deliver its export queue. Each page's leaves are exactly what it allows.
  audio: {
    id: 'audio', mode: 'edit', allowedPanels: AUDIO_PANELS,
    defaultVisibility: { canvas: false, viewer: true, chat: true, library: true, layers: false, inspector: true, timeline: true, mixer: false, scopes: false },
    defaultTree: defaultDockTree, accent: '#4b9c6b', agentRole: 'audio', enabled: true,
  },
  deliver: {
    id: 'deliver', mode: 'edit', allowedPanels: DELIVER_PANELS,
    defaultVisibility: { canvas: false, viewer: true, chat: true, library: true, layers: false, inspector: false, timeline: true, exportQueue: true },
    defaultTree: defaultDockTree, accent: '#b08a4b', agentRole: 'delivery', enabled: true,
  },
};

export const pageProfile = (page: WorkspacePage): PageProfile => PAGE_PROFILES[page] ?? PAGE_PROFILES.edit;
