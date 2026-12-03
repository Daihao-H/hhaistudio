/**
 * The release guard: a build of ours must never carry the upstream's update channel.
 *
 * The guard lives in scripts/release.mjs, which is a script (running it starts a build), so its helpers cannot be
 * imported directly. They are taken verbatim out of the source here — the test cannot drift from the code it checks.
 *
 *   node --test scripts/release-guard.test.mjs      (part of `pnpm --filter @hhai-studio/desktop test`)
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';

const SOURCE = join(join(import.meta.dirname, '..'), 'scripts', 'release.mjs');
const source = readFileSync(SOURCE, 'utf8');

/** The helpers as they are in release.mjs, ready to run. Both the host regex and the functions are taken verbatim. */
async function loadGuard() {
  const from = source.indexOf('/**\n * The build\'s own artifacts, checked');
  const to = source.indexOf('return found;\n}', from);
  assert.ok(from > 0 && to > from, 'the guard helpers are not in release.mjs where they are expected');
  const host = source.match(/^const UPSTREAM_HOST = .*;$/m);
  assert.ok(host, 'the upstream host regex is not in release.mjs where it is expected');
  const helpers = [
    "import { existsSync, readFileSync, readdirSync } from 'node:fs';",
    "import { basename, join } from 'node:path';",
    host[0],
    source.slice(from, to + 'return found;\n}'.length),
    'export { assertNoUpstreamFeed, assertNoUpdateChannel };',
  ].join('\n\n');
  return import(`data:text/javascript;base64,${Buffer.from(helpers).toString('base64')}`);
}

/** A build output that looks like the real one. */
function output(name, files) {
  const dir = join(mkdtempSync(join(tmpdir(), 'release-guard-')), name);
  for (const [rel, text] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return dir;
}

const product = (updates) => JSON.stringify({ desktop: { updates } });

test('the upstream\'s update channel in the staged package stops the build', async () => {
  const { assertNoUpstreamFeed } = await loadGuard();
  const stage = output('stage', { 'node_modules/hhai-studio/product.json': product('https://openfilm.dev/download/desktop') });
  assert.throws(() => assertNoUpstreamFeed(stage, output('out', {})), /upstream's update channel/);
});

test('the upstream\'s update channel in the built update metadata stops the build', async () => {
  const { assertNoUpstreamFeed } = await loadGuard();
  const stage = output('stage', { 'node_modules/hhai-studio/product.json': product('') });
  const out = output('out', { 'win-unpacked/resources/app-update.yml': 'provider: generic\nurl: https://openfilm.dev/download/desktop/win/x64\n' });
  assert.throws(() => assertNoUpstreamFeed(stage, out), /upstream's update channel/);
});

test('our own update channel passes', async () => {
  const { assertNoUpstreamFeed } = await loadGuard();
  const stage = output('stage', { 'node_modules/hhai-studio/product.json': product('https://update.hhai.studio/desktop') });
  const out = output('out', { 'win-unpacked/resources/app-update.yml': 'provider: generic\nurl: https://update.hhai.studio/desktop/win/x64\n' });
  assert.doesNotThrow(() => assertNoUpstreamFeed(stage, out));
});

test('a build of this source (no update channel at all) passes', async () => {
  const { assertNoUpstreamFeed } = await loadGuard();
  const stage = output('stage', { 'node_modules/hhai-studio/product.json': product('') });
  assert.doesNotThrow(() => assertNoUpstreamFeed(stage, output('out', {})));
});

test('a dependabot updates block without a download address is not an update channel', async () => {
  const { assertNoUpdateChannel } = await loadGuard();
  const yaml = 'version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: "/"\n    schedule:\n      interval: monthly\n';
  for (const rel of ['.github/dependabot.yml', 'node_modules/fast-uri/.github/dependabot.yml']) {
    const stage = output('stage', { [rel]: yaml });
    assert.doesNotThrow(() => assertNoUpdateChannel(stage, output('out', {})), rel);
  }
});

test('dependabot registry URLs outside the updates block are not a download channel', async () => {
  const { assertNoUpdateChannel } = await loadGuard();
  const yaml = `version: 2
registries:
  npm-registry:
    type: npm-registry
    url: https://registry.npmjs.org
updates:
  - package-ecosystem: npm
    directory: "/"
    schedule:
      interval: monthly
`;
  const stage = output('stage', { '.github/dependabot.yml': yaml });
  assert.doesNotThrow(() => assertNoUpdateChannel(stage, output('out', {})));
});

test('an updates block with a provider or download address still stops the build', async () => {
  const { assertNoUpdateChannel } = await loadGuard();
  for (const block of [
    'updates:\n  provider: generic\n  url: https://update.hhai.studio/desktop\n',
    'updates:\n  url: https://update.hhai.studio/desktop\n',
    'registries:\n  npm:\n    url: https://registry.npmjs.org\nupdates:\n  provider: generic\n',
  ]) {
    const stage = output('stage', { 'some-config.yml': block });
    assert.throws(() => assertNoUpdateChannel(stage, output('out', {})), /update channel/);
  }
});

test('the openfilng.dev typo (an old upstream address) in staged config also stops the build', async () => {
  const { assertNoUpstreamFeed } = await loadGuard();
  const stage = output('stage', { 'node_modules/hhai-studio/product.json': product('https://openfilng.dev/download/desktop') });
  assert.throws(() => assertNoUpstreamFeed(stage, output('out', {})), /upstream's update channel/);
});

test('an upstream URL anywhere in a product json stops the build, not just desktop.updates', async () => {
  const { assertNoUpstreamFeed } = await loadGuard();
  const stage = output('stage', { 'node_modules/hhai-studio/product.json': JSON.stringify({ links: { site: 'https://openfilm.dev' } }) });
  assert.throws(() => assertNoUpstreamFeed(stage, output('out', {})), /upstream's update channel/);
});

test('a bare package name openfilm is not a URL and passes', async () => {
  const { assertNoUpstreamFeed } = await loadGuard();
  const stage = output('stage', { 'node_modules/hhai-studio/product.json': JSON.stringify({ name: 'openfilm', deps: ['openfilm@workspace'] }) });
  assert.doesNotThrow(() => assertNoUpstreamFeed(stage, output('out', {})));
});

test('an unrelated host that merely starts with openfilm.dev passes', async () => {
  const { assertNoUpstreamFeed } = await loadGuard();
  const stage = output('stage', { 'node_modules/hhai-studio/product.json': product('https://openfilm.dev.evil.example/x') });
  assert.doesNotThrow(() => assertNoUpstreamFeed(stage, output('out', {})));
});

test('the upstream build (--official) is refused here, and only here', async () => {
  /* the guard keys on the app this base builds (src/flavor.mjs): it is not the upstream OpenFilm app */
  const flavor = readFileSync(join(join(import.meta.dirname, '..'), 'src', 'flavor.mjs'), 'utf8');
  const release = /release:\s*\{[^}]*productName:\s*'([^']+)'[^}]*bundleId:\s*'([^']+)'/.exec(flavor);
  assert.ok(release, 'the release flavour is not in flavor.mjs where it is expected');
  assert.notEqual(release[1], 'OpenFilm', 'this base builds its own app, so the upstream\'s build is refused');
  assert.ok(!release[2].startsWith('dev.openfilm.'), 'this base has its own bundle id');
  assert.ok(source.includes('if (official && isOurs)'), 'release.mjs must refuse --official for a build of ours');
  assert.ok(source.includes('assertNoUpstreamFeed(stage, out)'), 'release.mjs must check what the build produced');
  assert.ok(existsSync(SOURCE));
});
