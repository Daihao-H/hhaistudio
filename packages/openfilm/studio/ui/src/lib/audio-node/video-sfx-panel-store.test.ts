import assert from 'node:assert/strict';
import test from 'node:test';
import { useVideoSfxPanel, videoSfxReadyToSend } from './video-sfx-panel-store.ts';
import { videoSfxPictureToken, type VideoSfxRangeOk } from './video-sfx-range.ts';

const range = (fromMs: number, toMs: number): VideoSfxRangeOk => ({
  ok: true, fromMs, toMs, source: 'selection', proposed: false, picture: null,
});

function fresh() {
  useVideoSfxPanel.getState().reset();
  return useVideoSfxPanel;
}

const anchor = { left: 10, top: 20, right: 40, bottom: 40 };

test('面板：打开时是「准备画面」，没有发过任何请求', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  const state = store.getState();
  assert.equal(state.open, true);
  assert.equal(state.phase, 'ready');
  assert.equal(state.result, null);
  assert.equal(state.error, null);
  assert.equal(state.startedAt, null);
  assert.equal(state.requestId, null);
});

test('面板：开着的这段时间里什么都没发（状态还是 ready）', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  store.getState().setText('突出脚步声');
  assert.equal(store.getState().phase, 'ready');
  assert.equal(store.getState().text, '突出脚步声');
});

test('面板：生成中 → 可试听（结果带着请求号与画面凭据）', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  const requestId = store.getState().start('new');
  assert.ok(requestId, '开始生成要给出一个请求号');
  assert.equal(store.getState().phase, 'running');
  const started = store.getState().startedAt;
  assert.equal(started?.projectId, 'p1');
  assert.equal(started?.fromMs, 1000);
  assert.equal(started?.toMs, 5000);
  const token = started?.token ?? null;
  const taken = store.getState().succeed({
    path: 'assets/audio/sfx/a.wav', dur: 4, model: 'seed-audio-1.5', seconds: 4, requestId: requestId!, token: token!,
  });
  assert.equal(taken, true);
  assert.equal(store.getState().phase, 'done');
  assert.equal(store.getState().result?.path, 'assets/audio/sfx/a.wav');
});

test('面板：没有范围或太长时走不起来', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  store.getState().setRange({ ok: false, reason: 'no-picture' });
  assert.equal(store.getState().start('new'), null);
  assert.equal(store.getState().phase, 'ready');
  store.getState().setRange(range(0, 1000));
  assert.equal(store.getState().start('new'), null, '太短：发了也是白花一次钱');
});

test('面板：失败可以重来，取消分「没提交」与「状态不明」两种（V3.7 E1-04）', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  store.getState().start('new');
  store.getState().fail('no-key', '还没有配置火山方舟的密钥');
  assert.equal(store.getState().phase, 'error');
  assert.equal(store.getState().missingKey, true);
  assert.equal(store.getState().error?.code, 'no-key');
  /* 失败之后可以再来一次 */
  assert.ok(store.getState().start('new'));
  assert.equal(store.getState().phase, 'running');
  assert.equal(store.getState().error, null);
  /* 还没送出去就取消：没有上传，没有计费 */
  assert.equal(store.getState().cancelRun(), 'cancelled');
  assert.equal(store.getState().phase, 'cancelled');
  /* 送出去之后取消：状态不明（可能继续计费） */
  store.getState().start('new');
  store.getState().markSubmitted();
  assert.equal(store.getState().cancelRun(), 'unknown');
  assert.equal(store.getState().phase, 'unknown');
});

test('面板：同一个动作的重试用同一个请求号，主动重新生成用新的（V3.7 E1-01）', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  const first = store.getState().start('new');
  store.getState().markSubmitted();
  store.getState().cancelRun();
  const retry = store.getState().start('retry');
  assert.equal(retry, first, '重试是同一个动作：同一个请求号（服务端重放，不会再上一次云）');
  const again = store.getState().start('new');
  assert.notEqual(again, first, '重新生成是新的动作：新的请求号');
});

test('面板：不是这一次请求的结果不盖现在的任务（旧结果单独留着）', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  const requestId = store.getState().start('new')!;
  const token = store.getState().startedAt!.token;
  store.getState().succeed({ path: 'old.wav', dur: 4, model: 'm', seconds: 4, requestId: 'req-other', token });
  assert.equal(store.getState().phase, 'running', '旧结果不盖现在的任务');
  assert.equal(store.getState().result, null);
  assert.equal(store.getState().stale.length, 1);
  const taken = store.getState().succeed({ path: 'new.wav', dur: 4, model: 'm', seconds: 4, requestId, token });
  assert.equal(taken, true);
  assert.equal(store.getState().result?.path, 'new.wav');
});

test('面板：查回来的结果，画面对不上就不算数（不许静默入轨）', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  const requestId = store.getState().start('new')!;
  const otherToken = videoSfxPictureToken('p1', range(9000, 14000));
  const taken = store.getState().adoptResult({
    path: 'x.wav', dur: 4, model: 'm', seconds: 4, requestId, token: otherToken,
  });
  assert.equal(taken, false);
  assert.equal(store.getState().phase, 'running');
  assert.equal(store.getState().stale.length, 1);
  const mine = store.getState().startedAt!.token;
  assert.equal(store.getState().adoptResult({ path: 'x.wav', dur: 4, model: 'm', seconds: 4, requestId, token: mine }), true);
  assert.equal(store.getState().phase, 'done');
});

test('面板：结果回来之前不能算成功；取消之后的结果也不算数', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  const requestId = store.getState().start('new')!;
  const token = store.getState().startedAt!.token;
  store.getState().cancelRun();
  const taken = store.getState().succeed({ path: 'x.wav', dur: 1, model: 'm', seconds: 1, requestId, token });
  assert.equal(taken, false, '取消了的那一次不算数');
  assert.notEqual(store.getState().phase, 'done');
});

test('面板：换一段画面打开，上一条结果就不算了', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  const requestId = store.getState().start('new')!;
  const token = store.getState().startedAt!.token;
  store.getState().succeed({ path: 'a.wav', dur: 4, model: 'm', seconds: 4, requestId, token });
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(9000, 14000) });
  assert.equal(store.getState().phase, 'ready');
  assert.equal(store.getState().result, null);
  assert.equal(store.getState().insertedPath, null);
});

test('面板：落位之后记下是哪一条（不再插第二次）', () => {
  const store = fresh();
  store.getState().openPanel({ anchor, projectId: 'p1', range: range(1000, 5000) });
  store.getState().markInserted('assets/audio/sfx/a.wav');
  assert.equal(store.getState().insertedPath, 'assets/audio/sfx/a.wav');
});

test('能不能发：范围在、长度也在服务端的收下范围内', () => {
  assert.equal(videoSfxReadyToSend(range(1000, 5000)), true);
  assert.equal(videoSfxReadyToSend(range(0, 1000)), false);
  assert.equal(videoSfxReadyToSend(null), false);
});
