/**
 * The vignette card's export-plan note, as a reader actually meets it: a browser renders the card and the note is
 * read back off the page.
 *
 * M3-7 shipped `effects.perspective.vignetteMappingNote` in five languages and hung it on the export step, but the
 * step's `note` field has no reader in the production chain — so the sentence existed in the code and nowhere on the
 * screen. This file is the rubric for that: the note is on the card, in the words of the chosen language, and it
 * still says what the export plan cannot carry.
 *
 * The card is rendered through Vite as the app loads it and driven by Playwright, as `LookPreset.render.test.ts`
 * does; the language is forced to English so the assertions can name what a reader sees.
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

const VIGNETTE = 'perspective.vignette';
const inst = (id, enabled = true) => ({ id, effectId: VIGNETTE, params: {}, enabled });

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
  });
}

const App = () => React.createElement('div', { id: 'cards' },
  card('vignette', inst('vignette')),
  card('off', inst('off', false)),
);

createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:12px}</style></head>
<body><div id="root"></div><script type="module" src="/__vignette-note-fixture.tsx"></script></body></html>`;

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
      name: 'vignette-note-test-fixture',
      resolveId(id: string) {
        if (id === '/__vignette-note-fixture.tsx') return '\0vignette-note-fixture';
      },
      load(id: string) {
        if (id === '\0vignette-note-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__vignette-note-test__', (_req, res) => {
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
  await page.goto(`${server.resolvedUrls!.local[0]}__vignette-note-test__`);
  await page.locator('[data-fx-card="vignette"]').waitFor();
  (page as Page & { fxErrors?: string[] }).fxErrors = errors;
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await server?.close();
});

const cardOf = (id: string) => page!.locator(`[data-fx-card="${id}"]`);

test('the vignette card shows the export plan\'s note, in the words of the chosen language', { timeout: 60_000 }, async () => {
  const card = cardOf('vignette');
  const note = card.locator('[data-fx-vignette-mapping-note]');
  assert.equal(await note.count(), 1, 'the export-plan note is drawn on the card');
  /* textContent() reads a hidden element's text back too, so being in the DOM is not being on screen */
  assert.ok(await note.isVisible(), 'the note is actually on screen, not merely in the DOM');
  const text = (await note.textContent()) ?? '';
  assert.ok(text.trim().length > 0, 'the note is not an empty line');
  assert.match(text, /ffmpeg/i, 'the note names the export plan it belongs to');
  assert.match(text, /CSS/i, 'the note says the real export bakes the same CSS');
});

test('the note is a separate paragraph, so the card\'s own channel note still reads on its own', { timeout: 60_000 }, async () => {
  const card = cardOf('vignette');
  const channel = card.locator('[data-fx-vignette-note]');
  assert.equal(await channel.count(), 1, 'the card\'s own note is still drawn');
  const channelText = (await channel.textContent()) ?? '';
  assert.match(channelText, /CSS/i, 'the card note names the CSS channel');
  const mappingText = (await card.locator('[data-fx-vignette-mapping-note]').textContent()) ?? '';
  assert.notEqual(mappingText.trim(), channelText.trim(), 'the two notes are two different sentences');
});

test('a switched-off card still carries the note, as the rest of the card does', { timeout: 60_000 }, async () => {
  assert.equal(await cardOf('off').locator('[data-fx-vignette-mapping-note]').count(), 1,
    'the note belongs to the effect, not to the switch');
});

test('the card drew without a single error', () => {
  const errors = (page as Page & { fxErrors?: string[] }).fxErrors ?? [];
  assert.deepEqual(errors, []);
});
