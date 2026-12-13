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
    'inspector.timeRemapResetNext': 'Reset following segment', 'inspector.timeRemapPreset': 'Speed preset',
    'inspector.timeRemapChoosePreset': 'Apply speed preset', 'inspector.timeRemapSmooth': 'Smooth tangents',
    'inspector.timeRemapExportCurve': 'Export curve PNG', 'inspector.timeRemapExportFailed': 'Could not export the curve image.' }[key] ?? key);
  return <div style={{ width: 360, padding: 12 }}>
    <div data-testid="first-graph">
      <TimeRemapField t={t} remap={field} sourceLength={4} lengthMs={4000} atOutTime={1.25}
        onSelectionChange={(id) => { s.selected = id; setSelected(id); }}
        onPreview={(value) => s.previews.push(value)}
        onCommit={(value) => { s.commits.push(structuredClone(value)); setField(value); }} />
    </div>
    <div data-testid="second-graph" style={{ marginTop: 16 }}>
      <TimeRemapField t={t} remap={overlay} sourceLength={4} lengthMs={4000} atOutTime={1.25}
        onSelectionChange={(id) => { s.selected = id; setSelected(id); }}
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
    await page.locator('[data-testid="first-graph"] [data-time-remap-graph]').waitFor({ state: 'visible' });
    return { page, errors, close: async () => { await browser?.close(); await server.close(); } };
  } catch (error) { await browser?.close(); await server.close(); throw error; }
}

test('field reset preserves the remap settings and optical mode explains preview/export fallback', async () => {
  const f = await openFixture();
  try {
    assert.match(await f.page.locator('[data-testid="first-graph"] [data-time-remap-field]').innerText(), /current preview and export/);
    await f.page.locator('[data-testid="first-graph"]').getByRole('button', { name: 'Reset to 100%' }).click();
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
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-point="0"]').focus();
    await f.page.keyboard.press('Control+c');
    assert.equal(await f.page.evaluate(() => window.remapTest.readPoints()?.keyframes[0]?.id), 'start');
    await f.page.evaluate(() => window.remapTest.renderField(window.remapTest.overlay));
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-point="1"]').focus();
    assert.match(await f.page.evaluate(() => document.activeElement?.outerHTML ?? ''), /data-time-remap-point/);
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-point="1"]').dispatchEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true });
    await f.page.waitForFunction(() => window.remapTest.field.keyframes.length === 3);
    const field = await f.page.evaluate(() => window.remapTest.field);
    assert.deepEqual(field.keyframes.map((point) => point.outTime), [0, 1.25, 4]);
    assert.equal(field.keyframes[1].srcTime, 0);
    assert.equal(field.keyframes[1].outHandle.dy, 0.1);
    assert.ok(!['start', 'target-start', 'target-end'].includes(field.keyframes[1].id));

    await f.page.locator('[data-testid="first-graph"] [data-time-remap-point="1"]').focus();
    await f.page.keyboard.press('Control+c');
    await f.page.locator('[data-testid="second-graph"] [data-time-remap-graph]').focus();
    await f.page.locator('[data-testid="second-graph"] [data-time-remap-graph]').dispatchEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true });
    await f.page.waitForFunction(() => window.remapTest.overlay.keyframes.length === 3);
    const overlay = await f.page.evaluate(() => window.remapTest.overlay);
    assert.equal(overlay.keyframes.length, 3);
    assert.equal(overlay.keyframes[1].outTime, 1.25);
    assert.equal(overlay.keyframes[1].srcTime, 0);
    assert.notEqual(overlay.keyframes[1].id, field.keyframes[1].id);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('overlay endpoint copying and drag shortcut cancellation stay isolated', async () => {
  const f = await openFixture();
  try {
    await f.page.locator('[data-testid="second-graph"] [data-time-remap-point="0"]').click({ modifiers: ['Control'] });
    await f.page.keyboard.press('Control+c');
    assert.equal(await f.page.evaluate(() => window.remapTest.readPoints()?.keyframes[0]?.id), 'target-start');

    await f.page.evaluate(() => {
      window.remapTest.renderOverlay(window.remapTest.field);
      window.remapTest.commits.length = 0;
    });
    await f.page.waitForFunction(() => window.remapTest.overlay.keyframes.length === 4);
    const box = await f.page.locator('[data-testid="second-graph"] [data-time-remap-point="1"]').boundingBox();
    assert.ok(box);
    await f.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await f.page.mouse.down();
    await f.page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 - 5);
    await f.page.keyboard.press('Delete');
    assert.equal(await f.page.evaluate(() => window.remapTest.overlay.keyframes.length), 4);
    await f.page.mouse.up();
    assert.equal(await f.page.evaluate(() => window.remapTest.commits.length), 1);

    const fieldBox = await f.page.locator('[data-testid="first-graph"] [data-time-remap-graph] [data-time-remap-point="1"]').boundingBox();
    assert.ok(fieldBox);
    await f.page.mouse.move(fieldBox.x + fieldBox.width / 2, fieldBox.y + fieldBox.height / 2);
    await f.page.mouse.down();
    await f.page.mouse.move(fieldBox.x + fieldBox.width / 2 + 10, fieldBox.y + fieldBox.height / 2 - 5);
    await f.page.keyboard.press('Escape');
    await f.page.mouse.up();
    const field = await f.page.evaluate(() => window.remapTest.field);
    assert.equal(field.keyframes[1].outTime, 1);
    assert.equal(field.keyframes[1].srcTime, 0.5);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('a cancelled overlay drag does not swallow Escape in the inspector field', async () => {
  const f = await openFixture();
  try {
    const overlayPoint = f.page.locator('[data-testid="second-graph"] [data-time-remap-point="0"]');
    const overlayBox = await overlayPoint.boundingBox();
    assert.ok(overlayBox);
    await f.page.mouse.move(overlayBox.x + overlayBox.width / 2, overlayBox.y + overlayBox.height / 2);
    await f.page.mouse.down();
    await f.page.mouse.move(overlayBox.x + overlayBox.width / 2 + 10, overlayBox.y + overlayBox.height / 2 - 4);
    await f.page.keyboard.press('Escape');
    await f.page.mouse.up();
    assert.equal(await f.page.evaluate(() => window.remapTest.commits.length), 0);
    assert.equal(await f.page.evaluate(() => window.remapTest.overlay.keyframes[0].outTime), 0);

    const fieldBox = await f.page.locator('[data-testid="first-graph"] [data-time-remap-graph] [data-time-remap-point="1"]').boundingBox();
    assert.ok(fieldBox);
    await f.page.mouse.move(fieldBox.x + fieldBox.width / 2, fieldBox.y + fieldBox.height / 2);
    await f.page.mouse.down();
    await f.page.mouse.move(fieldBox.x + fieldBox.width / 2 + 12, fieldBox.y + fieldBox.height / 2 - 5);
    await f.page.keyboard.press('Escape');
    await f.page.mouse.up();
    const field = await f.page.evaluate(() => window.remapTest.field);
    assert.equal(field.keyframes[1].outTime, 1);
    assert.equal(field.keyframes[1].srcTime, 0.5);
    assert.equal(await f.page.evaluate(() => window.remapTest.commits.length), 0);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('an active inspector field drag consumes Escape before window handlers and cancels without committing', async () => {
  const f = await openFixture();
  try {
    await f.page.evaluate(() => {
      window.remapTest.escapeSeen = false;
      window.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') window.remapTest.escapeSeen = true;
      }, true);
    });
    const box = await f.page.locator('[data-testid="first-graph"] [data-time-remap-graph] [data-time-remap-point="1"]').boundingBox();
    assert.ok(box);
    await f.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await f.page.mouse.down();
    await f.page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 - 5);
    await f.page.keyboard.press('Escape');
    await f.page.mouse.up();
    assert.equal(await f.page.evaluate(() => window.remapTest.escapeSeen), false);
    assert.equal(await f.page.evaluate(() => window.remapTest.commits.length), 0);
    assert.equal(await f.page.locator('[data-testid="first-graph"] [data-time-remap-field]').count(), 1);
    const field = await f.page.evaluate(() => window.remapTest.field);
    assert.equal(field.keyframes[1].outTime, 1);
    assert.equal(field.keyframes[1].srcTime, 0.5);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('field endpoint drag uses viewBox coordinates and changes output duration', async () => {
  const f = await openFixture();
  try {
    const box = await f.page.locator('[data-testid="first-graph"] [data-time-remap-graph] [data-time-remap-point="3"]').boundingBox();
    assert.ok(box);
    await f.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await f.page.mouse.down();
    await f.page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 4 });
    assert.equal(await f.page.evaluate(() => window.remapTest.commits.length), 0);
    await f.page.mouse.up();
    await f.page.waitForFunction(() => window.remapTest.commits.length === 1);
    const field = await f.page.evaluate(() => window.remapTest.field);
    assert.ok(field.keyframes.at(-1).outTime > 4, JSON.stringify(field.keyframes.at(-1)));
    assert.equal(field.keyframes.at(-1).srcTime, 4);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('speed presets, tangent smoothing and curve PNG export work in the field', async () => {
  const f = await openFixture();
  try {
    await f.page.locator('[data-testid="first-graph"]').getByRole('combobox', { name: 'Speed preset' }).selectOption('sCarpet');
    await f.page.waitForFunction(() => window.remapTest.field.keyframes.length === 3);
    const preset = await f.page.evaluate(() => window.remapTest.field);
    assert.equal(preset.enable, true);
    assert.equal(preset.interpMode, 'optical');
    assert.equal(preset.audioFollow, true);
    await f.page.locator('[data-testid="first-graph"]').getByRole('button', { name: 'Smooth tangents' }).click();
    const smooth = await f.page.evaluate(() => window.remapTest.field);
    assert.ok(smooth.keyframes.slice(1, -1).every((point) => point.inType === 'bezier' && point.outType === 'bezier'));
    await f.page.locator('[data-testid="first-graph"]').getByRole('combobox', { name: 'Speed preset' }).selectOption('easeInSlowToFast');
    await f.page.waitForFunction(() => window.remapTest.field.keyframes.length === 2);
    const downloadPromise = f.page.waitForEvent('download');
    await f.page.locator('[data-testid="first-graph"]').getByRole('button', { name: 'Export curve PNG' }).click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), 'time-remap.png');
    const path = await download.path();
    assert.ok(path);
    const { readFile } = await import('node:fs/promises');
    const bytes = await readFile(path);
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('field and overlay support multi-selection, batch delete and endpoint protection', async () => {
  const f = await openFixture();
  try {
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-graph] [data-time-remap-point="1"]').click({ modifiers: ['Control'] });
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-graph] [data-time-remap-point="2"]').click({ modifiers: ['Control'] });
    assert.equal(await f.page.locator('[data-testid="first-graph"] [data-time-remap-graph] [data-time-remap-point][aria-pressed="true"]').count(), 2);
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-graph]').focus();
    await f.page.keyboard.press('Delete');
    try {
      await f.page.waitForFunction(() => window.remapTest.field.keyframes.length === 2, undefined, { timeout: 2000 });
    } catch (error) {
      const state = await f.page.evaluate(() => ({
        active: document.activeElement?.outerHTML?.slice(0, 180),
        selected: window.remapTest.selected,
        ids: window.remapTest.field.keyframes.map((point) => point.id),
        commits: window.remapTest.commits.length,
      }));
      throw new Error(`Batch delete did not commit: ${JSON.stringify(state)}`, { cause: error });
    }
    assert.deepEqual(await f.page.evaluate(() => window.remapTest.field.keyframes.map((point) => point.id)), ['start', 'end']);

    await f.page.evaluate(() => window.remapTest.renderOverlay(window.remapTest.field));
    await f.page.locator('[data-testid="second-graph"] [data-time-remap-point="0"]').click({ modifiers: ['Control'] });
    await f.page.locator('[data-testid="second-graph"] [data-time-remap-point="1"]').click({ modifiers: ['Control'] });
    await f.page.locator('[data-testid="second-graph"] [data-time-remap-graph]').focus();
    await f.page.keyboard.press('Delete');
    assert.equal(await f.page.evaluate(() => window.remapTest.overlay.keyframes.length), 2);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('newly added field points remain multi-selectable after their commits settle', async () => {
  const f = await openFixture();
  try {
    await f.page.locator('[data-testid="first-graph"]').getByRole('button', { name: 'Reset to 100%' }).click();
    await f.page.waitForFunction(() => window.remapTest.field.keyframes.length === 2);
    const graph = f.page.locator('[data-testid="first-graph"] [data-time-remap-graph]');
    const box = await graph.boundingBox();
    assert.ok(box);
    await graph.click({ position: { x: box.width * 0.35, y: box.height * 0.45 }, modifiers: ['Control'] });
    await graph.click({ position: { x: box.width * 0.7, y: box.height * 0.55 }, modifiers: ['Control'] });
    await f.page.waitForFunction(() => window.remapTest.field.keyframes.length === 4);
    await graph.click({ position: { x: 2, y: 2 } });
    assert.equal(await f.page.locator('[data-testid="first-graph"] [data-time-remap-point][aria-pressed="true"]').count(), 0);
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-point="1"]').click({ modifiers: ['Control'] });
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-point="2"]').click({ modifiers: ['Control'] });
    assert.equal(await f.page.locator('[data-testid="first-graph"] [data-time-remap-point][aria-pressed="true"]').count(), 2);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('overlay drags selected keyframes together and commits only on release', async () => {
  const f = await openFixture();
  try {
    await f.page.evaluate(() => {
      window.remapTest.renderOverlay(window.remapTest.field);
      window.remapTest.commits.length = 0;
      window.remapTest.previews.length = 0;
    });
    await f.page.locator('[data-testid="second-graph"] [data-time-remap-point="1"]').click({ modifiers: ['Control'] });
    await f.page.locator('[data-testid="second-graph"] [data-time-remap-point="2"]').click({ modifiers: ['Control'] });
    const before = await f.page.evaluate(() => window.remapTest.overlay.keyframes.map((point) => ({ ...point })));
    const box = await f.page.locator('[data-testid="second-graph"] [data-time-remap-point="1"]').boundingBox();
    assert.ok(box);
    await f.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await f.page.mouse.down();
    await f.page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 - 8, { steps: 4 });
    assert.equal(await f.page.evaluate(() => window.remapTest.commits.length), 0);
    assert.ok(await f.page.evaluate(() => window.remapTest.previews.length > 0));
    await f.page.mouse.up();
    await f.page.waitForFunction(() => window.remapTest.commits.length === 1);
    const after = await f.page.evaluate(() => window.remapTest.overlay.keyframes);
    const outDelta = after[1].outTime - before[1].outTime;
    const srcDelta = after[1].srcTime - before[1].srcTime;
    assert.ok(outDelta > 0 && srcDelta > 0);
    assert.ok(Math.abs((after[2].outTime - before[2].outTime) - outDelta) < 0.002);
    assert.ok(Math.abs((after[2].srcTime - before[2].srcTime) - srcDelta) < 0.002);
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});

test('preceding and following reset actions change only their one segment and protect endpoints', async () => {
  const f = await openFixture();
  try {
    await f.page.locator('[data-testid="first-graph"] [data-time-remap-point="1"]').focus();
    await f.page.locator('[data-testid="first-graph"]').getByRole('button', { name: 'Reset preceding segment' }).click();
    let value = await f.page.evaluate(() => window.remapTest.field);
    assert.equal(value.keyframes.length, 4);
    assert.equal(value.keyframes[0].outType, 'linear');
    assert.equal(value.keyframes[1].inType, 'linear');
    assert.equal(value.keyframes[1].outType, 'bezier');
    assert.equal(value.keyframes[2].inType, 'bezier');
    await f.page.locator('[data-testid="first-graph"]').getByRole('button', { name: 'Reset following segment' }).click();
    value = await f.page.evaluate(() => window.remapTest.field);
    assert.equal(value.keyframes.length, 4);
    assert.equal(value.keyframes[1].outType, 'linear');
    assert.equal(value.keyframes[2].inType, 'linear');
    assert.equal(value.keyframes[2].outType, 'bezier');
    assert.deepEqual(f.errors, []);
  } finally { await f.close(); }
});
