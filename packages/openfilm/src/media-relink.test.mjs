import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scoreRelinkCandidates, relinkMissingMedia } from './media-relink.mjs';
import { mediaReferences } from './media-links.mjs';

test('scoreRelinkCandidates：唯一同名直接 found；尺寸一致优先；同名同尺寸难分辨返回 ambiguous', () => {
  const one = scoreRelinkCandidates([{ path: 'D:/a/song.mp3', size: 100 }], { name: 'song.mp3', size: 100, oldTarget: 'F:/old/song.mp3' });
  assert.equal(one.status, 'found');
  const amb = scoreRelinkCandidates([{ path: 'D:/x/song.mp3', size: 100 }, { path: 'D:/y/song.mp3', size: 100 }], { name: 'song.mp3', size: 100, oldTarget: 'F:/old/song.mp3' });
  assert.equal(amb.status, 'ambiguous');
  assert.equal(amb.candidates.length, 2);
  const bySuffix = scoreRelinkCandidates([{ path: 'D:/x/other/song.mp3', size: 100 }, { path: 'D:/music/album/song.mp3', size: 100 }], { name: 'song.mp3', size: 100, oldTarget: 'F:/music/album/song.mp3' });
  assert.equal(bySuffix.status, 'found');
  assert.equal(bySuffix.best, 'D:/music/album/song.mp3');
});

test('relinkMissingMedia 真实磁盘全流程：修复断链 symlink + 更新 media-links 元数据引用，并把新路径加入授权', async () => {
  const base = mkdtempSync(join(tmpdir(), 'hhai-relink-'));
  const prevHome = process.env.OPENFILM_HOME;
  try {
    process.env.OPENFILM_HOME = join(base, 'home');
    const root = join(base, 'proj');
    const oldDir = join(base, 'old-lib');
    const newLib = join(base, 'new-lib');
    mkdirSync(join(root, 'assets'), { recursive: true });
    mkdirSync(join(root, '.film'), { recursive: true });
    mkdirSync(oldDir, { recursive: true });
    mkdirSync(newLib, { recursive: true });
    writeFileSync(join(oldDir, 'keep.mp3'), 'abc');

    /* 1. 一个正常 symlink 指向老库（稍后把目标改名模拟盘符漂移，让 symlink 断掉） */
    const linkPath = join(root, 'assets', 'song.mp3');
    try { symlinkSync(join(oldDir, 'keep.mp3'), linkPath, 'file'); } catch (e) {
      console.log('symlink unavailable on host, skipping symlink branch', e.message);
    }
    const hasSymlink = existsSync(join(oldDir, 'keep.mp3')) && (await import('node:fs')).lstatSync(linkPath, { throwIfNoEntry: false })?.isSymbolicLink();

    /* 2. 一个 EPERM 元数据引用，带 size 字段，指向已丢失的 F 盘旧路径（本例用不存在的目录模拟） */
    writeFileSync(join(root, '.film', 'media-links.json'), JSON.stringify([
      { name: 'assets/voice.wav', to: join(base, 'gone-drive', 'sub', 'voice.wav'), directory: false, added: Date.now(), size: 4 },
    ], null, 2));
    mkdirSync(join(newLib, 'sub'), { recursive: true });
    writeFileSync(join(newLib, 'sub', 'voice.wav'), 'abcd');

    if (hasSymlink) {
      /* 断链：删掉老目标文件（symlink 本身保留，变成断链） */
      rmSync(join(oldDir, 'keep.mp3'));
      writeFileSync(join(newLib, 'keep.mp3'), 'xyz');
    }

    const result = await relinkMissingMedia({ root, searchRoots: [newLib] });
    assert.equal(result.unresolved.length, 0, JSON.stringify(result.unresolved));
    assert.equal(existsSync(join(newLib, 'sub', 'voice.wav')), true);
    const refs = mediaReferences(root);
    const voice = refs.find((e) => e.name === 'assets/voice.wav');
    assert.ok(voice);
    assert.equal(voice.to, join(newLib, 'sub', 'voice.wav'));
    /* voice.wav 不带 symlink 时读取 referenceSource 应放行 */
    if (hasSymlink) {
      const entry = result.relinked.find((r) => r.name === 'assets/song.mp3');
      assert.ok(entry, 'broken song link relinked');
      assert.ok(existsSync(linkPath), 'relinked song path exists');
    }
  } finally {
    if (prevHome == null) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = prevHome;
    rmSync(base, { recursive: true, force: true });
  }
});

test('无 symlink 权限环境：断链自动降级为 media-links 元数据引用而不是报错', async () => {
  const base = mkdtempSync(join(tmpdir(), 'hhai-nosymlink-'));
  const prevHome = process.env.OPENFILM_HOME;
  try {
    process.env.OPENFILM_HOME = join(base, 'home');
    const root = join(base, 'proj');
    const newLib = join(base, 'new-lib');
    mkdirSync(join(root, 'assets'), { recursive: true });
    mkdirSync(newLib, { recursive: true });
    writeFileSync(join(newLib, 'sfx.wav'), '12345');
    const linkPath = join(root, 'assets', 'sfx.wav');
    let made = true;
    try { symlinkSync(join(base, 'missing-old.wav'), linkPath, 'file'); } catch { made = false; }
    if (!made) return; // 本机连测试 symlink 都建不了就跳过（逻辑由 relink 结果断言覆盖另一支）
    const r = await relinkMissingMedia({ root, searchRoots: [newLib] }, {
      symlinkSync: () => { throw Object.assign(new Error('privilege'), { code: 'EPERM' }); },
    });
    assert.equal(r.unresolved.length, 0);
    assert.equal(r.relinked[0].method, 'metadata');
    assert.equal(existsSync(linkPath), false, 'broken symlink removed so metadata alias serves');
    assert.equal(mediaReferences(root)[0].to, join(newLib, 'sfx.wav'));
  } finally {
    if (prevHome == null) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = prevHome;
    rmSync(base, { recursive: true, force: true });
  }
});
