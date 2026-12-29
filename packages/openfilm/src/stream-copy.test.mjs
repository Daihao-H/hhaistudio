import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmHtml } from './film-doc.mjs';
import { copySegments } from './stream-copy.mjs';

const stage = { w: 1920, h: 1080 };
const at = (tracks, size = stage, duration = 3, fps = 30) => copySegments(filmHtml({ stage, tracks }), { stage, size, fps, duration });

test('两段同源素材首尾相接、满帧，按源片段直通', () => {
  const plan = at([
    { clips: [{ id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 1] }] },
    { clips: [{ id: 'b', src: 'assets/a.mp4', at: 1, time: [1, 3] }] },
  ]);
  assert.deepEqual(plan, { segments: [
    { src: 'assets/a.mp4', start: 0, end: 1, frames: 30 },
    { src: 'assets/a.mp4', start: 1, end: 3, frames: 60 },
  ] });
});

test('不同文件的片段也能直通（编码相同由探测再核对）', () => {
  const plan = at([
    { clips: [
      { id: 'a', src: 'assets/a.mp4', at: 0, time: [0, 1.5] },
      { id: 'b', src: 'assets/b.mp4', at: 1.5, time: [2, 3.5] },
    ] },
  ]);
  assert.equal(plan.segments?.length, 2);
  assert.equal(plan.segments?.[1].src, 'assets/b.mp4');
});

test('空档、重叠、片尾不满都不直通', () => {
  const gap = at([{ clips: [{ id: 'a', src: 'a.mp4', at: 0.5, time: [0, 2] }] }]);
  assert.match(gap.reason, /片头是空的/);
  const hole = at([
    { clips: [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 1] }, { id: 'b', src: 'b.mp4', at: 2, time: [0, 1] }] },
  ]);
  assert.match(hole.reason, /重叠或空档/);
  const short = at([{ clips: [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 2] }] }]);
  assert.match(short.reason, /片尾不在第 90 帧结束/);
});

test('要重画的字段一律不直通：box / style / 变速 / 附加属性', () => {
  const one = (clip) => at([{ clips: [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 3], ...clip }] }]);
  assert.match(one({ box: { x: 0, y: 0, w: 960, h: 540 } }).reason, /带了 box/);
  assert.match(one({ style: 'opacity: 0.5' }).reason, /带了 style/);
  assert.match(one({ speed: 1.5 }).reason, /变速 1\.5/);
  assert.match(one({ attrs: { title: 'x' } }).reason, /带了 attrs/);
});

test('不是视频的片子不直通：图片、网页、声音轨道上的画面都退回逐帧画', () => {
  assert.match(at([{ clips: [{ id: 'p', src: 'poster.png', at: 0, time: [0, 3] }] }]).reason, /不是视频/);
  assert.match(at([{ clips: [{ id: 'w', src: 'page.html', at: 0, time: [0, 3] }] }]).reason, /不是视频/);
  assert.match(at([{ clips: [{ id: 'a', src: 'a.webm', at: 0, time: [0, 3] }] }]).reason, /只直通 \.mp4/);
});

test('出入点不在帧上、素材带 .. 都不直通', () => {
  assert.match(at([{ clips: [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 3.01] }] }]).reason, /出入点不在帧上|片尾不在/);
  assert.match(at([{ clips: [{ id: 'a', src: '../a.mp4', at: 0, time: [0, 3] }] }]).reason, /\.\./);
});

test('隐藏或锁住的轨道、导出尺寸和舞台不同都不直通', () => {
  assert.match(at([{ clips: [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 3] }], hidden: true }]).reason, /隐藏或锁住/);
  assert.match(at([{ clips: [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 3] }] }], { w: 1280, h: 720 }).reason, /尺寸和影片舞台不同/);
});

test('声音片段不影响画面直通（它由混音另外接上）', () => {
  const plan = at([
    { clips: [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 3] }] },
    { clips: [{ id: 's', src: 'assets/voice.wav', at: 0, time: [0, 3] }] },
  ]);
  assert.equal(plan.segments?.length, 1);
});
