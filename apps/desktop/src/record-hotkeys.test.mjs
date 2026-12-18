import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_RECALL, RECORD_HOTKEY, hotkeyIntent, recalledJob, recordStateNote, savedNote, savedRecall } from './record-hotkeys.mjs';

test('F9 是开与停同一颗键', () => {
  assert.equal(RECORD_HOTKEY, 'F9');
});

test('按 F9 的意思：在录就停，没录就开始，录不了就什么都不做', () => {
  assert.equal(hotkeyIntent({ running: true, available: true }), 'stop');
  assert.equal(hotkeyIntent({ running: false, available: true }), 'start');
  /* 越权：停也要能停——录制程序在，状态就是 running；不可用时不该偷偷开始一段空录制 */
  assert.equal(hotkeyIntent({ running: false, available: false }), null);
  assert.equal(hotkeyIntent(null), null);
});

test('记住这一次：只记真吃的键，坏的矩形不记', () => {
  assert.deepEqual(savedRecall({
    region: { x: 0, y: 0, w: 5120, h: 1440 }, fps: 30, countdown: 3,
    captureSystemAudio: true, captureMicrophone: true, includeCursor: false,
  }, { denoise: true, watermark: false }), {
    region: { x: 0, y: 0, w: 5120, h: 1440 }, fps: 30, countdown: 3,
    captureSystemAudio: true, captureMicrophone: true, includeCursor: false,
    denoise: true, watermark: false,
  });
  /* 不认的帧率、超范围的倒计时、非布尔开关：不记（下次退默认，而不是交给 Worker 一个坏值） */
  const kept = savedRecall({ fps: 25, countdown: 30, captureMicrophone: 'yes', region: { x: 0, y: 0, w: 12.5, h: 10 } }, {});
  assert.equal('fps' in kept, false);
  assert.equal('countdown' in kept, false);
  assert.equal('captureMicrophone' in kept, false);
  assert.equal('region' in kept, false);
  assert.deepEqual(kept, { denoise: false, watermark: false });
});

test('洗回来：没有记录、坏 JSON、手改过的值，一律退默认，绝不带坏矩形', () => {
  assert.deepEqual(recalledJob(null), {
    options: {
      fps: DEFAULT_RECALL.fps, countdown: DEFAULT_RECALL.countdown,
      captureSystemAudio: true, captureMicrophone: false, includeCursor: true,
    },
    post: { denoise: false, watermark: false },
  });
  assert.deepEqual(recalledJob('nonsense').options.fps, 30);
  /* 记下的东西原样回来 */
  const back = recalledJob(savedRecall({ region: { x: 2560, y: 0, w: 2560, h: 1440 }, fps: 60, countdown: 0, captureMicrophone: true }, { denoise: true }));
  assert.deepEqual(back.options, {
    region: { x: 2560, y: 0, w: 2560, h: 1440 }, fps: 60, countdown: 0,
    captureSystemAudio: true, captureMicrophone: true, includeCursor: true,
  });
  assert.deepEqual(back.post, { denoise: true, watermark: false });
  /* 手改成负数的倒计时、超 8K 的矩形数字不是整数以外的都能过——这里的边界只是"整数"，屏幕边界由 main.mjs 查 */
  assert.equal(recalledJob({ countdown: -1 }).options.countdown, 3);
  assert.equal('region' in recalledJob({ region: { x: 0, y: 0, w: '5120', h: 1440 } }).options, false);
});

test('广播给页面的状态只有两个字段，没在录就没有开始时刻', () => {
  assert.deepEqual(recordStateNote(true, 1700000000000), { running: true, startedAt: 1700000000000 });
  assert.deepEqual(recordStateNote(false, null), { running: false, startedAt: null });
  assert.deepEqual(recordStateNote(true, NaN), { running: true, startedAt: null });
  assert.deepEqual(recordStateNote(undefined, undefined), { running: false, startedAt: null });
});

test('没开工程时录完的通知：五种语言各一句，带文件名', () => {
  for (const locale of ['zh-CN', 'en-US', 'ja-JP', 'ko-KR', 'es-ES']) {
    const words = savedNote(locale, 'screen.mp4');
    assert.ok(words.title.length > 0, locale);
    assert.match(words.body, /screen\.mp4/, locale);
  }
  assert.equal(savedNote('zh-CN', 'a.mp4').title, '录屏已保存');
  assert.equal(savedNote('en-GB', 'a.mp4').title, 'Recording saved');
  /* 认不出的语言退英文，不抛 */
  assert.equal(savedNote(undefined, 'a.mp4').title, 'Recording saved');
});
