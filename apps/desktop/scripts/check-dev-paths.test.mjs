// @ts-check
/**
 * E3-f's build gate (scripts/check-dev-paths.mjs): a development computer's path fails the build unless it is a
 * registered fallback, and a released package with none passes.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditDevPaths, devPathsIn } from './check-dev-paths.mjs';

test('E3-f: an unregistered development path is refused', () => {
  const found = devPathsIn("const roots = ['F:\\\\HHMXK\\\\ACE-Step\\\\ace.gguf'];");
  assert.equal(found.length, 1);
  assert.match(found[0].path, /^F:\\HHMXK/);
});

test('E3-f: the registered fallbacks pass, and a model addressed absolutely does not', () => {
  assert.deepEqual(devPathsIn("export const DEFAULT_MODEL_ROOT = 'F:\\\\HHMXK';"), []);
  assert.deepEqual(devPathsIn("['F:\\\\HHAiAudio\\\\deps\\\\audio.cpp']"), []);
  assert.deepEqual(devPathsIn("['F:\\\\HHMXK\\\\HHMX\\\\TTS\\\\IndexTTS2.0_v4']"), []);
  assert.deepEqual(devPathsIn("['F:\\\\HHMXK\\\\HHMX\\\\TTS\\\\BreezeTTS2_V3']"), []);
  assert.equal(devPathsIn("const weights = 'F:\\\\HHMXK\\\\ACE-Step\\\\ace.gguf';").length, 1);
});

test('E3-f: a folder without Windows paths has nothing to report', () => {
  assert.deepEqual(devPathsIn("join(resources, 'app.asar.unpacked', 'library', 'models')"), []);
  assert.deepEqual(auditDevPaths([]), []);
});
