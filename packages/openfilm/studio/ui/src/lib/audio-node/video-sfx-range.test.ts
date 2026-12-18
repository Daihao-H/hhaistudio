import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveVideoSfxRange, videoSfxAdjusted, videoSfxCanInsert, videoSfxDrift, videoSfxDurationDiff,
  videoSfxExtraText, videoSfxLimit, videoSfxPictureToken, videoSfxRequest, videoSfxRequestId,
  videoSfxSeconds, videoSfxTokenSame,
  VIDEO_SFX_MAX_SECONDS, VIDEO_SFX_MIN_SECONDS,
  type VideoSfxPicture,
} from './video-sfx-range.ts';

const pic = (id: string, startMs: number, endMs: number, extra: Partial<VideoSfxPicture> = {}): VideoSfxPicture =>
  ({ id, kind: 'video', startMs, endMs, ...extra });

test('范围：入出点优先', () => {
  const range = resolveVideoSfxRange({
    inOut: { startMs: 1000, endMs: 4000 },
    selected: [pic('b', 5000, 9000)],
    playheadMs: 6000,
    pictures: [pic('a', 0, 2000), pic('b', 5000, 9000)],
  });
  assert.equal(range.ok, true);
  assert.equal(range.ok && range.source, 'in-out');
  assert.equal(range.ok && range.fromMs, 1000);
  assert.equal(range.ok && range.toMs, 4000);
  assert.equal(range.ok && range.proposed, false);
});

test('范围：入出点里没有画面就是没有画面（不悄悄换成别的范围）', () => {
  const range = resolveVideoSfxRange({
    inOut: { startMs: 30000, endMs: 40000 },
    pictures: [pic('a', 0, 2000)],
  });
  assert.equal(range.ok, false);
  assert.equal(!range.ok && range.reason, 'no-picture');
});

test('范围：没有入出点就看选中的画面', () => {
  const range = resolveVideoSfxRange({
    selected: [pic('a', 2000, 5000)],
    playheadMs: 9000,
    pictures: [pic('a', 2000, 5000), pic('b', 8000, 9000)],
  });
  assert.equal(range.ok && range.source, 'selection');
  assert.equal(range.ok && range.fromMs, 2000);
  assert.equal(range.ok && range.toMs, 5000);
  assert.equal(range.ok && range.proposed, false, '只选了一段：不是「拟采用」的范围');
});

test('范围：多选时摆出拟采用的范围并说明它是拟采用的', () => {
  const range = resolveVideoSfxRange({
    selected: [pic('a', 2000, 5000), pic('b', 9000, 12000)],
    pictures: [pic('a', 2000, 5000), pic('b', 9000, 12000)],
  });
  assert.equal(range.ok && range.source, 'selection');
  assert.equal(range.ok && range.fromMs, 2000);
  assert.equal(range.ok && range.toMs, 12000);
  assert.equal(range.ok && range.proposed, true);
});

test('范围：都没有就看播放头下面看得见的那段画面', () => {
  const range = resolveVideoSfxRange({
    playheadMs: 9500,
    visible: { fromMs: 8000, toMs: 12000 },
    pictures: [pic('a', 2000, 5000), pic('b', 9000, 11000)],
  });
  assert.equal(range.ok && range.source, 'playhead');
  assert.equal(range.ok && range.fromMs, 9000);
  assert.equal(range.ok && range.toMs, 11000);
});

test('范围：播放头下面那段看不见，就不拿它', () => {
  const range = resolveVideoSfxRange({
    playheadMs: 9500,
    visible: { fromMs: 0, toMs: 1000 },
    pictures: [pic('b', 9000, 11000)],
  });
  assert.equal(range.ok, false);
  assert.equal(!range.ok && range.reason, 'no-picture');
});

test('范围：没有画面就说请选取视频（不自动上传整个工程）', () => {
  const range = resolveVideoSfxRange({ playheadMs: 1000, pictures: [] });
  assert.equal(range.ok, false);
  assert.equal(!range.ok && range.reason, 'no-picture');
});

test('范围：改了时间码就还是那一段，起止变了', () => {
  const range = resolveVideoSfxRange({ selected: [pic('a', 2000, 5000), pic('b', 9000, 12000)], pictures: [] });
  assert.equal(range.ok, true);
  if (!range.ok) return;
  const moved = videoSfxAdjusted(range, 3000, 7000);
  assert.equal(moved.fromMs, 3000);
  assert.equal(moved.toMs, 7000);
  assert.equal(moved.proposed, false, '人自己定的：不再是「拟采用」');
  assert.equal(moved.source, 'selection');
});

test('长度：太短太长都不送过去（不截断、不拆成两次）', () => {
  assert.equal(videoSfxLimit({ fromMs: 0, toMs: 4000 }).ok, true);
  const long = videoSfxLimit({ fromMs: 0, toMs: (VIDEO_SFX_MAX_SECONDS + 10) * 1000 });
  assert.equal(long.ok, false);
  assert.equal(!long.ok && long.code, 'too-long');
  const short = videoSfxLimit({ fromMs: 0, toMs: (VIDEO_SFX_MIN_SECONDS - 1) * 1000 });
  assert.equal(short.ok, false);
  assert.equal(!short.ok && short.code, 'too-short');
});

test('请求：秒是工程时间轴上的绝对秒，留空的要求就不带过去，每一次都带着请求号', () => {
  const body = videoSfxRequest('p1', { fromMs: 1500, toMs: 4500 }, null, 'req-1');
  assert.deepEqual(body, { projectId: 'p1', from: 1.5, to: 4.5, requestId: 'req-1' });
  assert.equal(videoSfxExtraText('   '), undefined, '留空也能生成：空的不是一句提示词');
  assert.equal(videoSfxExtraText(' 突出脚步声 '), '突出脚步声');
  const withText = videoSfxRequest('p1', { fromMs: 1500, toMs: 4500 }, ' 突出脚步声 ', 'req-2');
  assert.equal(withText.text, '突出脚步声');
  assert.equal(withText.requestId, 'req-2');
});

test('请求号：每一次动作一个新的（服务端只认字母数字与短横线）', () => {
  const one = videoSfxRequestId();
  const two = videoSfxRequestId();
  assert.notEqual(one, two, '主动重新生成是新的动作：新的请求号');
  assert.match(one, /^[\w-]{1,64}$/);
});

test('画面凭据：同一段画面凭据一样，画面变了就对不上（V3.7 E1-03）', () => {
  const range = resolveVideoSfxRange({ selected: [pic('a', 2000, 5000)], pictures: [pic('a', 2000, 5000)] });
  const one = videoSfxPictureToken('p1', range);
  const same = videoSfxPictureToken('p1', resolveVideoSfxRange({ selected: [pic('a', 2000, 5000)], pictures: [pic('a', 2000, 5000)] }));
  assert.equal(videoSfxTokenSame(one, same), true);
  const other = videoSfxPictureToken('p1', resolveVideoSfxRange({ selected: [pic('a', 9000, 12000)], pictures: [pic('a', 9000, 12000)] }));
  assert.equal(videoSfxTokenSame(one, other), false, '换了片段：对不上');
  assert.equal(videoSfxTokenSame(one, videoSfxPictureToken('p2', range)), false, '换了工程：对不上');
  assert.equal(videoSfxTokenSame(one, videoSfxPictureToken('p1', null)), false, '没有范围：对不上');
});

test('时长差：差多少看得见，绝不静默变速或截断', () => {
  const diff = videoSfxDurationDiff(3000, 2.5);
  assert.equal(diff.soundMs, 2500);
  assert.equal(diff.rangeMs, 3000);
  assert.equal(diff.diffMs, -500);
  assert.equal(diff.same, false);
  assert.equal(videoSfxDurationDiff(3000, 3).same, true);
});

test('漂移：工程换了不许写，画面变了要核对', () => {
  const started = { projectId: 'p1', fromMs: 1000, toMs: 4000 };
  assert.equal(videoSfxDrift(started, { projectId: 'p1', fromMs: 1000, toMs: 4000 }), null);
  assert.equal(videoSfxDrift(started, { projectId: 'p2', fromMs: 1000, toMs: 4000 }), 'project');
  assert.equal(videoSfxDrift(started, { projectId: 'p1', fromMs: 1000, toMs: 9000 }), 'range');
  assert.equal(videoSfxDrift(null, started), null);
});

test('落位：同一条音效不插两次', () => {
  const inserted = new Set<string>();
  assert.equal(videoSfxCanInsert(new Set(), inserted, 'a.wav'), true);
  inserted.add('a.wav');
  assert.equal(videoSfxCanInsert(new Set(), inserted, 'a.wav'), false);
  assert.equal(videoSfxCanInsert(new Set(['b.wav']), new Set(), 'b.wav'), false, '在飞的那一条也不插第二次');
  assert.equal(videoSfxCanInsert(new Set(), inserted, ''), false);
});

test('秒：一段有多长', () => {
  assert.equal(videoSfxSeconds({ fromMs: 1000, toMs: 4500 }), 3.5);
  assert.equal(videoSfxSeconds({ fromMs: 1000, toMs: 1000 }), 0);
});
