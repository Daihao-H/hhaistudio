/**
 * The track head's new marks: the source patched to a track, and the programme's level on a sound track.
 *
 * The head is drawn inside the timeline (components/Timeline.tsx), so its wiring is asserted on the source, and the two
 * new pieces are rendered for real (Vite as the app loads it, like `inspector-fields.test.ts`) to see what they draw.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));
const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const extras = readFileSync(new URL('./timeline-head-extras.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');

/* The two new pieces of the head, loaded through Vite as the app loads them. */
let server: ViteDevServer | undefined;
async function headExtras(): Promise<Record<string, any>> {
  server ??= await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  return server.ssrLoadModule('/src/components/timeline-head-extras.tsx');
}
after(async () => { await server?.close(); });

test('the patch a source is given is marked on that track\'s head, apart from the targeted track', () => {
  /* the head says which side of the source is patched to it, in its own mark */
  assert.match(timeline, /data-lane-patch=\{head\.patched \?\? undefined\}/);
  assert.match(timeline, /sourcePatch\?\.video === track\.docIndex \? 'video'/);
  assert.match(timeline, /sourcePatch\?\.audio === track\.docIndex \? 'audio'/);
  /* the targeted track keeps its own mark: a patch and a target are two different things */
  assert.match(timeline, /data-lane-target=\{targeted \? '1' : '0'\}/);
  assert.doesNotMatch(timeline, /data-lane-target=\{[^}]*patch/,
    'the patch never rides on the target\'s mark');
  /* the mark comes from the source monitor\'s own state */
  assert.match(project, /sourcePatch=\{sourcePatch\}/);
  assert.match(project, /sourcePatchTracks, /);
});

test('a sound track\'s head shows the programme\'s level, and says what that level is', () => {
  assert.match(timeline, /\{head\.showLevel \? <TrackLevelBar levels=\{levels\} \/> : <span aria-hidden \/>\}/);
  assert.match(extras, /data-level-scope="program"/,
    'the bar says it is the programme\'s level, not that track\'s own');
  assert.match(extras, /editorTools\.trackLevelHint/);
  /* the level is the programme mix, read from the player (editor/player levels()) */
  assert.match(project, /levels=\{tools\.levels\}/);
  assert.match(extras, /channelLevel\(samples\[0\]\)/);
  /* the bar takes no press: a head's press is the track's (a drag reorders it) */
  assert.match(extras, /pointer-events-none/);
});

test('the head\'s own buttons keep the convention that keeps a press from reordering the track', () => {
  /* TrackHeadButton: the press is taken, so it never reaches the head's own pointer-down */
  assert.match(timeline, /e\.preventDefault\(\);\n\s*e\.stopPropagation\(\);/);
  assert.match(timeline, /onPointerDown=\{\(e\) => startLaneReorder\(e, laneIndex\)\}/);
});

test('the patch mark and the level bar are drawn as they are', async () => {
  const { TrackPatchMark, TrackLevelBar } = await headExtras();
  const patch = renderToStaticMarkup(React.createElement(TrackPatchMark, { side: 'audio' }));
  assert.match(patch, /data-lane-patch="audio"/);
  assert.match(patch, /aria-label="[^"]+"/, 'the mark says what it is');
  const level = renderToStaticMarkup(React.createElement(TrackLevelBar, {}));
  assert.match(level, /data-level-scope="program"/);
  assert.match(level, /aria-label="[^"]+"/);
  assert.match(level, /--level-peak/, 'the peak and the RMS are written on the bar itself');
  assert.match(level, /--level-rms/);
});
