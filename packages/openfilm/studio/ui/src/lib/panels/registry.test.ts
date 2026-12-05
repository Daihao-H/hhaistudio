import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSPACE_PRESET_IDS,
  createPanelRegistry,
  defaultPanelDescriptors,
  validatePresetTree,
  type PanelDescriptor,
} from './registry.ts';
import { WORKSPACE_PRESETS, presetOf } from '../workspace/presets.ts';
import { WORKSPACE_PAGES } from '../workspace-pages.ts';

test('the registry accepts a new panel and finds it by id and preset', () => {
  const registry = createPanelRegistry();
  assert.equal(registry.get('scopes'), undefined);
  registry.register({
    id: 'scopes',
    titleKey: 'panel.scopes',
    allowedPresets: ['color', 'effects'],
    defaultSize: { height: 220 },
  });
  assert.equal(registry.get('scopes')?.titleKey, 'panel.scopes');
  assert.deepEqual(registry.forPreset('color').map((panel) => panel.id), ['scopes']);
  assert.deepEqual(registry.forPreset('audio'), []);
});

test('a duplicate panel id is refused', () => {
  const registry = createPanelRegistry();
  const descriptor: PanelDescriptor = { id: 'viewer', titleKey: 'panel.viewer', allowedPresets: ['editing'] };
  registry.register(descriptor);
  assert.throws(() => registry.register(descriptor), /already registered/);
});

test('a descriptor must name a known preset, a title and positive sizes', () => {
  const registry = createPanelRegistry();
  assert.throws(
    () => registry.register({ id: 'viewer', titleKey: '', allowedPresets: ['editing'] }),
    /title key/,
  );
  assert.throws(
    () => registry.register({ id: 'viewer', titleKey: 'panel.viewer', allowedPresets: [] }),
    /at least one preset/,
  );
  assert.throws(
    () => registry.register({ id: 'viewer', titleKey: 'panel.viewer', allowedPresets: ['nope' as never] }),
    /unknown preset/,
  );
  assert.throws(
    () => registry.register({ id: 'viewer', titleKey: 'panel.viewer', allowedPresets: ['editing'], minSize: { width: 0 } }),
    /positive number/,
  );
});

test('every default panel is allowed in every preset', () => {
  const registry = createPanelRegistry(defaultPanelDescriptors());
  assert.equal(registry.list().length, 9);
  for (const preset of WORKSPACE_PRESET_IDS) {
    assert.equal(registry.forPreset(preset).length, 9, preset);
  }
});

test('the seven workspace presets are unique and validate against the default registry', () => {
  const registry = createPanelRegistry(defaultPanelDescriptors());
  assert.equal(WORKSPACE_PRESETS.length, 7);
  assert.deepEqual(WORKSPACE_PRESETS.map((preset) => preset.id), [...WORKSPACE_PRESET_IDS]);
  const labels = new Set(WORKSPACE_PRESETS.map((preset) => preset.labelKey));
  assert.equal(labels.size, 7);
  for (const preset of WORKSPACE_PRESETS) {
    assert.deepEqual(validatePresetTree(preset.tree, registry, preset.id), [], preset.id);
    assert.equal(presetOf(preset.id).tree, preset.tree);
  }
});

test('a preset tree reports an unregistered panel, a foreign panel and a broken ratio', () => {
  const registry = createPanelRegistry(defaultPanelDescriptors().filter((panel) => panel.id !== 'mixer'));
  assert.deepEqual(validatePresetTree({ panel: 'ghost' as never }, registry, 'editing'), [
    'panel is not registered: ghost',
    'a preset needs at least one panel',
  ]);
  registry.register({ id: 'mixer', titleKey: 'panel.mixer', allowedPresets: ['audio'] });
  const problems = validatePresetTree(
    { axis: 'x', ratio: 1.4, first: { panel: 'mixer' }, second: { panel: 'mixer' } },
    registry,
    'editing',
  );
  assert.ok(problems.some((problem) => problem.includes('not allowed in editing')));
  assert.ok(problems.some((problem) => problem.includes('appears twice')));
  assert.ok(problems.some((problem) => problem.includes('out of range')));
});

test('the legacy four pages still exist and every preset belongs to one of them', () => {
  assert.deepEqual([...WORKSPACE_PAGES], ['canvas', 'edit', 'audio', 'deliver']);
  for (const preset of WORKSPACE_PRESETS) {
    assert.ok((WORKSPACE_PAGES as readonly string[]).includes(preset.basePage), preset.id);
  }
});
