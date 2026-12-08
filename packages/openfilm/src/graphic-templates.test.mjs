// @ts-check
/**
 * 工程里的图形模板（src/graphic-templates.mjs）：存、取、拿掉，以及坏文件不许把功能打挂。
 *
 * 这里钉的是**工程自己的那一半**：模板跟着工程走（在 `.film/graphic-templates.json`）、写回去是整个文件换掉、
 * 读回来的东西都当别人写的（一个坏条目当没有）、名字不合当场说清楚。
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATE_FILE, readStyles, readTemplates, removeStyle, removeTemplate, saveStyle, saveTemplate, templatesFile } from './graphic-templates.mjs';

/** 一个空的工程文件夹。 */
const root = () => mkdtempSync(join(tmpdir(), 'hhai-graphic-templates-'));

const scene = { version: 1, layers: [{ id: 'title', type: 'text', name: 'title', visible: true, locked: false, transform: {}, appearance: { strokes: [], shadows: [] } }] };

test('a template is stored in the project itself, and read back', () => {
  const dir = root();
  try {
    const saved = saveTemplate(dir, { name: 'Lower third', params: [{ param: 'title', type: 'text', layerId: 'title' }], scene });
    assert.ok(saved.id, 'the template gets an id');
    assert.equal(saved.name, 'Lower third');
    /* the file is in the project's own folder */
    assert.equal(templatesFile(dir), join(dir, '.film', 'graphic-templates.json'));
    const onDisk = JSON.parse(readFileSync(join(dir, '.film', 'graphic-templates.json'), 'utf8'));
    assert.equal(onDisk.version, 1);
    assert.equal(onDisk.items.length, 1);
    assert.equal(onDisk.items[0].name, 'Lower third');
    /* and it is read back */
    const read = readTemplates(dir);
    assert.equal(read.length, 1);
    assert.equal(read[0].id, saved.id);
    assert.equal(read[0].params[0].param, 'title');
    assert.equal(read[0].params[0].type, 'text');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a template that is taken away is gone, and taking away one that is not there changes nothing', () => {
  const dir = root();
  try {
    const one = saveTemplate(dir, { name: 'One', scene });
    saveTemplate(dir, { name: 'Two', scene });
    assert.equal(readTemplates(dir).length, 2);
    assert.equal(removeTemplate(dir, one.id), true);
    assert.deepEqual(readTemplates(dir).map((t) => t.name), ['Two']);
    assert.equal(removeTemplate(dir, one.id), false, 'there is none to take away');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a file that is broken, or an entry that is not a template, is no template', () => {
  const dir = root();
  try {
    mkdirSync(join(dir, '.film'), { recursive: true });
    writeFileSync(join(dir, TEMPLATE_FILE), 'not json at all', 'utf8');
    assert.deepEqual(readTemplates(dir), []);
    writeFileSync(join(dir, TEMPLATE_FILE), JSON.stringify({ version: 1, items: 'nope' }), 'utf8');
    assert.deepEqual(readTemplates(dir), []);
    writeFileSync(join(dir, TEMPLATE_FILE), JSON.stringify({
      version: 1,
      items: [
        { id: 'bad id!', name: 'Bad id', scene },
        { id: 'ok', name: '', scene },
        { id: 'ok2', name: 'No scene' },
        { id: 'good', name: 'Good', scene },
      ],
    }), 'utf8');
    const read = readTemplates(dir);
    assert.deepEqual(read.map((t) => t.id), ['good'], 'only the entry that is a template is kept');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a template with no name is refused, and the refusal says what is wrong', () => {
  const dir = root();
  try {
    assert.throws(() => saveTemplate(dir, { name: '', scene }), (e) => {
      assert.equal(e.code, 'bad-request');
      return true;
    });
    assert.deepEqual(readTemplates(dir), [], 'nothing was written');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a named style is stored in the project itself, and read back', () => {
  const dir = root();
  try {
    const style = { strokes: [{ width: 4, style: 'solid', color: '#00ff00', position: 'center' }], shadows: [] };
    saveStyle(dir, 'brand', style);
    const read = readStyles(dir);
    assert.ok(read.brand, 'the style is there, by its name');
    assert.equal(read.brand.strokes[0].color, '#00ff00');
    /* the style lives in the project’s own file, next to the templates */
    const onDisk = JSON.parse(readFileSync(join(dir, '.film', 'graphic-templates.json'), 'utf8'));
    assert.ok(onDisk.styles.brand, 'the file holds the styles too');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('storing a template does not wipe the project’s styles', () => {
  const dir = root();
  try {
    saveStyle(dir, 'brand', { strokes: [{ width: 4, color: '#00ff00' }], shadows: [] });
    saveTemplate(dir, { name: 'Lower third', scene });
    assert.ok(readStyles(dir).brand, 'the style is still there after a template was stored');
    assert.equal(readTemplates(dir).length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a style that is taken away is gone, and one that is not there changes nothing', () => {
  const dir = root();
  try {
    saveStyle(dir, 'brand', { strokes: [{ width: 4, color: '#00ff00' }], shadows: [] });
    assert.equal(removeStyle(dir, 'brand'), true);
    assert.deepEqual(readStyles(dir), {});
    assert.equal(removeStyle(dir, 'brand'), false, 'there is none to take away');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a style with no name, or no look, is refused, and the refusal says what is wrong', () => {
  const dir = root();
  try {
    assert.throws(() => saveStyle(dir, '', { strokes: [{ width: 4, color: '#00ff00' }], shadows: [] }), (e) => {
      assert.equal(e.code, 'bad-request');
      return true;
    });
    assert.throws(() => saveStyle(dir, 'brand', { strokes: [], shadows: [] }), (e) => {
      assert.equal(e.code, 'bad-request');
      return true;
    });
    assert.deepEqual(readStyles(dir), {}, 'nothing was written');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a style that says only that a layer is a text mask is a style too', () => {
  /* the mark that says "this layer is a text mask" is a mark, not a look — but a style that carries only that mark is
     still a style, and it has to be storable (else the mask cannot be shared between layers) */
  const dir = root();
  try {
    saveStyle(dir, 'mask', { strokes: [], shadows: [], textMask: true });
    const read = readStyles(dir);
    assert.ok(read.mask, 'the style is there, by its name');
    assert.equal(read.mask.textMask, true, 'and it keeps what it says');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a style that is not a style is no style', () => {
  const dir = root();
  try {
    mkdirSync(join(dir, '.film'), { recursive: true });
    writeFileSync(join(dir, TEMPLATE_FILE), JSON.stringify({
      version: 1,
      items: [],
      styles: { good: { strokes: [{ width: 2, color: '#fff' }], shadows: [] }, empty: { strokes: [], shadows: [] }, bad: 'nope' },
    }), 'utf8');
    assert.deepEqual(Object.keys(readStyles(dir)), ['good'], 'only the entry that is a style is kept');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
