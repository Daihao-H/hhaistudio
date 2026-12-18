/**
 * 本机搜索的页面那一半（纯函数）：放大镜里的图片 / 音频 / 视频、计数、大小、以及「没有结果时说哪一句」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allSearchKinds, countOf, hitLines, machineNoteKey, SEARCH_KINDS, sizeText, toggleSearchKind, visibleHits, type SearchKind } from './computer-search.ts';
import type { HostSearchAnswer, HostSearchHit } from './host.ts';

const hit = (path: string, kind: HostSearchHit['kind']): HostSearchHit => ({ path, name: path.split('\\').pop() ?? path, folder: 'C:\\a', kind, size: 1024, mtimeMs: 1 });
const answer = (items: HostSearchHit[], extra: Partial<HostSearchAnswer> = {}): HostSearchAnswer => ({ ok: true, items, counts: { image: 0, audio: 0, video: 0 }, ...extra });

test('默认只开三类：图片、音频、视频，没有第四类', () => {
  assert.deepEqual([...SEARCH_KINDS], ['image', 'audio', 'video']);
  assert.deepEqual(allSearchKinds(), ['image', 'audio', 'video']);
});

test('点 chip：开↔关，关掉的可以被点回来', () => {
  assert.deepEqual(toggleSearchKind(['image', 'audio', 'video'], 'audio'), ['image', 'video']);
  assert.deepEqual(toggleSearchKind(['image', 'video'], 'audio'), ['image', 'audio', 'video']);
  /* 三类全关也照做，顺序仍是图片、音频、视频 */
  assert.deepEqual(toggleSearchKind(['audio'], 'audio'), []);
  assert.deepEqual(toggleSearchKind([], 'video'), ['video']);
  assert.deepEqual(toggleSearchKind([], 'image'), ['image']);
});

test('只列开着的那些，别的种类不给口子', () => {
  const hits = [hit('C:\\a\\1.png', 'image'), hit('C:\\a\\2.mp3', 'audio'), hit('C:\\a\\3.mp4', 'video'), { ...hit('C:\\a\\4.doc', 'image'), kind: 'doc' as unknown as SearchKind }];
  assert.equal(visibleHits(hits, allSearchKinds()).length, 3);
  assert.deepEqual(visibleHits(hits, ['video']).map((one) => one.path), ['C:\\a\\3.mp4']);
  assert.deepEqual(visibleHits(hits, []), []);
});

test('计数：答案里带就用答案的，没带就自己数', () => {
  assert.equal(countOf(answer([], { counts: { image: 7, audio: 2, video: 1 } }), 'image'), 7);
  const plain = { ok: true, items: [hit('C:\\1.png', 'image'), hit('C:\\2.png', 'image'), hit('C:\\3.mp4', 'video')] } as HostSearchAnswer;
  assert.equal(countOf(plain, 'image'), 2);
  assert.equal(countOf(plain, 'audio'), 0);
  assert.equal(countOf(null, 'video'), 0);
});

test('大小给人看：不知道写破折号，不做 0.0 B', () => {
  assert.equal(sizeText(null), '—');
  assert.equal(sizeText(undefined), '—');
  assert.equal(sizeText(-1), '—');
  assert.equal(sizeText(0), '0 B');
  assert.equal(sizeText(812), '812 B');
  assert.equal(sizeText(1024 * 812), '812 KB');
  assert.equal(sizeText(1024 * 1024 * 1.44), '1.4 MB');
  assert.equal(sizeText(1024 * 1024 * 1024 * 2.34), '2.3 GB');
});

test('没有结果说哪一句：查不动的原因照原话，不混成「没有找到」', () => {
  assert.equal(machineNoteKey(null), 'loading');
  assert.equal(machineNoteKey(answer([hit('C:\\1.png', 'image')])), '');
  assert.equal(machineNoteKey(answer([])), 'empty');
  assert.equal(machineNoteKey(answer([], { ok: false, reason: 'no-es' })), 'noEverything');
  assert.equal(machineNoteKey(answer([], { ok: false, reason: 'not-running' })), 'notRunning');
  assert.equal(machineNoteKey(answer([], { ok: false, reason: 'unsupported' })), 'unsupported');
  assert.equal(machineNoteKey(answer([], { ok: false, reason: 'denied' })), 'denied');
  assert.equal(machineNoteKey(answer([], { ok: false, reason: 'timeout' })), 'timeout');
  assert.equal(machineNoteKey(answer([], { ok: false, reason: 'failed' })), 'failed');
  assert.equal(machineNoteKey(answer([], { ok: false })), 'failed');
});

test('一条结果的两行字：名字一行、文件夹一行', () => {
  assert.deepEqual(hitLines(hit('C:\\a\\take 01.mp4', 'video')), { name: 'take 01.mp4', where: 'C:\\a' });
  assert.deepEqual(hitLines({ path: 'C:\\x.mp3', name: '', folder: '', kind: 'audio', size: null, mtimeMs: null }), { name: 'C:\\x.mp3', where: '' });
});
