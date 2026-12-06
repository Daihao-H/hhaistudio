/**
 * M3-6's creative look, as it is really drawn and used: a browser renders a `look.creative` card, a hand picks a saved
 * look, applies it and saves a new one. This is the rubric TR-M3-6.1 evidence — a source-level check cannot prove that
 * the tool strip is drawn, that the strength sits in it, or that one save or one apply reaches the panel as exactly
 * one call.
 *
 * The card is rendered through Vite and driven by Playwright, as `HslSecondary.render.test.ts` does. This file sits at
 * the same depth (`components/effects/`), so uiRoot and the `@` alias keep the same three-level climb. English words
 * are forced and the fixture carries no stylesheet, so the tool strip's own buttons get a size from the fixture's CSS.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../../', import.meta.url));

const fixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { EffectCard } from '/src/components/effects/EffectCard.tsx';
import '/src/lib/effects/builtins.ts';

const state = { commits: [], saved: [], applied: [] };
window.fxState = state;

const LOOK = 'look.creative';
const inst = (id, enabled = true) => ({ id, effectId: LOOK, params: {}, enabled });

function card(id, instance) {
  return React.createElement(EffectCard, {
    inst: instance,
    expanded: true,
    keyframes: {
      at: 0,
      onToggle: () => {}, onSeek: () => {}, onSelect: () => {},
      onEnabledChange: () => {}, onClear: () => {},
    },
    lookPresets: {
      items: [{ id: 'p1', name: 'Warm film' }, { id: 'p2', name: 'Cold film' }],
      onSave: (name) => { state.saved.push(name); },
      onApply: (presetId) => { state.applied.push(presetId); },
    },
    onExpand: () => {},
    onParamCommit: (patch) => { state.commits.push({ id, patch }); },
  });
}

const App = () => React.createElement('div', { id: 'cards' },
  card('look', inst('look')),
  card('off', inst('off', false)),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0}#root{padding:12px}
[data-fx-look-tools] button{width:22px;height:22px}
[data-fx-look-tools] input{height:20px}
</style></head>
<body><div id="root"></div><script type="module" src="/__look-preset-fixture.tsx"></script></body></html>`;

let server: ViteDevServer | undefined;
let browser: Browser | undefined;
let page: Page | undefined;

before(async () => {
  server = await createServer({
    root: uiRoot,
    configFile: false,
    resolve: { alias: { '@': fileURLToPath(new URL('../../../src', import.meta.url)) } },
    esbuild: { jsx: 'automatic' },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'look-preset-test-fixture',
      resolveId(id: string) {
        if (id === '/__look-preset-fixture.tsx') return '\0look-preset-fixture';
      },
      load(id: string) {
        if (id === '\0look-preset-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__look-preset-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    try { localStorage.setItem('openfilm.language', 'en'); } catch { /* no storage */ }
  });
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]}__look-preset-test__`);
  await page.locator('[data-fx-card="look"]').waitFor();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

const cardOf = (id: string) => page!.locator(`[data-fx-card="${id}"]`);

test('the card draws its own tool strip, with the strength inside it', { timeout: 60_000 }, async () => {
  const card = cardOf('look');
  const tools = card.locator('[data-fx-look-tools]');
  assert.equal(await tools.count(), 1, 'the tool strip is drawn');
  assert.equal(await card.locator('[data-fx-look-preset]').count(), 1, 'the preset picker is drawn');
  assert.equal(await card.locator('[data-fx-look-apply]').count(), 1, 'the apply button is drawn');
  assert.equal(await card.locator('[data-fx-look-save]').count(), 1, 'the save button is drawn');
  /* the strength is the dial the presets turn, so it lives in the tool strip and not in the plain parameter rows */
  const strength = tools.locator('input[type="range"][aria-label="Strength"]');
  assert.equal(await strength.count(), 1, 'the strength slider is in the tool strip');
  assert.equal(await card.locator('input[type="range"][aria-label="Strength"]').count(), 1,
    'and it is not drawn a second time as a plain parameter row');
  /* the rest of the parameters are ordinary rows */
  assert.equal(await card.locator('input[type="range"][aria-label="Vibrance"]').count(), 1);
});

test('the picker lists the saved looks, and applying one is exactly one call', { timeout: 60_000 }, async () => {
  const card = cardOf('look');
  const picker = card.locator('[data-fx-look-preset]');
  const names = await picker.locator('option').allTextContents();
  assert.deepEqual(names, ['Warm film', 'Cold film'], 'the look presets are offered by name');
  await picker.selectOption('p2');
  await page!.evaluate(() => { (window as any).fxState.applied = []; });
  await card.locator('[data-fx-look-apply]').click();
  const applied = await page!.evaluate(() => (window as any).fxState.applied);
  assert.deepEqual(applied, ['p2'], 'one apply is exactly one call, with the chosen preset');
});

test('saving a look asks for a name and hands it over once', { timeout: 60_000 }, async () => {
  const card = cardOf('look');
  await page!.evaluate(() => { (window as any).fxState.saved = []; });
  await card.locator('[data-fx-look-save]').click();
  const field = card.locator('input[aria-label="Name this preset"]');
  assert.equal(await field.count(), 1, 'the save asks for a name in place');
  await field.fill('Summer');
  await card.locator('form button[type="submit"]').click();
  const saved = await page!.evaluate(() => (window as any).fxState.saved);
  assert.deepEqual(saved, ['Summer'], 'one save is exactly one call, with the name that was typed');
});

test('the card says in plain words that the vibrance is an approximation', { timeout: 60_000 }, async () => {
  const card = cardOf('look');
  const note = (await card.locator('[data-fx-look-vibrance-note]').textContent()) ?? '';
  assert.match(note, /SVG/i, 'the caveat names the SVG limit');
  assert.match(note, /saturat/i, 'the caveat says what stands in for the vibrance');
  const exportNote = (await card.locator('[data-fx-look-note]').textContent()) ?? '';
  assert.match(exportNote, /CSS/i, 'the export note names the CSS-baked export');
});

test('a switched-off card offers no preset work', { timeout: 60_000 }, async () => {
  const off = cardOf('off');
  assert.equal(await off.locator('[data-fx-look-preset]').isDisabled(), true, 'the picker refuses input');
  assert.equal(await off.locator('[data-fx-look-apply]').isDisabled(), true);
  assert.equal(await off.locator('[data-fx-look-save]').isDisabled(), true);
  assert.equal(await off.locator('input[type="range"][aria-label="Strength"]').isDisabled(), true,
    'and the strength dial is off with the card');
});

test('the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
