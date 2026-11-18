import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FLAVORS } from './flavor.mjs';

/**
 * The fallback chain of HHAIStudio's own paths: with the release build's environment, where does each of them land?
 * Every one of them must be inside HHAIStudio's own home, never the upstream OpenFilm's.
 *
 * The upstream's home is `~/.openfilm` and its project library `~/Videos/OpenFilm/Projects` (and `~/Movies/...` on
 * macOS); this asserts neither spelling appears in a path HHAIStudio computes.
 */

const ROOT = join(import.meta.dirname, '..', '..', '..');

/** The upstream's own spelling, in any of the forms it uses. */
const UPSTREAM_HOME = /\.openfilm(\\|$)/i;
const UPSTREAM_LIBRARY = /[\\/](Movies|Videos)[\\/]OpenFilm([\\/]|$)/i;

test('no path HHAIStudio computes falls back to the upstream\'s home or library', () => {
  /* the release build's own environment, as main.mjs builds it */
  const release = FLAVORS.release;
  const env = {
    OPENFILM_HOME: release.studioHome,
    OPENFILM_SHARED_HOME: release.sharedHome,
    OPENFILM_LIBRARY: release.library,
  };
  for (const [key, value] of Object.entries(env)) {
    assert.ok(value, `${key} is not set`);
    assert.doesNotMatch(value, UPSTREAM_HOME, `${key} points into the upstream's home`);
    assert.doesNotMatch(value, UPSTREAM_LIBRARY, `${key} points into the upstream's library`);
  }
});

test('the upstream\'s own spellings are not left as a default anywhere we ship', () => {
  /* the files that decide where things land, when the environment says nothing */
  const files = [
    join(ROOT, 'packages', 'openfilm', 'src', 'locations.mjs'),
    join(ROOT, 'packages', 'openfilm', 'studio', 'server', 'projects.mjs'),
    join(ROOT, 'packages', 'openfilm', 'scripts', 'dev.mjs'),
    join(ROOT, 'apps', 'desktop', 'src', 'flavor.mjs'),
  ];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /join\(homedir\(\), *'\.openfilm'\)/, `${file} still falls back to the upstream's home`);
  }
});
