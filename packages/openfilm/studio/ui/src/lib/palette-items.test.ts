import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPaletteRows, filterPaletteCommands, folderRowMatches, moveRowIndex, type PaletteCommand } from './palette-items.ts';
import type { HostSearchHit } from './host.ts';

const commands: PaletteCommand[] = [
  { id: 'clip-gain-down-3db', title: '选中片段降低 3 dB', subtitle: '音量', keywords: 'lower gain volume 音量', run: () => {} },
  { id: 'page-ai', title: 'AI', keywords: 'page 页面 智能体', run: () => {} },
  { id: 'off', title: '关掉的命令', disabled: true, hint: '先选一个片段', run: () => {} },
];

const hit = (path: string, kind: 'image' | 'audio' | 'video'): HostSearchHit =>
  ({ path, name: path.split(/[\\/]/).pop() ?? path, folder: 'D:\\footage', kind, size: 1024 } as HostSearchHit);

test('命令按字筛：每一个词都要在', () => {
  assert.deepEqual(filterPaletteCommands(commands, '降低 3 dB').map((one) => one.id), ['clip-gain-down-3db']);
  assert.deepEqual(filterPaletteCommands(commands, '智能体').map((one) => one.id), ['page-ai']);
  assert.deepEqual(filterPaletteCommands(commands, '音量').map((one) => one.id), ['clip-gain-down-3db']);
  assert.equal(filterPaletteCommands(commands, '甜甜圈').length, 0);
  assert.equal(filterPaletteCommands(commands, '').length, commands.length);
});

test('「选择文件夹」只在空着或问文件夹时留着', () => {
  assert.equal(folderRowMatches(''), true);
  assert.equal(folderRowMatches('folder'), true);
  assert.equal(folderRowMatches('导入文件夹'), true);
  assert.equal(folderRowMatches('海边'), false);
});

test('一列的顺序：命令 → 选择文件夹 → 本机文件；关掉的类不列', () => {
  const rows = buildPaletteRows({
    commands, query: '', hits: [hit('D:\\a.png', 'image'), hit('D:\\b.wav', 'audio'), hit('D:\\c.mp4', 'video')],
    kinds: ['image', 'video'], showFolder: true,
  });
  assert.deepEqual(rows.map((row) => row.row), ['command', 'command', 'command', 'folder', 'file', 'file']);
  assert.deepEqual(rows.filter((row) => row.row === 'file').map((row) => row.row === 'file' && row.hit.kind), ['image', 'video']);
  assert.equal(rows.filter((row) => row.row === 'file').length, 2, '音频那一类关着，不列');
});

test('没有「选择文件夹」时不占一行', () => {
  const rows = buildPaletteRows({ commands: [], query: '', hits: [], kinds: ['image', 'audio', 'video'], showFolder: false });
  assert.equal(rows.length, 0);
});

test('上下走到底绕回来；空列是 -1', () => {
  assert.equal(moveRowIndex(3, 2, 1), 0);
  assert.equal(moveRowIndex(3, 0, -1), 2);
  assert.equal(moveRowIndex(0, -1, 1), -1);
  assert.equal(moveRowIndex(3, -1, 1), 0);
});
