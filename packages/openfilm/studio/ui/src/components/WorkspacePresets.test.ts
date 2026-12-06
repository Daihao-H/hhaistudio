import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { zhCN } from '../i18n/zh-CN.ts';
import { WORKSPACE_PRESET_IDS } from '../lib/panels/registry.ts';

const menu = readFileSync(new URL('./ProjectLayoutMenu.tsx', import.meta.url), 'utf8');
const view = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const apply = readFileSync(new URL('../lib/workspace/preset-layout.ts', import.meta.url), 'utf8');
const hooks = readFileSync(new URL('../lib/use-workspaces.ts', import.meta.url), 'utf8');
const presets = readFileSync(new URL('../lib/workspace/presets.ts', import.meta.url), 'utf8');

test('the layout menu shows all seven workspace presets with a stable hook', () => {
  assert.match(menu, /data-workspace-presets=""/);
  assert.match(menu, /data-workspace-preset=\{id\}/);
  assert.match(menu, /PRESET_IDS\.map\(\(id\) => \(\{ id, layout: layoutFromPreset\(id\) \}\)\)/);
  assert.match(menu, /onClick=\{\(\) => onApplyPreset\(id\)\}/);
  assert.match(menu, /t\(`workspace\.preset\.\$\{id\}`\)/);
  assert.match(menu, /aria-pressed=\{sameWorkspace\(value, layout, hasChat\)\}/);
  for (const id of WORKSPACE_PRESET_IDS) assert.ok(menu.includes(`'${id}'`) || presets.includes(`id: '${id}'`), `the ${id} preset`);
});

test('the old structures, per-page presets and legacy reset button are still in the menu', () => {
  assert.match(menu, /LAYOUT_STRUCTURES\.map\(/);
  assert.match(menu, /workspacePresets\(value\.page\)\.map\(/);
  assert.match(menu, /data-layout-reset-legacy=""/);
  assert.match(menu, /onReset/);
});

test('ProjectView applies a preset to its own page and reports a rejected one', () => {
  assert.match(view, /onApplyPreset=\{applyPreset\}/);
  assert.match(view, /const layout = layoutFromPreset\(id\)/);
  assert.match(view, /commitWorkspace\(\{ \.\.\.layout, page: preset\.basePage \}\)/);
  assert.match(view, /if \(preset\.basePage === workspacePage\) applyHostWorkspace\(layout\);/);
  assert.match(view, /else showPage\(preset\.basePage\)/);
  assert.match(view, /t\('layout\.presetRejected'\)/);
  const start = view.indexOf('const applyPreset = React.useCallback');
  const block = view.slice(start, view.indexOf('const beginLayoutEdit', start));
  assert.ok(start > 0 && block.length > 100, 'the preset handler is present');
  assert.doesNotMatch(block, /onEditOps|onCommit|onSplit/, 'a preset never writes film data');
});

test('the existing workspace key is the one that persists preset switches', () => {
  assert.match(hooks, /CURRENT_WORKSPACE_KEY/);
  assert.match(hooks, /JSON\.stringify\(\{ version: 3, \.\.\.profiles \}\)/);
  assert.match(hooks, /readWorkspaceProfiles/);
});

test('validation throws instead of dropping an invalid panel', () => {
  assert.match(apply, /validatePresetTree\(preset\.tree, registry, preset\.id\)/);
  assert.match(apply, /if \(!pagePanels\.has\(panel\)\) problems\.push/);
  assert.match(apply, /throw new Error\(`workspace preset \$\{preset\.id\}: \$\{problems\.join\('; '\)\}`\)/);
  assert.match(apply, /readDockTree/);
  assert.doesNotMatch(apply, /localStorage|document|React/, 'the preset logic stays pure');
});

test('the M0-3 preset data and registry are reused, not replaced', () => {
  assert.match(menu, /from '@\/lib\/workspace\/preset-layout'/);
  assert.match(apply, /from '\.\.\/panels\/registry\.ts'/);
  assert.match(apply, /from '\.\/presets\.ts'/);
  assert.match(presets, /export const WORKSPACE_PRESETS/);
  assert.doesNotMatch(apply, /createPanelRegistry\(defaultPanelDescriptors\(\)\)\s*,\s*\[\]/);
});

test('all five languages name the seven presets and the rejection notice', () => {
  for (const words of [en, zhCN, es, ja, ko]) {
    const workspace = (words as unknown as { workspace: { preset: Record<string, string> } }).workspace;
    const layout = (words as unknown as { layout: Record<string, string> }).layout;
    for (const id of WORKSPACE_PRESET_IDS) assert.ok(workspace.preset[id]?.trim(), `${id}`);
    assert.ok(layout.workspacePresets.trim(), 'workspacePresets');
    assert.ok(layout.presetRejected.trim(), 'presetRejected');
  }
});
