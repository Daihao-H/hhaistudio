import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentEnvironment } from './agent-env.mjs';
import { FLAVORS } from './flavor.mjs';

/** The CLI entry scripts in the repository root: what a person types to work on this project. */
const ROOT = join(import.meta.dirname, '..', '..', '..');

/** What a script sets, as it sets it: `set "NAME=value"`. */
function setsIn(file) {
  const text = readFileSync(join(ROOT, file), 'latin1');
  const found = {};
  for (const m of text.matchAll(/set\s+"([A-Z_]+)=(.*)"/g)) found[m[1]] = m[2];
  return found;
}

test('the CLI entry scripts reach the same Studio as the release build, not the upstream\'s', () => {
  const release = FLAVORS.release;
  for (const file of ['studio.cmd', 'openfilm.cmd']) {
    const sets = setsIn(file);
    assert.equal(sets.OPENFILM_STUDIO_PORT, String(release.studioPort), `${file} points at another port than the release build`);
    assert.match(sets.OPENFILM_HOME ?? '', /\.hhai-studio$/, `${file} would use the upstream's Studio home`);
    assert.match(sets.OPENFILM_LIBRARY ?? '', /\.hhai-studio[\\/]projects$/, `${file} would use the upstream's project library`);
  }
});

test('the dev CLI entry script reaches the dev build, with the shared project library', () => {
  const dev = FLAVORS.dev;
  const sets = setsIn('studio-dev.cmd');
  assert.equal(sets.OPENFILM_STUDIO_PORT, String(dev.studioPort));
  assert.match(sets.OPENFILM_HOME ?? '', /\.hhai-studio-dev$/);
  assert.match(sets.OPENFILM_SHARED_HOME ?? '', /\.hhai-studio-dev$/, 'the dev build keeps its own prefs');
  assert.match(sets.OPENFILM_LIBRARY ?? '', /\.hhai-studio[\\/]projects$/, 'the projects are the person\'s, whatever the build');
});

test('the agents are told the port the Studio answers on, read when they start', () => {
  /* Studio is not up when the app comes up: a port read too early would be nobody's */
  let origin = null;
  const env = agentEnvironment({ OPENFILM_HOME: 'C:\\Users\\someone\\.hhai-studio' }, () => origin);
  assert.equal(env.OPENFILM_HOME, 'C:\\Users\\someone\\.hhai-studio');
  assert.equal(env.OPENFILM_STUDIO_PORT, undefined, 'no Studio yet, no port');
  origin = 'http://127.0.0.1:4748';
  assert.equal(env.OPENFILM_STUDIO_PORT, '4748', 'the port of the Studio that is running now');
  /* it drifts when the wanted port was taken */
  origin = 'http://127.0.0.1:51337';
  assert.equal(env.OPENFILM_STUDIO_PORT, '51337');
});

test('the agents are told the Studio\'s home, the library and the shared home', () => {
  const env = agentEnvironment({
    OPENFILM_HOME: 'C:\\Users\\someone\\.hhai-studio',
    OPENFILM_LIBRARY: 'C:\\Users\\someone\\.hhai-studio\\projects',
    OPENFILM_SHARED_HOME: 'C:\\Users\\someone\\.hhai-studio',
    OPENFILM_API_URL: 'http://127.0.0.1:9999',
  }, () => 'http://127.0.0.1:4748');
  assert.equal(env.OPENFILM_LIBRARY, 'C:\\Users\\someone\\.hhai-studio\\projects');
  assert.equal(env.OPENFILM_SHARED_HOME, 'C:\\Users\\someone\\.hhai-studio');
  assert.equal(env.OPENFILM_API_URL, 'http://127.0.0.1:9999');
  assert.equal(env.OPENFILM_STUDIO_PORT, '4748');
});
