/**
 * The seven workspace presets, applied to the dock tree Studio already draws.
 *
 * M0-3 left the panel registry and the preset data pure; M2-5 connects them to `WorkspaceLayout` without a second
 * registry. A preset names the panels it shows; the dock tree still holds every panel its page allows, the missing
 * ones as hidden leaves, so `readDockTree`, `dockFrames` and layout editing keep working unchanged.
 *
 * Every preset is checked first: an unregistered panel, a panel the preset or the page does not allow, a duplicated
 * leaf or a broken ratio is an error, never a silently dropped panel.
 */
import {
  createPanelRegistry,
  defaultPanelDescriptors,
  validatePresetTree,
  type PresetDockNode,
  type WorkspacePresetId,
} from '../panels/registry.ts';
import { WORKSPACE_PRESETS, presetOf, type WorkspacePreset } from './presets.ts';
import { dockPanels, panelFlag, type DockNode, type DockPanel } from '../workspace-dock.ts';
import { WORKSPACE_PAGES, pageProfile, type WorkspacePage } from '../workspace-pages.ts';
import { defaultWorkspace, readWorkspaceLayout, type WorkspaceLayout } from '../workspaces.ts';

/** The one registry the UI reads. Descriptors already know which presets may show each panel. */
export const PANEL_REGISTRY = createPanelRegistry(defaultPanelDescriptors());

/** The panels a preset actually shows, in tree order. */
export function presetPanels(tree: PresetDockNode): DockPanel[] {
  const out: DockPanel[] = [];
  const walk = (node: PresetDockNode): void => {
    if ('panel' in node) { out.push(node.panel); return; }
    walk(node.first);
    walk(node.second);
  };
  walk(tree);
  return out;
}

/** A preset is usable only when its visible leaves are registered, in its own allow-list and on its page. */
export function presetProblems(preset: WorkspacePreset, registry = PANEL_REGISTRY): string[] {
  const problems = validatePresetTree(preset.tree, registry, preset.id);
  if (!(WORKSPACE_PAGES as readonly string[]).includes(preset.basePage)) {
    problems.push(`unknown page: ${String(preset.basePage)}`);
    return problems;
  }
  const pagePanels = new Set(dockPanels(preset.basePage));
  for (const panel of presetPanels(preset.tree)) {
    if (!pagePanels.has(panel)) problems.push(`panel ${panel} is not allowed on page ${preset.basePage}`);
  }
  return problems;
}

/** Reject a broken preset with a sentence that names the preset and every problem. */
export function assertPreset(preset: WorkspacePreset, registry = PANEL_REGISTRY): void {
  const problems = presetProblems(preset, registry);
  if (problems.length) throw new Error(`workspace preset ${preset.id}: ${problems.join('; ')}`);
}

const dockNode = (node: PresetDockNode): DockNode => 'panel' in node
  ? { panel: node.panel }
  : { axis: node.axis, ratio: node.ratio, first: dockNode(node.first), second: dockNode(node.second) };

/**
 * The preset's visible tree, padded with the page's other panels as hidden leaves. Hidden leaves take no room in
 * `dockFrames`, so what the person sees is exactly the preset; reopening a panel later still has its old place.
 */
export function presetDockTree(preset: WorkspacePreset): DockNode {
  assertPreset(preset);
  const visible = new Set(presetPanels(preset.tree));
  let tree = dockNode(preset.tree);
  for (const panel of dockPanels(preset.basePage)) {
    if (visible.has(panel)) continue;
    tree = { axis: 'x', ratio: .5, first: tree, second: { panel } };
  }
  return tree;
}

/** The registry's preferred sizes for the panels a preset shows, as the fields WorkspaceLayout keeps. */
const SIZE_FIELDS: Partial<Record<DockPanel, keyof WorkspaceLayout>> = {
  library: 'assetsWidth',
  layers: 'layersWidth',
  inspector: 'inspectorWidth',
  timeline: 'timelineHeight',
  mixer: 'mixerHeight',
  scopes: 'scopesWidth',
  exportQueue: 'exportQueueWidth',
  chat: 'chatWidth',
};

const WIDTH_FIELDS = new Set<keyof WorkspaceLayout>([
  'assetsWidth', 'layersWidth', 'inspectorWidth', 'scopesWidth', 'exportQueueWidth', 'chatWidth',
]);
const HEIGHT_FIELDS = new Set<keyof WorkspaceLayout>(['timelineHeight', 'mixerHeight', 'libraryHeight']);

/** Build the layout a preset switches to. Only workspace preferences change; nothing in the film is written. */
export function layoutFromPreset(id: WorkspacePresetId): WorkspaceLayout {
  const preset = presetOf(id);
  assertPreset(preset);
  const page = preset.basePage;
  const visible = new Set(presetPanels(preset.tree));
  const layout: WorkspaceLayout = {
    ...defaultWorkspace(page),
    page,
    mode: pageProfile(page).mode,
    tree: presetDockTree(preset),
  };
  for (const panel of dockPanels(page)) {
    const flag = panelFlag(panel);
    if (flag) layout[flag] = visible.has(panel);
  }
  layout.stage = visible.has('viewer') || visible.has('canvas');
  if (visible.has('library')) layout.libraryDock = 'right';
  for (const panel of presetPanels(preset.tree)) {
    const field = SIZE_FIELDS[panel];
    const size = PANEL_REGISTRY.get(panel)?.defaultSize;
    if (!field || !size) continue;
    const value = WIDTH_FIELDS.has(field) ? size.width : HEIGHT_FIELDS.has(field) ? size.height : undefined;
    if (value != null) (layout as unknown as Record<string, number>)[field] = value;
  }
  const read = readWorkspaceLayout(layout);
  if (!read) throw new Error(`workspace preset ${id}: it produced an invalid layout`);
  return read;
}

/** The old layout of a page: the reset button keeps restoring this, one page at a time. */
export const legacyLayout = (page: WorkspacePage): WorkspaceLayout => defaultWorkspace(page);

/** All seven preset ids in toolbar order. */
export const PRESET_IDS: readonly WorkspacePresetId[] = WORKSPACE_PRESETS.map((preset) => preset.id);
