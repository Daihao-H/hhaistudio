/**
 * The guides over the picture, as they are drawn.
 *
 * Two things matter beyond how they look: they are drawn in Studio's own page and never inside the film's frame (an
 * export renders film.html in a browser of its own and carries none of them), and they carry `data-capture-hide`, the
 * one mark the desktop shell hides while it takes a picture of the viewer (apps/desktop/shell/bridge.ts) — so the
 * picture the agent is shown carries none of them either.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));

/* The component, loaded through Vite as the app loads it: one server for the file, closed after it. */
let server: ViteDevServer | undefined;
async function guides(): Promise<Record<string, any>> {
  server ??= await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  return server.ssrLoadModule('/src/components/StageGuides.tsx');
}
after(async () => { await server?.close(); });

test('the guides are drawn over the picture, in Studio\'s own page, marked so the app\'s picture leaves them out', async () => {
  const { StageGuides } = await guides();
  const markup = renderToStaticMarkup(React.createElement(StageGuides, { title: true, action: true, thirds: true }));
  assert.match(markup, /data-stage-guides/);
  /* the one mark the desktop shell hides while it takes its picture of the viewer */
  assert.match(markup, /data-capture-hide/);
  assert.match(markup, /pointer-events-none/, 'the guides never take a press');
  /* the areas: the title safe area is 90% of the picture, the action safe area 93% */
  assert.match(markup, /data-guide="title"[^>]*inset:\s*5%/);
  assert.match(markup, /data-guide="action"[^>]*inset:\s*3\.5%/);
  /* the rule of thirds: two lines each way */
  assert.equal((markup.match(/data-guide="thirds-/g) ?? []).length, 4);
});

test('only the guides that are asked for are drawn, and none of them is nothing at all', async () => {
  const { StageGuides } = await guides();
  const title = renderToStaticMarkup(React.createElement(StageGuides, { title: true }));
  assert.match(title, /data-guide="title"/);
  assert.doesNotMatch(title, /data-guide="action"/);
  assert.doesNotMatch(title, /data-guide="thirds/);
  const none = renderToStaticMarkup(React.createElement(StageGuides, {}));
  assert.equal(none, '', 'no guide is no picture of a guide');
});

test('the desktop shell hides what carries `data-capture-hide` while it takes its picture of the viewer', () => {
  const bridge = readFileSync(new URL('../../../../../../apps/desktop/shell/bridge.ts', import.meta.url), 'utf8');
  assert.match(bridge, /\[data-capturing\] \[data-capture-hide\] \{ visibility: hidden !important; \}/);
  assert.match(bridge, /toggleAttribute\('data-capturing', true\)/, 'the mark is set while the picture is taken');
});

test('the guides are drawn over the picture and never inside the film\'s own frame', async () => {
  await guides();
  const preview = readFileSync(new URL('../editor/Preview.tsx', import.meta.url), 'utf8');
  const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
  /* the picture is an iframe of the film: nothing of ours may be drawn inside it */
  assert.match(preview, /<iframe[\s\S]*title="film"/);
  assert.doesNotMatch(preview, /StageGuides/, 'the guides are not drawn by the picture itself');
  /* they are the picture's children, beside the stage select */
  assert.match(project, /<StageGuides \{\.\.\.guides\} \/>/);
  assert.match(project, /<FilmStageSelect/, 'the stage select is still there');
});

test('the viewer opens with the guides on: they are the pref, not a fixed empty set', () => {
  const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
  assert.match(project, /const \[guides, setGuides\] = useGuides\(\)/, 'the set comes from lib/guide-prefs, on by default');
  assert.doesNotMatch(project, /NO_GUIDES/, 'no viewer opens with every guide off');
});

test('the guides\' ink is the theme\'s, in light and in dark and Cyber Purple, and reads over footage', async () => {
  const { StageGuides } = await guides();
  const markup = renderToStaticMarkup(React.createElement(StageGuides, { title: true, action: true, thirds: true }));
  /* each guide takes its color from the theme, never a fixed white that a light theme's bright picture swallows; the
     two safe areas' ink is marked `!`, because globals.css paints every element's border `var(--border)` outside the
     utilities layer and without the mark they were drawn in that hairline instead of their own colour */
  assert.match(markup, /!border-\[var\(--guide-title\)\]/);
  assert.match(markup, /!border-\[var\(--guide-action\)\]/);
  assert.equal((markup.match(/bg-\[var\(--guide-thirds\)\]/g) ?? []).length, 4);
  assert.doesNotMatch(markup, /(?:border|bg)-white\//, 'no guide is a fixed white any more');
  /* the two safe areas carry a halo of the opposite ink, and the title area is the heavier line of the two */
  assert.equal((markup.match(/0 0 0 1px var\(--guide-halo\)/g) ?? []).length, 2, 'both safe areas carry the halo');
  assert.match(markup, /data-guide="title"[^>]*border-2/, 'the title safe area is the heavier line');
  assert.match(markup, /data-guide="action" class="[^"]* border !border-\[var\(--guide-action\)\]"/, 'the action safe area is a 1px line');

  const css = readFileSync(new URL('../globals.css', import.meta.url), 'utf8');
  /* each palette's block, from its own title to its closing brace (the selectors are shared lines, the titles are not) */
  const blockAfter = (title: string) => {
    const start = css.indexOf(title);
    assert.ok(start >= 0, `${title} is in globals.css`);
    return css.slice(start, css.indexOf('}', start));
  };
  const themes: Record<string, string> = {
    light: blockAfter('── Light (default) ──'),
    dark: blockAfter('── Dark ──'),
    'Cyber Purple': blockAfter('── ADX-like ──'),
  };
  for (const [theme, block] of Object.entries(themes)) {
    for (const name of ['--guide-thirds', '--guide-action', '--guide-title']) {
      const ink = new RegExp(`${name}: rgba\\(([^)]+)\\)`).exec(block);
      assert.ok(ink, `${name} is stated in the ${theme} theme`);
      assert.ok(Number(ink[1].split(',')[3]) >= 0.6, `${name} is at least 60% opaque in the ${theme} theme (it was 40-70% white)`);
    }
    /* the halo the two safe areas are drawn with: it is stated per theme so the lines read on either exposure */
    assert.match(block, /--guide-halo: rgba\(/, `--guide-halo is stated in the ${theme} theme`);
    /* the hierarchy holds: the title safe area is the more definite of the two, never the same weight */
    const alphaOf = (name: string) => Number(new RegExp(`${name}: rgba\\(([^)]+)\\)`).exec(block)![1].split(',')[3]);
    assert.ok(alphaOf('--guide-title') > alphaOf('--guide-action'), `the title area reads stronger than the action area in the ${theme} theme`);
    assert.ok(alphaOf('--guide-action') > alphaOf('--guide-thirds'), `the action area reads stronger than the thirds in the ${theme} theme`);
  }
  assert.match(themes.light, /--guide-title: rgba\(8, 10, 16,/, 'the light theme draws dark lines on a bright picture');
  assert.match(themes.dark, /--guide-title: rgba\(255, 255, 255,/, 'the dark theme draws bright ones');
  assert.match(themes['Cyber Purple'], /--guide-title: rgba\(232, 236, 255,/, 'Cyber Purple has its own, periwinkle-tinted ink');
});
