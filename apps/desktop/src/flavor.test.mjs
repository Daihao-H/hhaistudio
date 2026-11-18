import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FLAVORS, UPSTREAM_PORT, flavorName } from './flavor.mjs';

test('which app this is: packaged, the release unless built as the preview; from source, dev when asked', () => {
  assert.equal(flavorName({}, true, null), 'release');
  assert.equal(flavorName({}, true, 'preview'), 'preview');
  assert.equal(flavorName({ OPENFILM_DESKTOP_FLAVOR: 'dev' }, true, null), 'release', 'a packaged app is never dev');
  assert.equal(flavorName({ OPENFILM_DESKTOP_FLAVOR: 'dev' }, false), 'dev');
  assert.equal(flavorName({}, false), 'release');
});

test('the preview shares nothing with an installed OpenFilm or the dev app', () => {
  const { release, preview, dev } = FLAVORS;
  for (const other of [release, dev]) {
    assert.notEqual(preview.productName, other.productName);
    assert.notEqual(preview.bundleId, other.bundleId);
    assert.notEqual(preview.studioPort, other.studioPort);
    assert.notEqual(preview.studioHome, other.studioHome);
  }
  assert.ok(preview.studioHome, 'its own Studio home, not the release app\'s ~/.hhai-studio');
});

test('every flavour keeps its own Studio home and its own prefs, never the upstream\'s', () => {
  const { release, preview, dev } = FLAVORS;
  assert.equal(release.studioHome, join(homedir(), '.hhai-studio'));
  assert.equal(preview.studioHome, join(homedir(), '.hhai-studio-preview'));
  assert.equal(dev.studioHome, join(homedir(), '.hhai-studio-dev'));
  /* the shared prefs (where the library is, which skills are off) stay with the flavour that owns them */
  assert.equal(release.sharedHome, release.studioHome);
  assert.equal(preview.sharedHome, preview.studioHome);
  assert.equal(dev.sharedHome, dev.studioHome);
});

test('the person\'s projects: one library for every HHAIStudio build, apart from the upstream\'s', () => {
  const library = join(homedir(), '.hhai-studio', 'projects');
  for (const flavor of Object.values(FLAVORS)) {
    assert.equal(flavor.library, library, 'no flavour falls back to the upstream\'s project folder');
  }
});

test('no flavour takes the upstream\'s Studio port, and no two of them share one', () => {
  const ports = Object.entries(FLAVORS).map(([name, flavor]) => [name, flavor.studioPort]);
  for (const [name, port] of ports) {
    assert.notEqual(port, UPSTREAM_PORT, `${name} would fight the upstream OpenFilm for the same port`);
  }
  assert.equal(new Set(ports.map(([, port]) => port)).size, ports.length, 'two flavours share one port');
  assert.ok(ports.every(([, port]) => Number.isInteger(port) && port > 0 && port < 65536));
});
