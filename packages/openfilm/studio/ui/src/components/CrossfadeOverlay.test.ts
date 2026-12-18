import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const source = readFileSync(new URL('./CrossfadeOverlay.tsx', import.meta.url), 'utf8');
const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');
const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const prefs = readFileSync(new URL('../lib/timeline-prefs.ts', import.meta.url), 'utf8');
const uiRoot = fileURLToPath(new URL('../../', import.meta.url));

test('the overlay takes no press but on its ramp handles and a narrow overlap’s band, and draws the two ramps and the band', () => {
  assert.match(source, /data-crossfade-overlay=""/);
  assert.match(source, /pointer-events-none absolute inset-0 z-\[14\]/);
  assert.match(source, /data-crossfade-ramp="out"/);
  assert.match(source, /data-crossfade-ramp="in"/);
  assert.match(source, /data-crossfade-band=""/);
  assert.match(source, /viewBox=\{`0 0 \$\{Math\.max\(1, width\)\} \$\{Math\.max\(1, height\)\}`\}/);
  /* the root itself still takes no press */
  const root = source.match(/<div data-crossfade-overlay=""[^>]*>/)?.[0] ?? '';
  assert.doesNotMatch(root, /onPointerDown/);
  /* only the hot square at a ramp's end does, and only it is pointer-events-auto */
  assert.match(source, /<span[^>]*data-crossfade-handle=\{edge\}[^>]*onPointerDown/);
  assert.match(source, /data-crossfade-handle=\{edge\}[^>]*pointer-events-auto/);
  /* an overlap too narrow for the two squares gets its band as the one hand, inset from the trim edges and off an
     authored transition mark; dragging it sets both sides at once */
  assert.match(source, /rampHandlesOf\(crossfade, pxPerMs, \{ marked \}\)/);
  assert.match(source, /rampBandOf\(crossfade, pxPerMs, \{ marked \}\)/);
  assert.match(source, /data-crossfade-band-handle=""/);
  assert.match(source, /data-crossfade-band-handle=""[^>]*pointer-events-auto/);
  assert.match(source, /left: band\.x/);
  assert.match(source, /width: band\.width/);
  assert.match(source, /down\(event, crossfade, 'both'\)/);
});

test('a tension dot sits at each ramp’s middle: it reads the curve, takes the drag, and marks an unlinked pair', () => {
  /* the shape is the curve's, not the overlay's own: the ramps are the points the lib works out */
  assert.match(source, /rampPointsOf\(crossfade, edge\)/);
  assert.match(source, /rampDotOf\(crossfade, edge\)/);
  assert.match(source, /data-crossfade-dot=\{edge\}/);
  assert.match(source, /data-crossfade-dot=\{edge\}[\s\S]{0,400}pointer-events-auto/);
  /* ⌃ unlinked: the pair's two tensions differ, and the drawing says so */
  assert.match(source, /crossfade\.curve\[0\] !== crossfade\.curve\[1\]/);
  assert.match(source, /data-crossfade-dot-unlinked=\{unlinked \? '1' : undefined\}/);
  /* the drag, the menu, and a double click back to straight ramps */
  assert.match(source, /onPointerDown=\{\(event\) => dotDown\(event, crossfade, edge\)\}/);
  assert.match(source, /onContextMenu=/);
  assert.match(source, /onDoubleClick=\{\(\) => onCurveReset\?\.\(crossfade, edge\)\}/);
  /* it is mounted only in the select tool, and only when edits are possible */
  assert.match(timeline, /onCurveDown=\{mode === 'select' && onEditOps \? startCrossfadeCurve : undefined\}/);
  assert.match(timeline, /onCurveReset=\{\(crossfade\) => writeTensions\(crossfade, \{ in: 0, out: 0 \}\)\}/);
});

test('the timeline mounts it on each row, after the transition marks and before the track overlay', () => {  assert.match(timeline, /import \{ CrossfadeOverlay \} from '\.\/CrossfadeOverlay';/);
  assert.match(timeline, /crossfades\?: readonly TrackCrossfade\[\];/);
  assert.match(timeline, /near && !track\.folded && !track\.locked && !liftingHere && pxPerMs > 0/);
  assert.match(timeline, /crossfades=\{\(crossfades \?\? \[\]\)\.filter\(\(crossfade\) => track\.blocks\.some\(\(b\) => b\.clipId === crossfade\.on\)\)/);
  assert.match(timeline, /onRampDown=\{mode === 'select' \? startCrossfadeRamp : undefined\}/);
  assert.match(timeline, /markedKeys=\{transitionKeys\}/);
  assert.match(timeline, /fromPx=\{thumbWindow\.from\}/);
  const marks = timeline.indexOf('{near && (transitions ?? [])');
  const overlay = timeline.indexOf('<CrossfadeOverlay');
  const trackOverlay = timeline.indexOf('trackOverlay?.(track, pxPerMs)');
  assert.ok(marks >= 0 && overlay > marks, 'the overlay comes after the transition marks');
  assert.ok(trackOverlay > overlay, 'the overlay comes before the track overlay');
});

/* The overlay rendered for real (Vite loads it as the app does), to see what a switch takes away and what it leaves. */
let server: ViteDevServer | undefined;
async function overlayModule(): Promise<Record<string, any>> {
  server ??= await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  return server.ssrLoadModule('/src/components/CrossfadeOverlay.tsx');
}
after(async () => { await server?.close(); });

/** a fades out over half a second while b fades in: both sides authored, so the pair is the editor's own crossfade. */
const crossfade = {
  key: 'a|b', track: 0, a: 'a', b: 'b', on: 'b',
  startMs: 1000, endMs: 1500, fadeMs: 500, inMs: 500, outMs: 500, manual: true,
  curve: [0, 0] as const, aCurve: [0, 0] as const, bCurve: [0, 0] as const,
  aStartMs: 0, aEndMs: 1500, aInMs: 0, aOutMs: 500,
  bStartMs: 1000, bEndMs: 2500, bInMs: 500, bOutMs: 0,
};
const render = async (controls?: boolean): Promise<string> => {
  const { CrossfadeOverlay } = await overlayModule();
  return renderToStaticMarkup(React.createElement(CrossfadeOverlay, {
    crossfades: [crossfade], pxPerMs: 0.1, width: 400, height: 60, fromPx: 0, toPx: 400,
    ...(controls === undefined ? {} : { controls }),
    onRampDown: () => {}, onCurveDown: () => {}, onCurveMenu: () => {}, onCurveReset: () => {},
  }));
};

test('with the controls off the ramps and the band are still drawn, and no hand, dot or menu is', async () => {
  const html = await render(false);
  /* the ramps are the fade the player plays: they stay, exactly as on */
  assert.match(html, /data-crossfade-ramp="out"/);
  assert.match(html, /data-crossfade-ramp="in"/);
  assert.match(html, /data-crossfade-band=""/);
  assert.match(html, /data-crossfade-controls="0"/);
  assert.doesNotMatch(html, /data-crossfade-handle/);
  assert.doesNotMatch(html, /data-crossfade-band-handle/);
  assert.doesNotMatch(html, /data-crossfade-dot/);
});

test('the controls are there by default, and come back when the switch is on again', async () => {
  for (const html of [await render(), await render(true)]) {
    assert.match(html, /data-crossfade-ramp="out"/);
    assert.match(html, /data-crossfade-handle="out"/);
    assert.match(html, /data-crossfade-handle="in"/);
    assert.match(html, /data-crossfade-dot="out"/);
    assert.match(html, /data-crossfade-dot="in"/);
  }
});

test('⇧F is a timeline switch of its own: kept, read on the clips and their ramps, and handled by the keys', () => {
  assert.match(prefs, /crossfadeControls: boolean;/);
  assert.match(prefs, /crossfadeControls: true,/);
  assert.match(prefs, /openfilm\.timeline\.crossfadeControls/);
  assert.match(prefs, /crossfadeControls: read\('crossfadeControls'\)/);
  /* the overlay is told, the clip's fade dots go with it, and the row redraws when the switch changes */
  assert.match(timeline, /controls=\{prefs\.crossfadeControls\}/);
  assert.match(timeline, /\(pointed \|\| picked\) && onEditOps && prefs\.crossfadeControls && block\.clipId/);
  assert.match(timeline, /\$\{prefs\.timeRemapSpeedLabels\}:\$\{prefs\.crossfadeControls\}/);
  assert.match(timeline, /data-crossfade-controls=\{prefs\.crossfadeControls \? '1' : '0'\}/);
  /* ⇧F toggles the same preference and says so; no edit and no film.html field is touched */
  assert.match(project, /case 'toggle-crossfade-controls'/);
  assert.match(project, /writeTimelinePref\('crossfadeControls', on\)/);
  assert.match(project, /timeline\.crossfadeControls\$\{on \? 'On' : 'Off'\}/);
});

test('a fade typed in the inspector is the same authored hard fade the handles write', () => {
  /* the timeline hands the film's per-side manual to fadeEdits, so dragging keeps the other side as it was */
  assert.match(timeline, /fadeManuals\?: ReadonlyMap<string, readonly \[boolean, boolean\]>/);
  assert.match(timeline, /manual: \(b\.clipId \? fadeManuals\?\.get\(b\.clipId\) : undefined\) \?\? null/);
  /* the project passes the very same map to the timeline, the overlay and the inspector */
  assert.match(project, /fadeManuals=\{clipManuals\}/);
  assert.match(project, /manuals=\{clipManuals\}/);
  assert.match(project, /clipManuals,[\s\S]{0,80}mediaTrouble\]/);
  /* the inspector uses the shared pure function and writes a fade and its manual in one edit batch */
  const inspector = readFileSync(new URL('./FilmInspector.tsx', import.meta.url), 'utf8');
  assert.match(inspector, /import \{ MAX_CLIP_FADE_MS, manualAfter, type FadeMs \} from '@\/lib\/clip-fade'/);
  assert.match(inspector, /prop: 'fadeManual', value: \[manual\[0\], manual\[1\]\]/);
  assert.doesNotMatch(inspector, /value: next\[0\] === 0 && next\[1\] === 0 \? null : next/);
});

test('⇧F hides the inspector numbers without hiding the ramps, and has a toolbar switch of its own', () => {
  const inspector = readFileSync(new URL('./FilmInspector.tsx', import.meta.url), 'utf8');
  /* the same preference the overlay and the clip dots read hides the FadeSection, leaving the ramps alone */
  assert.match(inspector, /const prefs = useTimelinePrefs\(\);[\s\S]{0,180}if \(!prefs\.crossfadeControls\) return null;/);
  /* the toolbar carries the switch beside automatic crossfades, with the On/Off hint from the five languages */
  assert.match(timeline, /data-timeline-crossfade-controls=\{prefs\.crossfadeControls \? '1' : '0'\}/);
  assert.match(timeline, /onClick=\{\(\) => togglePref\('crossfadeControls'\)\}/);
  assert.match(timeline, /label=\{t\('timeline\.crossfadeControls'\)\}/);
  assert.match(timeline, /hint=\{prefs\.crossfadeControls \? t\('timeline\.crossfadeControlsOn'\) : t\('timeline\.crossfadeControlsOff'\)\}/);
  /* the i18n keys say the ramps stay either way — no new third state */
  for (const lang of ['en', 'es', 'ja', 'ko', 'zh-CN']) {
    const texts = readFileSync(new URL(`../i18n/${lang}.ts`, import.meta.url), 'utf8');
    assert.match(texts, /crossfadeControlsOn:/);
    assert.match(texts, /crossfadeControlsOff:/);
  }
});

test('the crossing has its own grip: a sideways drag moves the overlap, and only the release writes one op', () => {
  const view = readFileSync(new URL('../lib/crossfade-view.ts', import.meta.url), 'utf8');
  assert.match(view, /export function shiftCrossfadeEdits\(/);
  /* the grip is a third, separate hand — not the band (length) nor a dot (tension) */
  assert.match(source, /data-crossfade-shift=""/);
  assert.match(source, /onPointerDown=\{\(event\) => shiftDown\(event, crossfade\)\}/);
  assert.match(source, /const shiftDown = onShiftDown;/);
  assert.match(timeline, /onShiftDown=\{mode === 'select' && onEditOps \? startCrossfadeShift : undefined\}/);
  assert.match(timeline, /shiftCrossfadeEdits\(crossfade, delta, frame, floor == null \? \{\} : \{ minStartMs: floor \}\)/);
  assert.match(timeline, /onEditOps\(\[\{ op: 'props', edits \}\], 'history\.stepCrossfadeShift'\)/);
  /* nothing is written on pointermove: it only sets the preview state; the release handler is the sole writer */
  const gesture = timeline.slice(timeline.indexOf('const startCrossfadeShift'), timeline.indexOf('/* ── the tension of the ramps'));
  const moveBody = gesture.slice(gesture.indexOf('const move ='), gesture.indexOf('const up ='));
  assert.match(moveBody, /setShiftDrag\(\{ key: crossfade\.key, deltaMs: delta \}\);/);
  assert.doesNotMatch(moveBody, /onEditOps/);
});

test('S shapes a crossfade and the inspector types the same tension into fadeCurve', () => {
  const inspector = readFileSync(new URL('./FilmInspector.tsx', import.meta.url), 'utf8');
  const keys = readFileSync(new URL('../lib/keymap.ts', import.meta.url), 'utf8');
  /* the action exists in the table, and Premiere gives S up so every scheme snaps on N */
  assert.match(keys, /id: 'crossfade-tension-up', tab: 'timeline', keys: \['s'\]/);
  assert.match(keys, /id: 'crossfade-tension-down', tab: 'timeline', keys: \['shift\+s'\]/);
  assert.match(keys, /'toggle-snap': \['n'\]/);
  /* one keypress is one op: the existing rampCurveEdits writes both sides of the pair */
  assert.match(timeline, /action === 'crossfade-tension-up' \|\| action === 'crossfade-tension-down'/);
  assert.match(timeline, /rampCurveEdits\(pair, \{ in: stepped\(pair\.curve\[0\]\), out: stepped\(pair\.curve\[1\]\) \}\)/);
  assert.match(timeline, /onEditOps\(\[\{ op: 'props', edits \}\], 'history\.stepFade'\)/);
  /* the inspector's two tension fields share the dot's range and step, and write the same prop */
  assert.match(inspector, /label=\{t\('inspector\.fadeInTension'\)\} word value=\{commonCurve\(0\)\} min=\{-1\} max=\{1\} step=\{0\.01\}/);
  assert.match(inspector, /label=\{t\('inspector\.fadeOutTension'\)\} word value=\{commonCurve\(1\)\} min=\{-1\} max=\{1\} step=\{0\.01\}/);
  assert.match(inspector, /Math\.max\(-1, Math\.min\(1, Math\.round\(apply\(was\[i\]\) \* 100\) \/ 100\)\)/);
  assert.match(inspector, /prop: 'fadeCurve', value: next/);
  assert.match(inspector, /if \(!b\.clipId \|\| !fades\?\.has\(b\.clipId\)\) return \[\];/);
  /* every label the new fields and actions use is present in all five languages */
  for (const lang of ['en', 'es', 'ja', 'ko', 'zh-CN']) {
    const texts = readFileSync(new URL(`../i18n/${lang}.ts`, import.meta.url), 'utf8');
    assert.match(texts, /crossfadeSmooth:/);
    assert.match(texts, /fadeInTension:/);
    assert.match(texts, /fadeOutTension:/);
    assert.match(texts, /"crossfade-tension-up":/);
    assert.match(texts, /"crossfade-tension-down":/);
  }
});
