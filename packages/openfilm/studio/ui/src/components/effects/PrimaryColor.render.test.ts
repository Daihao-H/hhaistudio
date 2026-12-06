/**
 * M3-1 primary-correction tools, as they are really drawn and really used: a browser renders the card and a hand
 * presses its white-balance picker. Two things matter here and cannot be checked from source alone — the auto-colour
 * button really is disabled with a visible reason, and a screen pick reaches the card exactly once.
 *
 * The card is rendered through Vite as the app loads it and driven by Playwright. `window.EyeDropper` is stubbed so the
 * test never asks the real browser for a screen pixel; a card without the stub must say the picker is unsupported.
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

const state = { picks: [] };
window.fxState = state;

const PRIMARY = 'color.primary';
const inst = (id, enabled = true) => ({ id, effectId: PRIMARY, params: {}, enabled });

function card(id, instance) {
  return React.createElement(EffectCard, {
    inst: instance,
    expanded: true,
    keyframes: {
      at: 0,
      onToggle: () => {}, onSeek: () => {}, onSelect: () => {},
      onEnabledChange: () => {}, onClear: () => {},
    },
    onExpand: () => {},
    onParamCommit: () => {},
    onWhiteBalance: (hex) => { state.picks.push({ id, hex }); },
  });
}

const App = () => React.createElement('div', { id: 'cards' },
  card('ready', inst('ready')),
  card('off', inst('off', false)),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:12px}</style></head>
<body><div id="root"></div><script type="module" src="/__primary-card-fixture.tsx"></script></body></html>`;

let server: ViteDevServer | undefined;
let browser: Browser | undefined;
let page: Page | undefined;
let pageNoDropper: Page | undefined;

before(async () => {
  server = await createServer({
    root: uiRoot,
    configFile: false,
    resolve: { alias: { '@': fileURLToPath(new URL('../../../src', import.meta.url)) } },
    esbuild: { jsx: 'automatic' },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'primary-card-test-fixture',
      resolveId(id: string) {
        if (id === '/__primary-card-fixture.tsx') return '\0primary-card-fixture';
      },
      load(id: string) {
        if (id === '\0primary-card-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__primary-card-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  /* English words so the assertions can name what a reader sees; and a deterministic EyeDropper stub */
  await context.addInitScript(() => {
    try { localStorage.setItem('openfilm.language', 'en'); } catch { /* no storage */ }
    class FakeEyeDropper {
      async open(): Promise<{ sRGBHex: string }> { return { sRGBHex: '#ff0000' }; }
    }
    (window as unknown as { EyeDropper: unknown }).EyeDropper = FakeEyeDropper;
  });
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]}__primary-card-test__`);
  await page.locator('[data-fx-card="ready"]').waitFor();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;

  /* a second page with no EyeDropper at all: the picker must explain why it cannot work */
  const bare = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  await bare.addInitScript(() => {
    try { localStorage.setItem('openfilm.language', 'en'); } catch { /* no storage */ }
    Object.defineProperty(window, 'EyeDropper', { configurable: true, value: undefined });
  });
  pageNoDropper = await bare.newPage();
  await pageNoDropper.goto(`${server.resolvedUrls!.local[0]}__primary-card-test__`);
  await pageNoDropper.locator('[data-fx-card="ready"]').waitFor();
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

const cardOf = (id: string) => page!.locator(`[data-fx-card="${id}"]`);

test('auto colour is disabled and says the same reason on the button and in its note', { timeout: 60_000 }, async () => {
  const auto = cardOf('ready').locator('[data-fx-auto-color]');
  await auto.waitFor();
  assert.equal(await auto.isDisabled(), true, 'auto colour is a disabled promise, not a working button');
  const reason = await auto.getAttribute('aria-label');
  assert.ok(reason && reason.length > 0, 'the disabled button carries a visible reason');
  assert.equal(await auto.getAttribute('title'), reason, 'tooltip and aria say the same reason');
  assert.equal(
    (await cardOf('ready').locator('[data-fx-auto-color-note]').textContent())?.trim(),
    reason,
    'the note below repeats the very same reason',
  );
  assert.match(reason!, /not implemented/i, 'the reason says it is not implemented');
});

test('the picker is ready on a live card, disabled on a switched-off card, with the honest caveat', { timeout: 60_000 }, async () => {
  const ready = cardOf('ready').locator('[data-fx-white-balance]');
  await ready.waitFor();
  assert.equal(await ready.getAttribute('data-fx-white-balance'), 'ready');
  assert.equal(await ready.isDisabled(), false);
  assert.equal(await ready.getAttribute('aria-label'), 'Pick neutral white from the screen');

  const off = cardOf('off').locator('[data-fx-white-balance]');
  await off.waitFor();
  assert.equal(await off.getAttribute('data-fx-white-balance'), 'disabled', 'a switched-off card offers no pick');
  assert.equal(await off.isDisabled(), true);

  const note = (await cardOf('ready').locator('[data-fx-white-balance-note]').textContent()) ?? '';
  assert.match(note, /screen pixel/i);
  assert.match(note, /not a frame-accurate/i, 'the caveat says it is not a frame-accurate sample');
  const mapping = (await cardOf('ready').locator('[data-fx-color-mapping-note]').textContent()) ?? '';
  assert.match(mapping, /approximation/i);
  assert.match(mapping, /same CSS/i);
});

test('one screen pick reaches the card once, with the sampled colour', { timeout: 60_000 }, async () => {
  await cardOf('ready').locator('[data-fx-white-balance]').click();
  await page!.waitForFunction(() => (window as any).fxState.picks.length === 1);
  const picks = await page!.evaluate(() => (window as any).fxState.picks);
  assert.deepEqual(picks, [{ id: 'ready', hex: '#ff0000' }], 'one pick, one callback, no second write');
});

test('without a screen picker the button is disabled and gives that reason', { timeout: 60_000 }, async () => {
  const picker = pageNoDropper!.locator('[data-fx-card="ready"] [data-fx-white-balance]');
  await picker.waitFor();
  assert.equal(await picker.getAttribute('data-fx-white-balance'), 'unsupported');
  assert.equal(await picker.isDisabled(), true);
  const reason = await picker.getAttribute('title');
  assert.match(reason ?? '', /no screen color picker/i);
});

test('the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
