/**
 * M2-7's effect instance controls, as they are really drawn and really behaved: a browser renders the card, a hand
 * presses its buttons.
 *
 * The source-level assertions in `EffectInstances.test.ts` say the wiring is there; this file says the person can
 * use it — an inline rename that commits on Enter, gives it up on Escape and commits when the field loses the focus,
 * an animation switch with its three states (on, off, nothing to switch yet) and its refused one (a parameter that
 * cannot be animated, with the reason said), the arrows to the neighbouring keyframes disabled at the ends, and the
 * button that clears a parameter's frames.
 *
 * The card is rendered through Vite as the app loads it (like `inspector-fields.test.ts`), in a browser driven by
 * Playwright (like `ContextMenu.test.ts`). The words are the English ones: the language is set before the page loads,
 * so the assertions name what a reader would see.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));

/** The card under test: one effect instance, its frames, and what the card is told when it is used. */
const fixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { EffectCard } from '/src/components/effects/EffectCard.tsx';
import '/src/lib/effects/builtins.ts';

const state = { renames: [], enabled: [], clears: [], selects: [], seeks: [], toggles: [] };
window.fxState = state;

const BRIGHT = 'adjust.brightness';
const COLORKEY = 'keying.color';
const frames = { amount: [{ t: 0, value: 10 }, { t: 1, value: 20 }, { t: 2, value: 40 }] };
const inst = (id, effectId, extra = {}) => ({ id, effectId, params: {}, enabled: true, ...extra });

function card(id, instance, at) {
  return React.createElement(EffectCard, {
    inst: instance,
    expanded: true,
    keyframes: {
      at,
      onToggle: (key, add, value) => { state.toggles.push({ id, key, add, value }); },
      onSeek: (t) => { state.seeks.push({ id, t }); },
      onSelect: (key, t) => { state.selects.push({ id, key, t }); },
      onEnabledChange: (key) => { state.enabled.push({ id, key }); },
      onClear: (key) => { state.clears.push({ id, key }); },
    },
    onExpand: () => {},
    onParamCommit: () => {},
    onRename: (label) => { state.renames.push({ id, label }); },
  });
}

const App = () => React.createElement('div', { id: 'cards' },
  /* one: frames, the switch on, the playhead between the first and the last frame */
  card('a', inst('a', BRIGHT, { keyframes: frames }), 1),
  /* two: the same frames, the switch off */
  card('b', inst('b', BRIGHT, { keyframes: frames, keyframesOff: ['amount'] }), 1),
  /* three: no frames at all: there is nothing to switch */
  card('c', inst('c', BRIGHT), 1),
  /* four: a parameter that cannot be animated at all */
  card('d', inst('d', COLORKEY), 1),
  /* five: the playhead on the first frame: no frame before it */
  card('e', inst('e', BRIGHT, { keyframes: frames }), 0),
  /* six: the playhead on the last frame: no frame after it */
  card('f', inst('f', BRIGHT, { keyframes: frames }), 2),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:12px}</style></head>
<body><div id="root"></div><script type="module" src="/__effect-card-fixture.tsx"></script></body></html>`;

let server: ViteDevServer | undefined;
let browser: Browser | undefined;
let page: Page | undefined;

before(async () => {
  server = await createServer({
    root: uiRoot,
    configFile: false,
    resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
    esbuild: { jsx: 'automatic' },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'effect-card-test-fixture',
      resolveId(id: string) {
        if (id === '/__effect-card-fixture.tsx') return '\0effect-card-fixture';
      },
      load(id: string) {
        if (id === '\0effect-card-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__effect-card-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  /* the words are the English ones, so the assertions can name what a reader sees */
  await context.addInitScript(() => { try { localStorage.setItem('openfilm.language', 'en'); } catch { /* no storage */ } });
  page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]}__effect-card-test__`);
  await page.locator('[data-fx-card="a"]').waitFor();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

const state = async (): Promise<Record<string, any[]>> => page!.evaluate(() => (window as any).fxState);
const cardOf = (id: string) => page!.locator(`[data-fx-card="${id}"]`);

test('the inline rename commits on Enter, gives it up on Escape, and commits when the field loses the focus', { timeout: 60_000 }, async () => {
  const rename = cardOf('a').getByRole('button', { name: 'Rename this instance' });
  await rename.click();

  /* the editor is a field of its own, holding the label as it is */
  const field = cardOf('a').locator('[data-fx-label]');
  await field.waitFor();
  assert.equal(await field.inputValue(), '', 'the field starts empty when the instance has no label');

  await field.fill('Hero look');
  await field.press('Enter');
  await page!.waitForFunction(() => (window as any).fxState.renames.length === 1);
  assert.deepEqual((await state()).renames, [{ id: 'a', label: 'Hero look' }]);

  /* Escape gives the name up: nothing is written */
  await rename.click();
  const again = cardOf('a').locator('[data-fx-label]');
  await again.waitFor();
  await again.fill('Thrown away');
  await again.press('Escape');
  await cardOf('a').locator('[data-fx-rename]').waitFor();
  assert.deepEqual((await state()).renames, [{ id: 'a', label: 'Hero look' }], 'Escape writes nothing');

  /* the focus leaving the field commits it */
  await rename.click();
  const blurred = cardOf('a').locator('[data-fx-label]');
  await blurred.waitFor();
  await blurred.fill('Kept name');
  await blurred.press('Tab');
  await page!.waitForFunction(() => (window as any).fxState.renames.length === 2);
  assert.deepEqual((await state()).renames, [{ id: 'a', label: 'Hero look' }, { id: 'a', label: 'Kept name' }]);
});

test('the animation switch shows its three states and refuses the parameter that cannot be animated', { timeout: 60_000 }, async () => {
  /* one: frames and the switch on */
  const on = cardOf('a').locator('[data-fx-animation="on"]');
  await on.waitFor();
  assert.equal(await on.getAttribute('aria-pressed'), 'true');
  assert.equal(await on.isDisabled(), false);
  await on.click();
  await page!.waitForFunction(() => (window as any).fxState.enabled.length === 1);
  assert.deepEqual((await state()).enabled, [{ id: 'a', key: 'amount' }]);

  /* two: the same frames, the switch off: pressed, and saying so */
  const off = cardOf('b').locator('[data-fx-animation="off"]');
  await off.waitFor();
  assert.equal(await off.getAttribute('aria-pressed'), 'false');
  assert.equal(await off.isDisabled(), false);

  /* three: no frames: the switch is there, but there is nothing to switch */
  const empty = cardOf('c').locator('[data-fx-animation="empty"]');
  await empty.waitFor();
  assert.equal(await empty.isDisabled(), true, 'a parameter with no frames has nothing to switch');
  assert.equal(await empty.getAttribute('title'), 'Add a keyframe before switching its animation');

  /* four: a parameter that cannot be animated at all: refused, with the reason said */
  const blocked = cardOf('d').locator('[data-fx-animation="blocked"]');
  await blocked.first().waitFor();
  assert.equal(await blocked.first().isDisabled(), true);
  assert.equal(await blocked.first().getAttribute('title'), 'This parameter cannot be animated');
});

test('the arrows to the neighbouring keyframes are disabled at the ends of the frames', { timeout: 60_000 }, async () => {
  const prev = (id: string) => cardOf(id).getByRole('button', { name: 'Previous keyframe' });
  const next = (id: string) => cardOf(id).getByRole('button', { name: 'Next keyframe' });

  /* the playhead between two frames: both arrows are there */
  assert.equal(await prev('a').isDisabled(), false);
  assert.equal(await next('a').isDisabled(), false);
  /* on the first frame there is none before it */
  assert.equal(await prev('e').isDisabled(), true);
  assert.equal(await next('e').isDisabled(), false);
  /* on the last frame there is none after it */
  assert.equal(await prev('f').isDisabled(), false);
  assert.equal(await next('f').isDisabled(), true);

  /* a parameter with no frames has no arrows at all */
  assert.equal(await cardOf('c').getByRole('button', { name: 'Previous keyframe' }).count(), 0);
  assert.equal(await cardOf('c').getByRole('button', { name: 'Next keyframe' }).count(), 0);
});

test('the button that clears a parameter’s frames is there only when there are frames', { timeout: 60_000 }, async () => {
  const clear = cardOf('a').locator('[data-fx-keyframe-clear]');
  await clear.waitFor();
  assert.equal(await clear.isDisabled(), false);
  await clear.click();
  await page!.waitForFunction(() => (window as any).fxState.clears.length === 1);
  assert.deepEqual((await state()).clears, [{ id: 'a', key: 'amount' }]);
  assert.equal(await cardOf('c').locator('[data-fx-keyframe-clear]').count(), 0, 'nothing to clear, nothing to press');
});

test('the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
