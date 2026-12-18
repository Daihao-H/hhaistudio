import test from 'node:test';
import assert from 'node:assert/strict';
import { WORKSPACE_PRESET_IDS, createPanelRegistry, defaultPanelDescriptors } from '../panels/registry.ts';
import { WORKSPACE_PRESETS, presetOf } from './presets.ts';
import {
  PANEL_REGISTRY,
  PRESET_IDS,
  assertPreset,
  layoutFromPreset,
  legacyLayout,
  presetDockTree,
  presetPanels,
  presetProblems,
} from './preset-layout.ts';
import { dockPanels, panelFlag, readDockTree } from '../workspace-dock.ts';
import { WORKSPACE_PAGES } from '../workspace-pages.ts';
import { CURRENT_WORKSPACE_KEY, defaultWorkspace, readWorkspaceLayout, readWorkspaceProfiles, type WorkspaceProfiles } from '../workspaces.ts';

const storage = (entries: Record<string, string>) => ({ getItem: (key: string) => entries[key] ?? null });

test('the seven presets reuse the M0-3 ids and registry, without a second table', () => {
  assert.deepEqual([...PRESET_IDS], [...WORKSPACE_PRESET_IDS]);
  assert.deepEqual(PRESET_IDS, WORKSPACE_PRESETS.map((preset) => preset.id));
  assert.equal(PANEL_REGISTRY.list().length, createPanelRegistry(defaultPanelDescriptors()).list().length);
  for (const id of PRESET_IDS) assert.equal(presetOf(id).id, id);
});

test('every preset is valid and its dock tree holds every panel its page allows, once', () => {
  for (const preset of WORKSPACE_PRESETS) {
    assert.deepEqual(presetProblems(preset), [], preset.id);
    assert.doesNotThrow(() => assertPreset(preset));
    const tree = presetDockTree(preset);
    const leaves = JSON.stringify(tree).match(/"panel":"[a-zA-Z]+"/g)?.map((s) => s.slice(9, -1)) ?? [];
    assert.deepEqual([...leaves].sort(), [...dockPanels(preset.basePage)].sort(), preset.id);
    assert.ok(readDockTree(tree, preset.basePage), `${preset.id}: the existing dock reader accepts the tree`);
  }
});

test('a preset builds a layout on its own page, showing only its own panels', () => {
  for (const preset of WORKSPACE_PRESETS) {
    const layout = layoutFromPreset(preset.id);
    assert.equal(layout.page, preset.basePage, preset.id);
    assert.equal(layout.mode, preset.basePage === 'canvas' ? 'canvas' : 'edit');
    assert.ok(layout.tree, `${preset.id}: a dock tree`);
    const shown = new Set(presetPanels(preset.tree));
    for (const panel of dockPanels(preset.basePage)) {
      const flag = panelFlag(panel);
      if (flag) assert.equal(layout[flag], shown.has(panel), `${preset.id}: ${panel}`);
    }
    assert.equal(layout.stage, shown.has('viewer') || shown.has('canvas'));
    if (shown.has('library')) assert.equal(layout.libraryDock, 'right');
  }
});

test('a preset writes workspace preferences only — no film field is part of the layout', () => {
  for (const id of PRESET_IDS) {
    const layout = layoutFromPreset(id);
    assert.deepEqual(
      Object.keys(layout).sort(),
      Object.keys(defaultWorkspace(layout.page)).sort(),
      `${id}: the same WorkspaceLayout shape`,
    );
    assert.ok(readWorkspaceLayout(layout), `${id}: the layout survives the existing reader`);
  }
});

test('an unknown panel is rejected with a named error, not dropped', () => {
  const preset = { ...presetOf('editing'), tree: { panel: 'ghost' as never } };
  assert.throws(() => assertPreset(preset), /workspace preset editing:.*not registered: ghost/);
});

test('a panel outside the preset page is rejected even when the registry allows it', () => {
  const preset = {
    ...presetOf('editing'),
    tree: { axis: 'x' as const, ratio: .5, first: { panel: 'viewer' as const }, second: { panel: 'mixer' as const } },
  };
  const problems = presetProblems(preset);
  assert.ok(problems.some((problem) => problem.includes('not allowed on page edit')), problems.join('; '));
  assert.throws(() => assertPreset(preset), /not allowed on page edit/);
});

test('M3-8: the Color workspace shows the scopes beside the picture, and its layout opens them', () => {
  const color = presetOf('color');
  assert.equal(color.basePage, 'edit');
  assert.ok(presetPanels(color.tree).includes('scopes'), 'the scopes are part of the Color tree');
  assert.deepEqual(presetProblems(color), []);
  const layout = layoutFromPreset('color');
  assert.equal(layout.page, 'edit');
  assert.equal(layout.scopes, true, 'the Color workspace opens the scopes panel');
  assert.equal(layout.inspector, true, 'the grade is edited in the inspector');
  assert.ok(layout.tree && readDockTree(layout.tree, 'edit'), 'its tree is a valid Edit tree');
});

test('a duplicated panel and a broken ratio are rejected', () => {
  const duplicate = {
    ...presetOf('editing'),
    tree: { axis: 'x' as const, ratio: .5, first: { panel: 'viewer' as const }, second: { panel: 'viewer' as const } },
  };
  assert.throws(() => assertPreset(duplicate), /appears twice/);
  const broken = {
    ...presetOf('editing'),
    tree: { axis: 'x' as const, ratio: 1.4, first: { panel: 'viewer' as const }, second: { panel: 'inspector' as const } },
  };
  assert.throws(() => assertPreset(broken), /out of range/);
});

test('preset switches and the legacy layout round-trip through the existing workspace key', () => {
  const profiles = Object.fromEntries(WORKSPACE_PAGES.map((page) => [page, defaultWorkspace(page)])) as WorkspaceProfiles;
  for (const id of PRESET_IDS) {
    const layout = layoutFromPreset(id);
    profiles[layout.page] = layout;
    const raw = JSON.stringify({ version: 3, ...profiles });
    const read = readWorkspaceProfiles(storage({ [CURRENT_WORKSPACE_KEY]: raw }));
    assert.deepEqual(read[layout.page], layout, `${id}: a refresh keeps the preset`);
    assert.deepEqual(read.canvas, defaultWorkspace('canvas'), `${id}: other pages are untouched`);
  }
});

test('the reset keeps restoring the old layout, and new editing pages and legacy pages stay selectable', () => {
  assert.deepEqual([...WORKSPACE_PAGES], ['media', 'edit', 'composite', 'color', 'audio', 'deliver', 'canvas', 'ai']);
  for (const page of WORKSPACE_PAGES) assert.deepEqual(legacyLayout(page), defaultWorkspace(page));
  for (const id of PRESET_IDS) assert.ok(WORKSPACE_PAGES.includes(layoutFromPreset(id).page));
});
