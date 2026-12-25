import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LatestOnly, PROMPT_TEXT_LIMIT, pickImageRef, imageInputPaths, promptErrorInfo,
  undoReducer, ReversePromptRunner,
} from './prompt-assist.ts';
import { zhCN } from '../i18n/zh-CN.ts';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';

function lookup(root: unknown, dotted: string): unknown {
  return dotted.split('.').reduce<unknown>((cur, key) => (cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[key] : undefined), root);
}

test('promptErrorInfo：所有反推/优化错误码都有对应 i18nKey，且五语表真实存在该字符串（原文只作 detail）', () => {
  const cases: Array<[Record<string, unknown>, string, string]> = [
    [{ body: { code: 'no-vision-model' } }, 'no-vision', 'ai.sparkle.noVision'],
    [{ body: { code: 'no-key' } }, 'no-key', 'ai.sparkle.noKey'],
    [{ body: { code: 'model-not-installed' } }, 'no-assets', 'ai.sparkle.noAssets'],
    [{ body: { code: 'balance' } }, 'no-balance', 'ai.sparkle.noBalance'],
    [{ body: { code: 'local-vision-unavailable' } }, 'local-vision-down', 'ai.sparkle.localVisionUnavailable'],
    [{ body: { code: 'text-too-long' } }, 'text-too-long', 'ai.sparkle.textTooLong'],
    [{ body: { code: 'unsupported-media' } }, 'unsupported-media', 'ai.sparkle.unsupportedMedia'],
    [{ body: { code: 'empty-answer' } }, 'empty-answer', 'ai.sparkle.emptyAnswer'],
    [{ body: { code: 'provider-failed' } }, 'provider-failed', 'ai.sparkle.providerFailed'],
    [{ body: { code: 'provider-unavailable' } }, 'provider-failed', 'ai.sparkle.providerFailed'],
    [{ body: { code: 'cancelled' } }, 'cancelled', 'ai.sparkle.cancelled'],
    [{ status: 404, body: {} }, 'not-connected', 'ai.sparkle.notConnected'],
    [{ status: 502, body: { code: 'weird-new-code' } }, 'failed', 'ai.sparkle.failed'],
  ];
  for (const [payload, kind, i18nKey] of cases) {
    const err = Object.assign(new Error('SERVER_RAW_DETAIL'), payload);
    const info = promptErrorInfo(err);
    assert.equal(info.kind, kind);
    assert.equal(info.i18nKey, i18nKey);
    assert.equal(info.detail, 'SERVER_RAW_DETAIL', '原始说明保存在 detail，不覆盖本地化文案');
    for (const [name, words] of [['zh-CN', zhCN], ['en', en], ['es', es], ['ja', ja], ['ko', ko]] as const) {
      assert.equal(typeof lookup(words, i18nKey), 'string', `${name} 缺 ${i18nKey}`);
    }
  }
  assert.equal(promptErrorInfo(Object.assign(new Error('x'), { name: 'AbortError' })).kind, 'cancelled');
  assert.equal(PROMPT_TEXT_LIMIT, 2000);
});

test('多参考图选择：imageInputPaths 去重过滤非图，pickImageRef 尊重用户选择并在失效时回退', () => {
  const inputs = [
    { path: 'a.png', media: 'image' },
    { path: 'note.txt', media: 'video' },
    { path: 'b.png', media: 'image' },
    { path: 'a.png', media: 'image' },
    { path: '', media: 'image' },
    { path: 'no-media.png' },
  ];
  const paths = imageInputPaths(inputs);
  assert.deepEqual(paths, ['a.png', 'b.png']);
  assert.equal(pickImageRef(paths, 'b.png'), 'b.png');
  assert.equal(pickImageRef(paths, 'gone.png'), 'a.png');
  assert.equal(pickImageRef([], null), null);
});

test('LatestOnly 与 undoReducer：过期序号不认，覆盖前原文可撤销且只能撤销一次', () => {
  const guard = new LatestOnly();
  const t1 = guard.next();
  assert.equal(guard.isCurrent(t1), true);
  const t2 = guard.next();
  assert.equal(guard.isCurrent(t1), false, '旧请求返回时序号已失效');
  assert.equal(guard.isCurrent(t2), true);
  guard.invalidate();
  assert.equal(guard.isCurrent(t2), false);

  let u = undoReducer({ undoText: null }, { type: 'applied', previous: '原文' });
  assert.equal(u.undoText, '原文');
  u = undoReducer(u, { type: 'undo' });
  assert.equal(u.undoText, null);
  assert.equal(undoReducer(u, { type: 'applied', previous: '新原文' }).undoText, '新原文');
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('ReversePromptRunner 运行时：成功链路传 media:image 与 AbortSignal，并正确回填 result/via', async () => {
  const seen: Array<{ body: unknown; signal: AbortSignal }> = [];
  const runner = new ReversePromptRunner({
    request: async (body, opts) => { seen.push({ body, signal: opts.signal }); return { text: '  雨夜霓虹  ', via: 'ollama/qwen2.5vl' }; },
    localize: (key) => `L(${key})`,
  });
  assert.equal(runner.getState().busy, false);
  const text = await runner.run('a.png', 'p1');
  assert.equal(text, '雨夜霓虹');
  assert.deepEqual(runner.getState(), { busy: false, result: '雨夜霓虹', via: 'ollama/qwen2.5vl', problem: null, problemDetail: '', problemCode: '' });
  assert.deepEqual(seen[0].body, { refs: ['a.png'], media: 'image', projectId: 'p1' });
  assert.ok(seen[0].signal instanceof AbortSignal);
});

test('ReversePromptRunner 运行时：cancel() 中止底层 signal，慢请求晚返回绝不写脏状态', async () => {
  let outerSignal: AbortSignal | undefined;
  let release!: (v: { text: string }) => void;
  const gate = new Promise<{ text: string }>((resolve) => { release = resolve; });
  const runner = new ReversePromptRunner({
    request: (_body, opts) => {
      outerSignal = opts.signal;
      return gate;
    },
    localize: (key) => `L(${key})`,
  });
  const p1 = runner.run('old.png');
  assert.equal(runner.getState().busy, true);
  runner.cancel();
  assert.equal(outerSignal?.aborted, true, '取消必须把底层 HTTP signal 一起 abort');
  assert.equal(runner.getState().busy, false);
  /* 模拟不响应取消的服务端最后还是把旧结果送来了 */
  release({ text: '旧请求迟到的结果' });
  const late = await p1;
  assert.equal(late, null);
  assert.equal(runner.getState().result, '', '迟到旧结果不得覆盖当前会话');
  assert.equal(runner.getState().busy, false);
});

test('ReversePromptRunner 运行时：在途时重复 run 被拒绝；取消类错误不弹红错，真实错误按 code 本地化并保留 detail', async () => {
  let calls = 0;
  let mode: 'slow' | 'fail' | 'cancel' = 'slow';
  const runner = new ReversePromptRunner({
    request: async () => {
      calls += 1;
      if (mode === 'slow') { await new Promise((r) => setTimeout(r, 15)); return { text: 'ok' }; }
      if (mode === 'fail') throw Object.assign(new Error('raw detail from server'), { body: { code: 'local-vision-unavailable' } });
      throw Object.assign(new Error('cancelled'), { body: { code: 'cancelled' } });
    },
    localize: (key) => `翻译:${key}`,
  });
  const a = runner.run('x.png');
  const b = runner.run('y.png');
  assert.equal(await b, null, '忙时第二次 run 直接返回 null 不重复请求');
  await a;
  assert.equal(calls, 1);

  mode = 'fail';
  await runner.run('x.png');
  assert.equal(runner.getState().problem, '翻译:ai.sparkle.localVisionUnavailable');
  assert.equal(runner.getState().problemDetail, 'raw detail from server');
  assert.equal(runner.getState().problemCode, 'local-vision-unavailable');

  mode = 'cancel';
  await runner.run('x.png');
  assert.equal(runner.getState().problem, null, '用户取消不弹错误横幅');
});
