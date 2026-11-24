import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * E-11 wiring: preset writes must be edits (undo, the server and the AST step all see them), while applying is a chain
 * commit. Behaviour of the pure functions is in lib/effects/presets.test.ts; this asserts the state bridge itself does
 * not take a shortcut. It is deliberately a source check: a hook needs a renderer, and the thing that must not change
 * is which call the action goes through.
 */
const source = readFileSync(new URL('./use-film.ts', import.meta.url), 'utf8');
const between = (from: string, to: string): string => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `${from} is in use-film.ts`);
  const end = source.indexOf(to, start);
  assert.ok(end > start, `${to} follows ${from}`);
  return source.slice(start, end);
};

test('saving, deleting and renaming presets go through edit([{ op: \'fxPresets\' }])', () => {
  const commit = between('const commitPresets = useCallback', 'const savePreset = useCallback');
  assert.match(commit, /^\s*void edit\(\[\{ op: 'fxPresets', presets \}\], label\);/m);
  for (const [action, next] of [
    ['const savePreset = useCallback', 'const applyPreset = useCallback'],
    ['const deletePreset = useCallback', 'const renamePreset = useCallback'],
    ['const renamePreset = useCallback', 'const commitFixed = useCallback'],
  ]) {
    assert.match(between(action, next), /commitPresets\(next, 'effects\.preset\.step/);
  }
});

test('applying a preset commits the merged chain, and reading presets comes from the film', () => {
  const apply = between('const applyPreset = useCallback', 'const deletePreset = useCallback');
  assert.match(apply, /applyFxPreset\(getChain\(loc\), preset, \{ version: presets\.version \}\)/);
  assert.match(apply, /commitChain\(loc, result\.chain, 'effects\.preset\.stepApply'\)/);
  /* the preview bypass is not used to write a preset */
  assert.doesNotMatch(apply, /edit\(|previewFx/);
  assert.match(between('const getPresets = useCallback', 'const commitPresets = useCallback'),
    /readPresets\(ref\.current\?\.value\.fxPresets\)/);
});
