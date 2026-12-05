/**
 * Panel descriptors and a registry (plan M0-3). Existing panels keep their ids and live in the dock tree as before;
 * this wraps them with the data a workspace preset needs — allowed presets, preferred and minimum sizes — without
 * touching the dock algorithm.
 *
 * Pure data and functions: no DOM, no React, no persistence.
 */
import type { DockPanel } from '../workspace-dock.ts';

export type WorkspacePresetId =
  | 'assembly'
  | 'editing'
  | 'effects'
  | 'audio'
  | 'color'
  | 'graphics'
  | 'deliver';

export const WORKSPACE_PRESET_IDS: readonly WorkspacePresetId[] = [
  'assembly',
  'editing',
  'effects',
  'audio',
  'color',
  'graphics',
  'deliver',
];

export interface PanelSize {
  width: number;
  height: number;
}

export interface PanelDescriptor {
  id: DockPanel;
  /** An i18n key, never display text. */
  titleKey: string;
  /** The workspace presets that may show this panel. */
  allowedPresets: readonly WorkspacePresetId[];
  defaultSize?: Partial<PanelSize>;
  minSize?: Partial<PanelSize>;
}

/** A preset's dock tree, as plain data; the UI maps it onto DockNode when it applies the preset. */
export type PresetDockNode =
  | { panel: DockPanel }
  | { axis: 'x' | 'y'; ratio: number; first: PresetDockNode; second: PresetDockNode };

export interface PanelRegistry {
  register(descriptor: PanelDescriptor): void;
  registerMany(descriptors: readonly PanelDescriptor[]): void;
  get(id: DockPanel): PanelDescriptor | undefined;
  list(): PanelDescriptor[];
  forPreset(preset: WorkspacePresetId): PanelDescriptor[];
}

const isPresetId = (value: unknown): value is WorkspacePresetId =>
  typeof value === 'string' && (WORKSPACE_PRESET_IDS as readonly string[]).includes(value);

function assertSize(size: Partial<PanelSize> | undefined, field: string): void {
  if (!size) return;
  for (const [key, value] of Object.entries(size)) {
    if (!Number.isFinite(value) || (value as number) <= 0) {
      throw new Error(`panel ${field}.${key} must be a positive number`);
    }
  }
}

function check(descriptor: PanelDescriptor): void {
  if (!descriptor.id) throw new Error('a panel descriptor needs an id');
  if (!descriptor.titleKey) throw new Error(`panel ${descriptor.id} needs a title key`);
  if (!descriptor.allowedPresets.length) {
    throw new Error(`panel ${descriptor.id} must be allowed in at least one preset`);
  }
  for (const preset of descriptor.allowedPresets) {
    if (!isPresetId(preset)) throw new Error(`panel ${descriptor.id} names an unknown preset: ${String(preset)}`);
  }
  assertSize(descriptor.defaultSize, 'defaultSize');
  assertSize(descriptor.minSize, 'minSize');
}

export function createPanelRegistry(initial: readonly PanelDescriptor[] = []): PanelRegistry {
  const panels = new Map<DockPanel, PanelDescriptor>();
  const registry: PanelRegistry = {
    register(descriptor) {
      check(descriptor);
      if (panels.has(descriptor.id)) throw new Error(`panel already registered: ${descriptor.id}`);
      panels.set(descriptor.id, {
        ...descriptor,
        allowedPresets: [...descriptor.allowedPresets],
        defaultSize: descriptor.defaultSize ? { ...descriptor.defaultSize } : undefined,
        minSize: descriptor.minSize ? { ...descriptor.minSize } : undefined,
      });
    },
    registerMany(descriptors) {
      for (const descriptor of descriptors) registry.register(descriptor);
    },
    get(id) {
      return panels.get(id);
    },
    list() {
      return [...panels.values()];
    },
    forPreset(preset) {
      return [...panels.values()].filter((descriptor) => descriptor.allowedPresets.includes(preset));
    },
  };
  registry.registerMany(initial);
  return registry;
}

/** Every reason a preset tree is not usable; empty means valid. */
export function validatePresetTree(
  tree: PresetDockNode,
  registry: PanelRegistry,
  preset: WorkspacePresetId,
): string[] {
  const problems: string[] = [];
  const seen = new Set<DockPanel>();
  const walk = (node: PresetDockNode): void => {
    if ('panel' in node) {
      const descriptor = registry.get(node.panel);
      if (!descriptor) {
        problems.push(`panel is not registered: ${node.panel}`);
        return;
      }
      if (!descriptor.allowedPresets.includes(preset)) {
        problems.push(`panel is not allowed in ${preset}: ${node.panel}`);
      }
      if (seen.has(node.panel)) problems.push(`panel appears twice: ${node.panel}`);
      seen.add(node.panel);
      return;
    }
    if (!Number.isFinite(node.ratio) || node.ratio <= 0 || node.ratio >= 1) {
      problems.push(`split ratio is out of range: ${String(node.ratio)}`);
    }
    walk(node.first);
    walk(node.second);
  };
  walk(tree);
  if (!seen.size) problems.push('a preset needs at least one panel');
  return problems;
}

/** The panels the UI has today, each allowed in every preset until a preset narrows it. */
export function defaultPanelDescriptors(): PanelDescriptor[] {
  const all = [...WORKSPACE_PRESET_IDS];
  return [
    { id: 'viewer', titleKey: 'panel.viewer', allowedPresets: all, defaultSize: { width: 720, height: 405 } },
    { id: 'canvas', titleKey: 'panel.canvas', allowedPresets: all, defaultSize: { width: 720, height: 405 } },
    { id: 'library', titleKey: 'panel.library', allowedPresets: all, defaultSize: { width: 300 }, minSize: { width: 180 } },
    { id: 'layers', titleKey: 'panel.layers', allowedPresets: all, defaultSize: { width: 260, height: 200 } },
    { id: 'inspector', titleKey: 'panel.inspector', allowedPresets: all, defaultSize: { width: 320 }, minSize: { width: 220 } },
    { id: 'timeline', titleKey: 'panel.timeline', allowedPresets: all, defaultSize: { height: 220 }, minSize: { height: 120 } },
    { id: 'mixer', titleKey: 'panel.mixer', allowedPresets: all, defaultSize: { height: 180 } },
    { id: 'scopes', titleKey: 'panel.scopes', allowedPresets: all, defaultSize: { height: 220 } },
    { id: 'exportQueue', titleKey: 'panel.exportQueue', allowedPresets: all, defaultSize: { width: 320, height: 240 } },
  ];
}
