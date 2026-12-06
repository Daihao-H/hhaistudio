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
