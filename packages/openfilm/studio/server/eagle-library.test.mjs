import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createEagleFolder, isEagleLibrary, readEagleFolders, scanEagleLibrary, scanEagleLibraryParallel } from './lib/eagle-library.mjs';

const forward = (value) => value.replace(/\\/g, '/');

function library(name) {
  return mkdtempSync(join(tmpdir(), `of-eagle-${name}-`));
}

function infoItem(root, { id, name: soundName, ext = 'wav', folders = [], tags = [], duration = 2.4, bytes = 'RIFF' }) {
  const dir = join(root, 'images', `${id}.info`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.${ext}`), bytes);
  writeFileSync(join(dir, 'metadata.json'), JSON.stringify({
    id, name: soundName, ext, folders, tags, duration,
  }));
}

test('a real .library item keeps its name, Eagle category and tags', () => {
  const root = library('object');
  try {
    writeFileSync(join(root, 'metadata.json'), JSON.stringify({
      folders: [{ id: 'f1', name: '电影音效', children: [{ id: 'f2', name: '环境', children: [] }] }],
    }));
    infoItem(root, { id: 'a1', name: '雨夜街道', folders: ['f2'], tags: ['雨', '电影音效', '夜'] });
    const found = scanEagleLibrary(root);
    assert.equal(isEagleLibrary(root), true);
    assert.deepEqual(found.folders, ['电影音效', '电影音效/环境']);
    assert.equal(found.items.length, 1);
    assert.equal(found.items[0].name, '雨夜街道');
    assert.deepEqual(found.items[0].folders, ['电影音效/环境']);
    assert.deepEqual(found.items[0].tags, ['雨', '夜']);
    assert.equal(found.items[0].duration, 2.4);
    assert.ok(found.items[0].path.startsWith(forward(root)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an exported array library resolves relative paths and reads milliseconds', () => {  const root = library('array');
  try {
    mkdirSync(join(root, 'files'), { recursive: true });
    writeFileSync(join(root, 'files', 'boom.mp3'), 'ID3');
    writeFileSync(join(root, 'metadata.json'), JSON.stringify([
      { id: 'b1', name: '爆炸', ext: 'mp3', path: 'files/boom.mp3', folders: [], tags: ['冲击'], duration: 1800 },
      { id: 'b2', name: '画面', ext: 'png', path: 'files/boom.mp3', duration: 0 },
    ]));
    const found = scanEagleLibrary(root);
    assert.equal(found.arrayLayout, true);
    assert.equal(found.items.length, 1);
    assert.equal(found.items[0].name, '爆炸');
    assert.equal(found.items[0].duration, 1.8);
    assert.deepEqual(found.items[0].tags, ['冲击']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the folder rail reads only the tree, and the parallel scan sees the same rows', async () => {
  const root = library('parallel');
  try {
    writeFileSync(join(root, 'metadata.json'), JSON.stringify({
      folders: [{ id: 'f1', name: '分类', children: [] }],
    }));
    infoItem(root, { id: 'p1', name: '并行音效', folders: ['f1'] });
    const sync = scanEagleLibrary(root);
    const parallel = await scanEagleLibraryParallel(root, { maxAgeMs: 0 });
    assert.deepEqual(parallel.items, sync.items);
    assert.deepEqual(parallel.folders, sync.folders);
    assert.deepEqual(readEagleFolders(root), ['分类']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a new category is written into Eagle metadata, and a duplicate is refused', () => {
  const root = library('folders');
  try {
    writeFileSync(join(root, 'metadata.json'), JSON.stringify({ folders: [{ id: 'f1', name: '已有', children: [] }] }));
    const done = createEagleFolder(root, '已有/子类');
    assert.equal(done.folder, '已有/子类');
    const written = JSON.parse(readFileSync(join(root, 'metadata.json'), 'utf8'));
    assert.equal(written.folders[0].children[0].name, '子类');
    assert.throws(() => createEagleFolder(root, '已有/子类'), /已存在/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
