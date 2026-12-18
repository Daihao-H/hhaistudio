/**
 * 本机搜索（Everything 的 es.exe）纯函数的断言。
 *
 * 三条是实测出来的，这里守着，免得以后「顺手优化」改回去：
 *   · 搜索词必须一个词一个参数（整串当一个词恒 0 条）；
 *   · 结果走 `-export-txt` + `-utf8-bom`（stdout 是控制台代码页，utf8 读是乱码）；
 *   · 只留图片 / 音频 / 视频，别的类型一条都不出现。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EVERYTHING_DOWNLOAD,
  EVERYTHING_SETUP_NAME,
  EVERYTHING_SETUP_URL,
  SEARCH_EXTENSIONS,
  SEARCH_KINDS,
  SEARCH_LIMIT,
  SEARCH_LIMIT_MAX,
  clampLimit,
  countByKind,
  esArgs,
  esPathCandidates,
  everythingPathCandidates,
  extensionFilter,
  folderOfPath,
  hitOf,
  isExeBytes,
  kindOfPath,
  mediaExtensions,
  nameOfPath,
  parseExport,
  searchFailureReason,
  searchWords,
} from './computer-search.mjs';

test('三种媒体，按面板 chip 的顺序', () => {
  assert.deepEqual([...SEARCH_KINDS], ['image', 'audio', 'video']);
  assert.equal(extensionFilter().startsWith('ext:'), true);
  for (const ext of ['png', 'mp3', 'mp4']) assert.equal(mediaExtensions().includes(ext), true, ext);
  /* 别的类型不在表里：文档、压缩包、工程文件都不进结果 */
  for (const ext of ['txt', 'pdf', 'zip', 'docx', 'mjs']) assert.equal(mediaExtensions().includes(ext), false, ext);
});

test('一个路径是什么：只认这三种，别的一律 null', () => {
  assert.equal(kindOfPath('C:\\a\\b.png'), 'image');
  assert.equal(kindOfPath('C:\\a\\b.MP4'), 'video');
  assert.equal(kindOfPath('D:/music/x.flac'), 'audio');
  assert.equal(kindOfPath('C:\\a\\notes.txt'), null);
  assert.equal(kindOfPath('C:\\a\\noext'), null);
  assert.equal(kindOfPath('C:\\a\\.hidden'), null);
  assert.equal(kindOfPath(null), null);
});

test('名字与文件夹：给人看的两段', () => {
  assert.equal(nameOfPath('C:\\a\\b\\take 01.mp4'), 'take 01.mp4');
  assert.equal(folderOfPath('C:\\a\\b\\take 01.mp4'), 'C:\\a\\b');
  assert.equal(folderOfPath('take 01.mp4'), '');
  assert.equal(nameOfPath('D:/x/y.mov'), 'y.mov');
});

test('搜索词：按空白切、一个词一个参数、空词丢掉、最多八个', () => {
  assert.deepEqual(searchWords('  太极   ext:mp4 '), ['太极', 'ext:mp4']);
  assert.deepEqual(searchWords(''), []);
  assert.deepEqual(searchWords(null), []);
  assert.equal(searchWords('a b c d e f g h i j').length, 8);
});

test('es 参数：一个词一个位置，整串不聚合', () => {
  const args = esArgs({ text: '太极 夜景', limit: 5, out: 'C:\\t\\out.txt' });
  assert.deepEqual(args.slice(0, 4), ['-n', '5', '-a-d', '-sort']);
  assert.equal(args[4], 'date-modified-descending');
  /* 两个词各自一个参数，不是一个参数里带空格 */
  assert.equal(args[5], '太极');
  assert.equal(args[6], '夜景');
  assert.equal(args[7], extensionFilter());
  assert.ok(args.includes('-export-txt') && args.includes('-utf8-bom') && args.includes('-no-header'));
  assert.equal(args[args.indexOf('-export-txt') + 1], 'C:\\t\\out.txt');
});

test('要几条：没给就默认，给了就夹住', () => {
  assert.equal(clampLimit(0), SEARCH_LIMIT);
  assert.equal(clampLimit(null), SEARCH_LIMIT);
  assert.equal(clampLimit(undefined), SEARCH_LIMIT);
  assert.equal(clampLimit(-3), SEARCH_LIMIT);
  assert.equal(clampLimit(10), 10);
  assert.equal(clampLimit(SEARCH_LIMIT_MAX + 999), SEARCH_LIMIT_MAX);
  assert.equal(clampLimit(2.6), 3);
});

test('读导出文件：去 BOM、去空行、去重、只留媒体', () => {
  const text = '\uFEFFC:\\a\\one.png\r\n\r\nC:\\a\\two.mp4\nC:\\a\\one.PNG\nC:\\a\\readme.txt\nnot a path\n';
  assert.deepEqual(parseExport(text), ['C:\\a\\one.png', 'C:\\a\\two.mp4']);
  assert.deepEqual(parseExport(''), []);
  assert.deepEqual(parseExport(null), []);
});

test('找 es.exe：随包优先，然后 Everything 目录，再 PATH', () => {
  const list = esPathCandidates({
    resources: 'C:\\app\\resources\\runtime\\es\\es.exe',
    env: { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\U\\LA', PATH: 'C:\\one;D:\\two\\' },
  });
  assert.equal(list[0], 'C:\\app\\resources\\runtime\\es\\es.exe');
  assert.ok(list.includes('C:\\PF\\Everything\\es.exe'));
  assert.ok(list.includes('C:\\PF86\\Everything\\es.exe'));
  assert.ok(list.includes('C:\\U\\LA\\Programs\\Everything\\es.exe'));
  assert.ok(list.includes('C:\\one\\es.exe'));
  assert.ok(list.includes('D:\\two\\es.exe'));
  /* 空项不进列表 */
  assert.equal(list.includes('\\es.exe'), false);
  assert.deepEqual(esPathCandidates({ resources: '', env: {} }).length > 0, true);
});

test('找 Everything 本体：只找、不装（装不装是用户的事）', () => {
  const list = everythingPathCandidates({ env: { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\U\\LA', PATH: 'C:\\one;D:\\two\\' } });
  assert.ok(list.includes('C:\\PF\\Everything\\Everything.exe'));
  assert.ok(list.includes('C:\\PF86\\Everything\\Everything.exe'));
  assert.ok(list.includes('C:\\U\\LA\\Programs\\Everything\\Everything.exe'));
  assert.ok(list.includes('C:\\one\\Everything.exe'));
  assert.ok(list.includes('D:\\two\\Everything.exe'));
  /* 只有 Everything.exe，没有安装包、没有服务命令 */
  assert.equal(list.every((one) => one.endsWith('\\Everything.exe')), true);
  assert.equal(EVERYTHING_DOWNLOAD.startsWith('https://www.voidtools.com/'), true);
  /* 一键下载的是标准版 Installer（不是 Lite：Lite 没有 IPC，ES 连不上） */
  assert.equal(EVERYTHING_SETUP_URL.startsWith('https://www.voidtools.com/'), true);
  assert.equal(EVERYTHING_SETUP_URL.endsWith('x64-Setup.exe'), true);
  assert.equal(EVERYTHING_SETUP_URL.includes('Lite'), false);
  assert.equal(EVERYTHING_SETUP_NAME.endsWith('.exe'), true);
});

test('下载下来的必须是 exe：MZ 开头才算，HTML 错误页不算', () => {
  assert.equal(isExeBytes(Uint8Array.from([0x4d, 0x5a, 0x90, 0x00])), true);
  assert.equal(isExeBytes(new TextEncoder().encode('<!doctype html>')), false);
  assert.equal(isExeBytes(Uint8Array.from([0x4d])), false);
  assert.equal(isExeBytes(new Uint8Array(0)), false);
  assert.equal(isExeBytes(null), false);
  assert.equal(isExeBytes('MZ'), false);
});

test('失败原因：超时、没运行、其它', () => {
  assert.equal(searchFailureReason({ status: 0 }), '');
  assert.equal(searchFailureReason({ status: 0, timedOut: true }), 'timeout');
  assert.equal(searchFailureReason({ status: 8, stderr: 'Everything IPC window not found. Please make sure Everything is running.' }), 'not-running');
  assert.equal(searchFailureReason({ status: 1, stderr: 'Failed to connect to Everything' }), 'not-running');
  assert.equal(searchFailureReason({ status: 2, stderr: 'something else' }), 'failed');
});

test('一条结果：大小与时间拿不到就是 null，种类照扩展名', () => {
  const hit = hitOf('C:\\a\\clip.mkv', { size: 2048, mtimeMs: 1700000000123.7 });
  assert.equal(hit.name, 'clip.mkv');
  assert.equal(hit.folder, 'C:\\a');
  assert.equal(hit.kind, 'video');
  assert.equal(hit.size, 2048);
  assert.equal(hit.mtimeMs, 1700000000124);
  const bare = hitOf('C:\\a\\clip.mkv');
  assert.equal(bare.size, null);
  assert.equal(bare.mtimeMs, null);
});

test('分三堆计数：不认识的种类不算', () => {
  const counts = countByKind([
    { kind: 'image' }, { kind: 'image' }, { kind: 'audio' }, { kind: 'video' }, { kind: 'doc' }, { kind: null },
  ]);
  assert.deepEqual(counts, { image: 2, audio: 1, video: 1 });
  assert.deepEqual(countByKind(null), { image: 0, audio: 0, video: 0 });
  /* 表里真有三类，没有第四类 */
  assert.deepEqual(Object.keys(SEARCH_EXTENSIONS).sort(), ['audio', 'image', 'video']);
});
