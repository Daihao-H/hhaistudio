import test from 'node:test';
import assert from 'node:assert/strict';
import { screencastKey, rememberScreencast, screencastOf, rememberOverlay, overlayOf, forgetScreencasts } from './screencast-store.ts';

const sample = {
  timeline: {
    sourceWidth: 1920, sourceHeight: 1080, durationMs: 10000, fps: 30,
    zoomSegments: [{ enabled: true, startMs: 1000, endMs: 3000, focusX: 480, focusY: 270, targetZoom: 1.5 }],
    clickEvents: [], focusEvents: [],
  },
};

test('a recording is found again by its file name, whatever folder it moved to', () => {
  forgetScreencasts();
  assert.equal(screencastKey('C:\\Users\\me\\AppData\\Local\\Temp\\x\\screen.mp4'), 'screen.mp4');
  assert.equal(screencastKey('assets/Screen.MP4'), 'screen.mp4');
  assert.ok(rememberScreencast('C:\\Temp\\rec\\screen.mp4', sample));
  const plan = screencastOf('assets/screen.mp4');
  assert.ok(plan);
  assert.equal(plan.zoom.length, 1);
  assert.equal(plan.source.width, 1920);
  /* 别的文件没有元数据，坏输入也不会顶掉已有的一份 */
  assert.equal(screencastOf('assets/other.mp4'), null);
  assert.equal(rememberScreencast('screen.mp4', { nothing: true }), null);
  assert.ok(screencastOf('screen.mp4'));
  forgetScreencasts();
  assert.equal(screencastOf('screen.mp4'), null);
});

test('after a reload the plan comes back from the shelf, not from memory', () => {
  const saved = new Map<string, string>();
  const fake = {
    get length() { return saved.size; },
    key(i: number) { return [...saved.keys()][i] ?? null; },
    getItem(k: string) { return saved.get(k) ?? null; },
    setItem(k: string, v: string) { saved.set(k, v); },
    removeItem(k: string) { saved.delete(k); },
  };
  const g = globalThis as unknown as { localStorage?: unknown };
  const had = Object.prototype.hasOwnProperty.call(g, 'localStorage');
  g.localStorage = fake;
  try {
    forgetScreencasts();
    /* 只往货架上放，不经过 remember：这就是刷新之后的样子 */
    saved.set('hhai.screencast.screen.mp4', JSON.stringify(sample));
    const plan = screencastOf('assets/screen.mp4');
    assert.ok(plan, 'the shelf is read when memory is empty');
    assert.equal(plan.source.width, 1920);
    /* 货架上是坏东西时当没有，不抛 */
    saved.set('hhai.screencast.bad.mp4', '{oops');
    assert.equal(screencastOf('assets/bad.mp4'), null);
    /* remember 会写货架 */
    saved.clear();
    rememberScreencast('rec/take.mp4', sample);
    assert.deepEqual([...saved.keys()], ['hhai.screencast.take.mp4']);
  } finally {
    if (had) delete (g as { localStorage?: unknown }).localStorage;
    forgetScreencasts();
  }
});
test('the page made from a recording is found by that recording’s name, and forgotten with it', () => {
  forgetScreencasts();
  assert.equal(overlayOf('assets/screen.mp4'), null);
  rememberOverlay('rec/screen.mp4', 'assets/spotlight.html');
  assert.equal(overlayOf('assets/screen.mp4'), 'assets/spotlight.html');
  /* 空值不覆盖已有的一份 */
  rememberOverlay('screen.mp4', '');
  assert.equal(overlayOf('screen.mp4'), 'assets/spotlight.html');
  forgetScreencasts();
  assert.equal(overlayOf('screen.mp4'), null);
});