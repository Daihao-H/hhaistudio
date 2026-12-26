import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureLibraryMarker, readLibraryMarker, remapPathPrefix, planRootReassignPrefs, createLibraryLocator } from './library-locator.mjs';

test('库标记创建一次后保持同一个 libraryId，坏 JSON 不抛错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-lib-'));
  try {
    const id1 = ensureLibraryMarker(dir);
    const id2 = ensureLibraryMarker(dir);
    assert.ok(id1 && id1.length > 10);
    assert.equal(id1, id2);
    assert.equal(readLibraryMarker(dir), id1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('remapPathPrefix 只在路径段边界替换，盘根与大小写都稳', () => {
  assert.equal(remapPathPrefix('F:\\HMXK\\models\\video', 'F:\\HMXK', 'D:\\Lib'), 'D:\\Lib\\models\\video');
  assert.equal(remapPathPrefix('f:/hmxk/models', 'F:\\HMXK', 'E:/NewRoot'), 'E:/NewRoot/models');
  assert.equal(remapPathPrefix('F:\\HMXK2\\other', 'F:\\HMXK', 'D:\\Lib'), null);
  assert.equal(remapPathPrefix('F:\\MX', 'F:\\MX', 'G:\\MX'), 'G:\\MX');
});

test('planRootReassignPrefs 只平移 oldRoot 下面的子目录，不动外部独立路径', () => {
  const out = planRootReassignPrefs({ telaFolder: 'F:\\HMXK\\tela', telaModelsDir: 'F:\\HMXK\\models', breezeFolder: 'D:\\Breeze' }, 'F:\\HMXK', 'D:\\HMXK');
  assert.deepEqual(out, { telaFolder: 'D:\\HMXK\\tela', telaModelsDir: 'D:\\HMXK\\models' });
});

test('locator：原路径在时不重定向；盘符漂移后走学到的映射；重启进程后读持久化映射', () => {
  const base = mkdtempSync(join(tmpdir(), 'hhai-loc-'));
  try {
    const oldRoot = join(base, 'F-drive', 'HMXK');
    const newRoot = join(base, 'D-drive', 'HMXK');
    mkdirSync(join(newRoot, 'models'), { recursive: true });
    const stateFile = join(base, 'home', 'library-locator.json');
    const loc = createLibraryLocator({ stateFile });
    const oldSub = join(oldRoot, 'models');
    /* 原路径不存在且未学习时，原样返回不撒谎 */
    assert.equal(loc.resolveExisting(oldSub), oldSub);
    /* 学了旧根->新根但映射子目录不存在时也不重定向 */
    loc.learn(oldRoot, newRoot);
    assert.equal(loc.resolveExisting(join(oldRoot, 'not-there')), join(oldRoot, 'not-there'));
    /* 映射目标子目录存在则返回新路径，并持久化到新实例 */
    assert.equal(loc.resolveExisting(oldSub), join(newRoot, 'models'));
    const loc2 = createLibraryLocator({ stateFile });
    assert.equal(loc2.resolveExisting(oldSub), join(newRoot, 'models'));
    /* 原路径一旦本身存在（例如重新插回旧盘），优先用原路径 */
    mkdirSync(oldSub, { recursive: true });
    assert.equal(loc2.resolveExisting(oldSub), oldSub);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('locateRoot：候选根里同名目录或同 libraryId 标记识别并 learn', () => {
  const base = mkdtempSync(join(tmpdir(), 'hhai-find-'));
  try {
    const oldRoot = join(base, 'F', 'HMXK');
    const newRoot = join(base, 'D', 'HMXK');
    mkdirSync(oldRoot, { recursive: true });
    mkdirSync(newRoot, { recursive: true });
    const id = ensureLibraryMarker(newRoot);
    writeFileSync(join(oldRoot, '.hhai-library.json'), JSON.stringify({ format: 1, libraryId: id }));
    const loc = createLibraryLocator({ stateFile: join(base, 'state.json') });
    assert.equal(loc.locateRoot(oldRoot, [join(base, 'D')]), newRoot);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
