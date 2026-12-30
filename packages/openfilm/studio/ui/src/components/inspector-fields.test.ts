/** The number field as it is drawn: + / − beside it, and no drag cursor until Alt is down. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));

/* The field components, loaded through Vite as the app loads them: one server for the file, closed after it. */
let server: ViteDevServer | undefined;
async function fields(): Promise<Record<string, any>> {
  server ??= await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  return server.ssrLoadModule('/src/components/inspector-fields.tsx');
}
after(async () => { await server?.close(); });

test('the number field steps by + and − buttons, drawn as those glyphs and kept out of the Tab order', async () => {
  const { NumField } = await fields();
  const markup = renderToStaticMarkup(React.createElement(NumField, {
    label: 'Width', value: 10, step: 2, unit: '%', onCommit: () => {},
  }));
  assert.match(markup, /aria-label="Width \+"/);
  assert.match(markup, /aria-label="Width −"/);
  assert.match(markup, /lucide-plus/, 'the up chevron is a + now');
  assert.match(markup, /lucide-minus/, 'the down chevron is a − now');
  assert.doesNotMatch(markup, /lucide-chevron-up|lucide-chevron-down/);
  /* a mouse convenience, not a stop on the way through a panel by keyboard */
  assert.equal((markup.match(/tabindex="-1"/g) ?? []).length, 2);
  assert.match(markup, /data-insp-field/);
  assert.match(markup, /type="text"/);
});

test('the stepper floats over the field instead of holding a column, and the unit gives way when it is narrow', async () => {
  const { NumField } = await fields();
  const markup = renderToStaticMarkup(React.createElement(NumField, {
    label: 'Opacity', value: 100, step: 1, unit: '%', onCommit: () => {},
  }));
  assert.match(markup, /@container/, 'the field is the container the unit is measured against');
  assert.match(markup, /class="absolute right-0 top-0[^"]*w-\[13px\][^"]*"/, 'the stepper no longer takes 13px out of the value row');
  assert.match(markup, /data-insp-field[^>]*min-w-0[^>]*min-w-\[56px\]/, 'the number keeps a readable minimum width');
  assert.match(markup, /@max-\[110px\]:hidden/, 'the unit leaves before the number is cut');
});

test('no drag cursor until Alt is down — the number field and the type measure alike', async () => {
  const { NumField, MetricField } = await fields();
  const markup = [
    renderToStaticMarkup(React.createElement(NumField, { label: 'Width', value: 10, onCommit: () => {} })),
    renderToStaticMarkup(React.createElement(MetricField, {
      label: 'Line height', prefix: 'LH', kind: 'line-height', value: { n: 1.4, unit: '' },
      onPreview: () => {}, onCommit: () => {}, onRevert: () => {},
    })),
  ].join('\n');
  assert.doesNotMatch(markup, /cursor-ew-resize/, 'a sideways cursor on hover would say "drag me" all the time');
  /* the marks are still there to be pressed (and to focus the field by a plain click) */
  assert.equal((markup.match(/touch-none/g) ?? []).length, 2);
});

test('a disabled number field keeps its buttons, disabled, so a step cannot be clicked through', async () => {
  const { NumField } = await fields();
  const markup = renderToStaticMarkup(React.createElement(NumField, {
    label: 'Rotation', value: 0, disabled: true, onCommit: () => {},
  }));
  assert.match(markup, /aria-label="Rotation \+"[^>]*disabled/);
  assert.match(markup, /aria-label="Rotation −"[^>]*disabled/);
});

test('a slider that names its neutral hands it to the number as the Alt default; an unnamed one just fills from the low end', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(fileURLToPath(new URL('./inspector-fields.tsx', import.meta.url)), 'utf8');
  /* Alt + a press in the number puts the named neutral back — the same value a double-click on the slider goes to, so
     the two gestures on one row agree (a loudness reads 0 dB again, not the −60 dB end of its range) */
  assert.match(source, /\{\.\.\.\(neutralGiven != null \? \{ def: neutralGiven \} : \{\}\)\}/);
  assert.match(source, /const neutral = neutralGiven \?\? min;/);
});
