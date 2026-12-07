/**
 * The seven workspace presets (plan M2-5, data only in M0): Assembly, Editing, Effects, Audio, Color, Graphics and
 * Deliver. Each is a label, the existing page it belongs to, and a plain dock tree the UI can validate and apply.
 *
 * The path lives under `lib/workspace` instead of `src/workspace` because this UI keeps all pure workspace logic in
 * `lib`; the module stays DOM-free, so the location does not change the contract.
 */
import type { WorkspacePage } from '../workspace-pages.ts';
import type { DockPanel } from '../workspace-dock.ts';
import type { PresetDockNode, WorkspacePresetId } from '../panels/registry.ts';

export interface WorkspacePreset {
  id: WorkspacePresetId;
  labelKey: string;
  basePage: WorkspacePage;
  tree: PresetDockNode;
}

const panel = (id: DockPanel): PresetDockNode => ({ panel: id });
const split = (axis: 'x' | 'y', ratio: number, first: PresetDockNode, second: PresetDockNode): PresetDockNode => ({
  axis,
  ratio,
  first,
  second,
});

export const WORKSPACE_PRESETS: readonly WorkspacePreset[] = [
  {
    id: 'assembly',
    labelKey: 'workspace.preset.assembly',
    basePage: 'edit',
    tree: split('x', 0.7, split('y', 0.55, panel('viewer'), panel('timeline')), panel('library')),
  },
  {
    id: 'editing',
    labelKey: 'workspace.preset.editing',
    basePage: 'edit',
    tree: split(
      'x',
      0.72,
      split('y', 0.62, panel('viewer'), panel('timeline')),
      split('y', 0.5, panel('inspector'), panel('library')),
    ),
  },
  {
    id: 'effects',
    labelKey: 'workspace.preset.effects',
    basePage: 'edit',
    /* the scopes are the Color workspace's; Effects keeps its second slot on the inspector and the library */
    tree: split('x', 0.68, panel('viewer'), split('y', 0.55, panel('inspector'), panel('library'))),
  },
  {
    id: 'audio',
    labelKey: 'workspace.preset.audio',
    basePage: 'audio',
    tree: split(
      'x',
      0.68,
      split('y', 0.5, panel('viewer'), panel('mixer')),
      split('y', 0.55, panel('timeline'), panel('inspector')),
    ),
  },
  {
    id: 'color',
    labelKey: 'workspace.preset.color',
    basePage: 'edit',
    /* M3-8: the scopes beside the picture, the grade in the inspector below them, the library under it */
    tree: split('x', 0.62, panel('viewer'), split('y', 0.55, panel('scopes'), split('y', 0.6, panel('inspector'), panel('library')))),
  },
  {
    id: 'graphics',
    labelKey: 'workspace.preset.graphics',
    basePage: 'edit',
    tree: split('x', 0.7, panel('viewer'), split('y', 0.55, panel('layers'), panel('inspector'))),
  },
  {
    id: 'deliver',
    labelKey: 'workspace.preset.deliver',
    basePage: 'deliver',
    tree: split('x', 0.7, split('y', 0.58, panel('viewer'), panel('exportQueue')), panel('inspector')),
  },
];

export function presetOf(id: WorkspacePresetId): WorkspacePreset {
  const preset = WORKSPACE_PRESETS.find((candidate) => candidate.id === id);
  if (!preset) throw new Error(`unknown workspace preset: ${id}`);
  return preset;
}
