import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cssTextOfEffects } from './render.mjs';

const source = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

test('no effects means no stylesheet at all — an ordinary export is byte-for-byte unchanged', () => {
  assert.equal(cssTextOfEffects(undefined), '');
  assert.equal(cssTextOfEffects([]), '');
  assert.equal(cssTextOfEffects([{ clipId: 'c1', set: {} }]), '');
});

test('each clip gets its own id-targeted rule, with the effect properties forced (E-10b)', () => {
  const css = cssTextOfEffects([
    { clipId: 'clip-1', set: { filter: 'brightness(1.2) drop-shadow(0 4px 8px #0008)', '-webkit-mask-image': 'none' } },
    { clipId: 'clip-2', set: { 'box-shadow': 'inset 0 2px 4px #0006' } },
  ]);
  assert.match(css, /\[id="clip-1"\]/);
  assert.match(css, /filter: brightness\(1\.2\) drop-shadow\([^)]*\) !important/);
  assert.match(css, /clip-2/);
  assert.match(css, /box-shadow: inset/);
  /* no opacity: the renderer's own fades are never overridden by an effect */
  assert.doesNotMatch(css, /opacity/);
});

test('a null value removes a property rather than setting a literal "null"', () => {
  const css = cssTextOfEffects([{ clipId: 'c', set: { 'box-shadow': null } }]);
  assert.match(css, /box-shadow: revert !important/);
  assert.doesNotMatch(css, /null/);
});

test('odd ids and hostile values cannot break out of the rule', () => {
  /* a quote in the id is escaped in the attribute selector */
  const ok = cssTextOfEffects([{ clipId: 'a"b', set: { filter: 'blur(2px)' } }]);
  assert.match(ok, /\[id="a\\"b"\]/);
  /* a value that could close the rule, and an invalid property, are both dropped — no smuggled declaration */
  const css = cssTextOfEffects([{ clipId: 'c', set: { filter: 'blur(2px) } body { display:none', 'x;y': 'z' } }]);
  assert.equal(css, '');
});

test('the renderer injects the stylesheet after the pages open; the server carries fxCss to every render', () => {
  const render = source('./render.mjs');
  assert.match(render, /cssTextOfEffects\(opts\.fxCss\)/, 'the computed CSS is actually injected, not just built');
  assert.match(render, /addStyleTag\(\{ content: fxCssText \}\)/, 'it reaches the drawing pages');
  const exports = source('../studio/server/exports.mjs');
  assert.match(exports, /\.\.\.\(fxCss\.length \? \{ fxCss \} : \{\}\)/, 'renderTo forwards fxCss');
  const center = source('../studio/ui/src/components/export/ExportCenter.tsx');
  assert.match(center, /props\.fxCss\?\.\(\)/, 'the dialog reads it when building the request');
  assert.equal((center.match(/\.\.\.fx\(\)/g) ?? []).length, 6, 'every picture-rendering request carries it (a still and a slide too, E-10d)');
});
