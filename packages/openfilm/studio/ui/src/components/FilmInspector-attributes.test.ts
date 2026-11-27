/** The element-attribute section: the same next-Overrides path, a written key whitelist, and a minimal patch. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  ATTR_MAX_VALUE, attrPatch, isEditableAttrKey, isEditableAttrValue, mergedAttrRows,
} from '../lib/element-attributes.ts';
import { nextOverrides } from '../lib/film-overrides.ts';

const target = { at: 'div.hero' };
const uiRoot = fileURLToPath(new URL('../../', import.meta.url));

test('only descriptive attributes pass the front-end key whitelist', () => {
  for (const key of ['data-title', 'data-role', 'aria-label', 'class', 'alt', 'title', 'role']) {
    assert.equal(isEditableAttrKey(key), true, `${key} is editable`);
  }
  for (const key of ['id', 'data-eid', 'data-source', 'data-origin', 'data-openfilm-copy', 'onclick', 'style', 'src', 'DATA-title']) {
    assert.equal(isEditableAttrKey(key), false, `${key} is refused`);
  }
  assert.equal(isEditableAttrValue('hello'), true);
  assert.equal(isEditableAttrValue(' javascript:alert(1)'), false);
  assert.equal(isEditableAttrValue('data:text/html,x'), false);
  assert.equal(isEditableAttrValue('a\u0000b'), false);
  assert.equal(isEditableAttrValue(' x '), false);
  assert.equal(isEditableAttrValue('a'.repeat(ATTR_MAX_VALUE)), true);
  assert.equal(isEditableAttrValue('a'.repeat(ATTR_MAX_VALUE + 1)), false);
  assert.equal(isEditableAttrValue(''), true);
});

test('the merged view lays the override over the page and a patch names only the changed key', () => {
  const rows = mergedAttrRows(
    { 'data-title': 'page', class: 'card', alt: 'old' },
    { 'data-title': 'written', class: null },
  );
  assert.deepEqual(rows.map((r) => [r.key, r.value]), [['alt', 'old'], ['class', null], ['data-title', 'written']]);
  assert.deepEqual(attrPatch(rows, 'data-title', 'next'), { 'data-title': 'next' });
  assert.equal(attrPatch(rows, 'data-title', 'written'), null);
  assert.deepEqual(attrPatch(rows, 'class', null), null);
  assert.deepEqual(attrPatch(rows, 'alt', null), { alt: null });
});

test('a one-key patch reaches nextOverrides as an attribute tombstone and leaves the rest alone', () => {
  const base = nextOverrides(undefined, target, {
    attrs: { class: 'card', 'data-title': 'hello' },
  });
  const changed = nextOverrides(base, target, { attrs: { 'data-title': null } });
  assert.deepEqual(changed, [{ at: target.at, attrs: { class: 'card', 'data-title': null } }]);
  /* deleting the last attribute keeps the override, with the tombstone, so the page does not draw it again */
  const cleared = nextOverrides(changed, target, { attrs: { class: null } });
  assert.deepEqual(cleared, [{ at: target.at, attrs: { class: null, 'data-title': null } }]);
});

test('the section is rendered for a layer that can be written, and not for a read-only panel', async () => {
  const server = await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  try {
    const { FilmInspector } = await server.ssrLoadModule('/src/components/FilmInspector.tsx');
    const element = {
      kind: 'box', loc: 'div.hero', label: 'hero', clipLoc: '0.1', clipId: 'page',
      attrs: { 'data-title': 'page' }, style: {},
    };
    const base = {
      element, width: 300,
      onEditStyle: async () => null, onPreviewStyle: () => {}, onEditText: async () => null,
    };
    const editable = renderToStaticMarkup(React.createElement(FilmInspector, {
      ...base, onEditOverride: async () => null,
    }));
    assert.match(editable, /data-section="element-attributes"/);
    assert.match(editable, /data-title/);
    const readOnly = renderToStaticMarkup(React.createElement(FilmInspector, base));
    assert.doesNotMatch(readOnly, /data-section="element-attributes"/);
  } finally {
    await server.close();
  }
});
