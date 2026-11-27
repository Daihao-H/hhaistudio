import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer, transformWithEsbuild } from 'vite';
import tailwind from '@tailwindcss/vite';
import { chromium, type Browser, type Page } from 'playwright-core';

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));
const fixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { TimeRemapField } from '/src/components/TimeRemapField.tsx';
import { TimeRemapOverlay } from '/src/components/TimeRemapOverlay.tsx';
import { readTimeRemapPointsClipboard } from '/src/lib/time-remap-clipboard.ts';
import '/src/globals.css';
const point = (id, outTime, srcTime, dy = 0) => ({ id, outTime, srcTime,
  inHandle: { dx: 0.25, dy }, outHandle: { dx: 0.25, dy },
  inType: 'bezier', outType: 'bezier' });
const curve = { clipId: 'source', enable: true, interpMode: 'optical', reverse: false, audioFollow: true,
  keyframes: [point('start', 0, 0, .1), point('a', 1, .5, .2), point('b', 2, 1.5, -.1), point('end', 4, 4, -.2)] };
const target = { ...curve, clipId: 'target', interpMode: 'blend', audioFollow: false,
  keyframes: [point('target-start', 0, 0), point('target-end', 4, 4)] };
window.remapTest = { field: curve, overlay: target, commits: [], previews: [], selected: null };
function App() {
  const [field, setField] = React.useState(curve);
  const [overlay, setOverlay] = React.useState(target);
  const [selected, setSelected] = React.useState(null);
  const s = window.remapTest;
  s.field = field; s.overlay = overlay; s.selected = selected;
  s.renderField = (value, atOutTime) => setField(value);
  s.renderOverlay = (value) => setOverlay(value);
  s.readPoints = readTimeRemapPointsClipboard;
  const t = (key) => ({ 'inspector.timeRemap': 'Time Remap', 'inspector.timeRemapGraph': 'Curve',
    'inspector.timeRemapEnable': 'Enable', 'inspector.timeRemapInterpolation': 'Interpolation',
    'inspector.timeRemapNearest': 'Nearest', 'inspector.timeRemapBlend': 'Blend', 'inspector.timeRemapOptical': 'Optical',
    'inspector.timeRemapAudioFollow': 'Audio follows', 'inspector.timeRemapReset': 'Reset to 100%',
    'inspector.timeRemapHint': 'Curve hint', 'inspector.timeRemapOutput': 'Output', 'inspector.timeRemapSource': 'Source',
    'inspector.timeRemapKeyframe': 'Keyframe', 'inspector.timeRemapInHandle': 'In handle', 'inspector.timeRemapOutHandle': 'Out handle',
    'inspector.timeRemapOpticalFallback': 'Optical flow falls back to frame blending in the current preview and export.',
    'inspector.timeRemapCopyCurve': 'Copy curve', 'inspector.timeRemapResetPrevious': 'Reset preceding segment',
    'inspector.timeRemapResetNext': 'Reset following segment' }[key] ?? key);
  return <div style={{ width: 360, padding: 12 }}>
    <TimeRemapField t={t} remap={field} sourceLength={4} lengthMs={4000} atOutTime={1.25}
      onSelectionChange={(id) => { s.selected = id; setSelected(id); }}
      onPreview={(value) => s.previews.push(value)}
      onCommit={(value) => { s.commits.push(structuredClone(value)); setField(value); }} />
    <div style={{ position: 'relative', width: 320, height: 70, marginTop: 16 }}>
      <TimeRemapOverlay remap={overlay} graphDuration={4} sourceLength={4} width={320} height={70}
        selectedId={selected} onSelect={(id) => { s.selected = id; setSelected(id); }} label="Remap overlay"
        onPreview={(value) => s.previews.push(value)}
        onCommit={(value) => { s.commits.push(structuredClone(value)); setOverlay(value); }} />
    </div>
  </div>;
}
createRoot(document.getElementById('root')).render(React.createElement(App));
`;
const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}#root{padding:20px}</style></head>
<body><div id="root"></div><script type="module" src="/__remap-fixture.tsx"></script></body></html>`;

async function openFixture() {
  const server = await createServer({
    root: uiRoot, configFile: false,
    resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
    esbuild: { jsx: 'automatic' }, logLevel: 'error', server: { host: '127.0.0.1', port: 0 },
    plugins: [tailwind(), {
      name: 'remap-test-fixture',
      resolveId(id: string) { if (id === '/__remap-fixture.tsx') return '\0remap-fixture'; },
      load(id: string) { if (id === '\0remap-fixture') return fixtureModule; },
      async transform(code: string, id: string) {
        if (id === '\0remap-fixture') return transformWithEsbuild(code, id, { loader: 'tsx', jsx: 'automatic' });
      },
      configureServer(vite) {
        vite.middlewares.use('/__remap-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 900, height: 700 }, reducedMotion: 'reduce' });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(`${server.resolvedUrls!.local[0]}__remap-test__`);
    await page.locator('[data-time-remap-graph]').waitFor({ state: 'visible' });
    return { page, errors, close: async () => { await browser?.close(); await server.close(); } };
  } catch (error) { await browser?.close(); await server.close(); throw error; }
}

test('field reset preserves the remap settings and optical mode explains preview/export fallback', async () => {
  const f = await openFixture();
  try {
    assert.match(await f.page.locator('[data-time-remap-field]').innerText(), /current preview and export/);
    await f.page.getByRole('button', { name: 'Reset to 100%' }).click();
    const reset = await f.page.evaluate(() => window.remapTest.commits.at(-1));
    assert.equal(reset.clipId, 'source');
    assert.equal(reset.interpMode, 'optical');
    assert.equal(reset.audioFollow, true);
    assert.equal(reset.enable, true);
    assert.deepEqual(reset.keyframes.map((point) => [point.outTime, point.srcTime]), [[0, 0], [4, 4]]);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('an endpoint can be copied, pasted at the output cursor with fresh ids, and pasted across graphs', async () => {
  const f = await openFixture();
  try {
    await f.page.locator('[data-time-remap-point="0"]').focus();
    await f.page.keyboard.press('Control+c');
    assert.equal(await f.page.evaluate(() => window.remapTest.readPoints()?.keyframes[0]?.id), 'start');
    await f.page.evaluate(() => window.remapTest.renderField(window.remapTest.overlay));
    await f.page.locator('[data-time-remap-point="1"]').focus();
    assert.match(await f.page.evaluate(() => document.activeElement?.outerHTML ?? ''), /data-time-remap-point/);
    await f.page.locator('[data-time-remap-point="1"]').dispatchEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true });
    await f.page.waitForFunction(() => window.remapTest.field.keyframes.length === 3);
    const field = await f.page.evaluate(() => window.remapTest.field);
    assert.deepEqual(field.keyframes.map((point) => point.outTime), [0, 1.25, 4]);
    assert.equal(field.keyframes[1].srcTime, 0);
    assert.equal(field.keyframes[1].outHandle.dy, 0.1);
    assert.ok(!['start', 'target-start', 'target-end'].includes(field.keyframes[1].id));

    await f.page.locator('[data-time-remap-point="1"]').focus();
    await f.page.keyboard.press('Control+c');
    await f.page.locator('[data-time-remap-overlay]').focus();
    await f.page.locator('[data-time-remap-overlay]').dispatchEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true });
    await f.page.waitForFunction(() => window.remapTest.overlay.keyframes.length === 3);
    const overlay = await f.page.evaluate(() => window.remapTest.overlay);
    assert.equal(overlay.keyframes.length, 3);
    assert.equal(overlay.keyframes[1].outTime, 1.25);
    assert.equal(overlay.keyframes[1].srcTime, 0);
    assert.notEqual(overlay.keyframes[1].id, field.keyframes[1].id);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('preceding and following reset actions change only their one segment and protect endpoints', async () => {
  const f = await openFixture();
  try {
    await f.page.locator('[data-time-remap-point="1"]').focus();
    await f.page.getByRole('button', { name: 'Reset preceding segment' }).click();
    let value = await f.page.evaluate(() => window.remapTest.field);
    assert.equal(value.keyframes.length, 4);
    assert.equal(value.keyframes[0].outType, 'linear');
    assert.equal(value.keyframes[1].inType, 'linear');
    assert.equal(value.keyframes[1].outType, 'bezier');
    assert.equal(value.keyframes[2].inType, 'bezier');
    await f.page.getByRole('button', { name: 'Reset following segment' }).click();
    value = await f.page.evaluate(() => window.remapTest.field);
    assert.equal(value.keyframes.length, 4);
    assert.equal(value.keyframes[1].outType, 'linear');
    assert.equal(value.keyframes[2].inType, 'linear');
    assert.equal(value.keyframes[2].outType, 'bezier');
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});
