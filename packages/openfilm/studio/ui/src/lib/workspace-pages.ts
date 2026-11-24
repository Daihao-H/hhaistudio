/** The pages of the workspace: Canvas, Edit, Audio and Deliver. A page is a role, its base mode the geometry that
 * draws it. Both keep the original edit and canvas trees exactly, so old layouts never change shape. */
import type { DockNode, DockPanel } from './workspace-dock.ts';
import type { WorkspaceLayout } from './workspaces.ts';

export type WorkspacePage = 'canvas' | 'edit' | 'audio' | 'deliver';
export type WorkspaceBaseMode = 'edit' | 'canvas';
export type WorkspaceDensity = 'simple' | 'advanced';

export const WORKSPACE_PAGES: readonly WorkspacePage[] = ['canvas', 'edit', 'audio', 'deliver'];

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
  defaultDensity: WorkspaceDensity;
  accent: string;
  agentRole: 'director' | 'editor' | 'audio' | 'delivery';
  /** P0 ships the page foundation; Audio and Deliver are shown but not selectable until their panels land. */
  enabled: boolean;
}

const leaf = (panel: DockPanel): DockNode => ({ panel });
const split = (axis: 'x' | 'y', first: DockNode, second: DockNode, size: number, anchor: 'first' | 'second'): DockNode =>
  ({ axis, first, second, ratio: .5, size, anchor });

/** The default tree of every page: the original edit and canvas trees, unchanged; Audio adds its mixer at the foot. */
export function defaultDockTree(layout: WorkspaceLayout, timelineHeight = 200): DockNode {
  const base = editDockTree(layout, timelineHeight);
  return layout.page === 'audio' ? split('y', base, leaf('mixer'), layout.mixerHeight ?? 260, 'second') : base;
}

function editDockTree(layout: WorkspaceLayout, timelineHeight = 200): DockNode {
  let node = leaf(layout.mode === 'canvas' ? 'canvas' : 'viewer');
  if (layout.mode === 'edit') {
    if (layout.inspectorSide === 'left') node = split('x', leaf('inspector'), node, layout.inspectorWidth, 'first');
    /* the audio page has no layers panel: its pictures are the viewer's and its tracks the timeline's */
    if (layout.page !== 'audio') {
      if (layout.layersSide === 'left') node = split('x', leaf('layers'), node, layout.layersWidth, 'first');
      if (layout.layersSide === 'right') node = split('x', node, leaf('layers'), layout.layersWidth, 'second');
    }
    if (layout.inspectorSide === 'right') node = split('x', node, leaf('inspector'), layout.inspectorWidth, 'second');
    node = layout.timelineEdge === 'top' ? split('y', leaf('timeline'), node, layout.timelineHeight ?? timelineHeight, 'first') : split('y', node, leaf('timeline'), layout.timelineHeight ?? timelineHeight, 'second');
  }
  node = layout.libraryDock === 'bottom' ? split('y', node, leaf('library'), layout.libraryHeight, 'second') : layout.libraryDock === 'right' ? split('x', node, leaf('library'), layout.assetsWidth, 'second') : split('x', leaf('library'), node, layout.assetsWidth, 'first');
  return layout.chatSide === 'left' ? split('x', leaf('chat'), node, layout.chatWidth, 'first') : split('x', node, leaf('chat'), layout.chatWidth, 'second');
}

const EDIT_PANELS: DockPanel[] = ['viewer', 'chat', 'library', 'layers', 'inspector', 'timeline'];
const AUDIO_PANELS: DockPanel[] = ['viewer', 'chat', 'library', 'inspector', 'timeline', 'mixer'];

export const PAGE_PROFILES: Record<WorkspacePage, PageProfile> = {
  canvas: {
    id: 'canvas', mode: 'canvas', allowedPanels: ['canvas', 'chat', 'library'],
    defaultVisibility: { canvas: true, viewer: false, chat: true, library: false, layers: false, inspector: false, timeline: false },
    defaultTree: defaultDockTree, defaultDensity: 'advanced', accent: '#c9854b', agentRole: 'director', enabled: true,
  },
  edit: {
    id: 'edit', mode: 'edit', allowedPanels: EDIT_PANELS,
    defaultVisibility: { canvas: false, viewer: true, chat: true, library: false, layers: false, inspector: true, timeline: true },
    defaultTree: defaultDockTree, defaultDensity: 'advanced', accent: '#4b83c9', agentRole: 'editor', enabled: true,
  },
  // Audio lands in P1 with its mixer; Scopes joins with P2. Deliver keeps the edit panels until its queue arrives.
  audio: {
    id: 'audio', mode: 'edit', allowedPanels: AUDIO_PANELS,
    defaultVisibility: { canvas: false, viewer: true, chat: true, library: true, layers: false, inspector: true, timeline: true, mixer: true, scopes: false },
    defaultTree: defaultDockTree, defaultDensity: 'advanced', accent: '#4b9c6b', agentRole: 'audio', enabled: true,
  },
  deliver: {
    id: 'deliver', mode: 'edit', allowedPanels: EDIT_PANELS,
    defaultVisibility: { canvas: false, viewer: true, chat: true, library: true, layers: false, inspector: false, timeline: true },
    defaultTree: defaultDockTree, defaultDensity: 'advanced', accent: '#b08a4b', agentRole: 'delivery', enabled: false,
  },
};

export const pageProfile = (page: WorkspacePage): PageProfile => PAGE_PROFILES[page] ?? PAGE_PROFILES.edit;
