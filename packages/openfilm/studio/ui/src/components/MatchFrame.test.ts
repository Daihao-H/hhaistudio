/**
 * The match frame, as it is drawn beside the programme's own timecode: the footage's time and frame at the moment on
 * screen, or the saying that there is none.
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
async function component(): Promise<Record<string, any>> {
  server ??= await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  return server.ssrLoadModule('/src/components/MatchFrame.tsx');
}
after(async () => { await server?.close(); });

test('the footage\'s own time and frame are shown when a clip is under the playhead', async () => {
  const { MatchFrame } = await component();
  const markup = renderToStaticMarkup(React.createElement(MatchFrame, {
    match: {
      clipId: 'v1',
      programMs: 2000,
      sourceMs: 3000,
      programFrame: 60,
      sourceFrame: 75,
      sourceFps: 25,
      assumedSourceFps: false,
    },
  }));
  assert.match(markup, /data-match-frame=""/);
  assert.match(markup, /data-source-frame="75"/, 'the source frame is said');
  assert.match(markup, /data-source-fps="25"/);
  assert.doesNotMatch(markup, /data-assumed/, 'the footage\'s own rate is known: nothing is assumed');
  /* the source's own timecode: three seconds at 30 fps is a second and a frame */
  assert.match(markup, /00:03:00/);
});

test('without the footage\'s own rate the place says that it is counting at the project\'s', async () => {
  const { MatchFrame } = await component();
  const markup = renderToStaticMarkup(React.createElement(MatchFrame, {
    match: {
      programMs: 2000,
      sourceMs: 3000,
      programFrame: 60,
      sourceFrame: 90,
      sourceFps: 30,
      assumedSourceFps: true,
    },
  }));
  assert.match(markup, /data-assumed="1"/);
  assert.match(markup, /data-source-frame="90"/);
});

test('with no clip under the playhead there is no source time, and the place says so', async () => {
  const { MatchFrame } = await component();
  const markup = renderToStaticMarkup(React.createElement(MatchFrame, { match: null }));
  assert.match(markup, /data-match-frame="none"/);
  assert.doesNotMatch(markup, /data-source-frame/);
  assert.ok(markup.replace(/<[^>]+>/g, '').trim().length > 0, 'the reason is said, not left blank');
});

test('the viewer\'s bar shows it beside the programme\'s own timecode, and the picture\'s own blocks are what it reads', () => {
  const bar = readFileSync(new URL('./ViewerBar.tsx', import.meta.url), 'utf8');
  const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
  assert.match(bar, /<MatchFrame match=\{match\} hours=\{hours\} \/>/);
  assert.match(bar, /match\?: MatchFrameValue \| null/);
  /* the picture's own timecode is still there, beside it */
  assert.match(bar, /formatTimecode\(ms, \{ hours \}\)/);
  /* the blocks under the playhead are the timeline's own, and the footage's rate is read from the facts */
  assert.match(project, /matchFrameAt\(blocks, timeMs, \{/);
  assert.match(project, /facts\.get\(under\.src\)\?\.fps \?\? null/);
});
