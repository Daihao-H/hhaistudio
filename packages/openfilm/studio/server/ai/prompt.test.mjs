import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { HttpError } from '../http.mjs';
import { promptRoute } from './prompt.mjs';

/**
 * 这个测试钉住「提示词优化只走本机 Qwen2.5-1.5B-Instruct-Q4_K_M.gguf，不可在设置里换模型」：
 *  - 不管老 prefs.json 里 `promptAssistant.optimize` 残留的是 openai / ollama / 一段 JSON 还是空，都只问本机 localChat；
 *  - 旧的 config / translate / reverse 接口全部下线（404），不写任何模型配置；
 *  - 媒体方向（音乐配器/BPM、音效声源、图片构图光线、视频运镜机位）、tone、中文输出指令照常生效；
 *  - 按媒体配的 optimizeSkill（只改写法规则）仍然叠加；
 *  - 缺资产（model-not-installed）、空回答（empty-answer）、运行失败（provider-failed）如实报错，绝不退原文。
 */

const VIA = 'local-qwen/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf';

/** 本机模型替身：记住每次收到的 messages。 */
const localSpy = () => {
  const calls = [];
  const localChat = async (/** @type {any[]} */ messages) => {
    calls.push(messages);
    return { ok: true, text: '  改写后的提示词  ', reason: '' };
  };
  return { calls, localChat };
};

const prefsOf = (/** @type {Record<string, any>} */ start = {}) => {
  const data = { optimizeSkill: null, ...start };
  return {
    data,
    read: () => data,
    write: () => { throw new Error('提示词优化不该写 prefs'); },
  };
};

const call = async (/** @type {any} */ deps, /** @type {string} */ method, /** @type {string} */ path, /** @type {unknown} */ body) => {
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { this.status = s; }, end(/** @type {string} */ b) { this.body = b; } };
  const parts = path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: `/api/ai/${path}` });
  try {
    await promptRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts, deps);
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null, error: null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message, ...(e.extra ?? {}) }, error: e };
    throw e;
  }
};

test('固定走本机 Qwen2.5-1.5B：老 prefs 里残留的 openai/ollama/JSON 配置一律无视，不发任何远端请求', async () => {
  const { calls, localChat } = localSpy();
  const remote = [];
  const fetchImpl = async (/** @type {string} */ url) => { remote.push(url); throw new Error('不该访问远端服务'); };
  const legacy = [
    'openai',
    'ollama',
    'comfyui-qwen',
    JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }),
    null,
  ];
  for (const optimize of legacy) {
    const prefs = prefsOf({ promptAssistant: { optimize } });
    const done = await call({ prefs, fetchImpl, localChat, skills: () => [] }, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
    assert.equal(done.status, 200);
    assert.equal(done.body.text, '改写后的提示词');
    assert.equal(done.body.via, VIA);
  }
  assert.equal(calls.length, legacy.length, '每次都真的问了本机模型');
  assert.equal(remote.length, 0, '一次远端 HTTP 都不该发');
});

test('旧的 config / translate / reverse 接口全部下线为 404，也不碰 prefs', async () => {
  const { calls, localChat } = localSpy();
  const prefs = prefsOf({ promptAssistant: { optimize: 'openai' } });
  for (const [method, path, body] of [
    ['GET', 'prompt/config', undefined],
    ['PUT', 'prompt/config', { optimize: { provider: 'openai' } }],
    ['POST', 'prompt/translate', { text: 'hello', targetLang: 'Chinese' }],
    ['POST', 'prompt/reverse', { refs: ['https://example.com/a.png'], media: 'image' }],
  ]) {
    const got = await call({ prefs, localChat, skills: () => [] }, method, path, body);
    assert.equal(got.status, 404, `${method} ${path}`);
    assert.equal(got.error?.extra?.code, 'no-such-api');
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(prefs.data.promptAssistant, { optimize: 'openai' });
});

test('按媒体给专业方向：音乐配器/BPM、音效声源、图片构图光线、视频运镜机位；中文点名简体中文输出', async () => {
  const { calls, localChat } = localSpy();
  const expected = {
    music: ['音乐', '配器', 'BPM'],
    audio: ['音乐', '配器', 'BPM'],
    sfx: ['音效', '声源'],
    image: ['图片', '构图'],
    video: ['视频', '运镜'],
  };
  for (const [media, words] of Object.entries(expected)) {
    const done = await call({ prefs: prefsOf(), localChat, skills: () => [] }, 'POST', 'prompt/optimize', { text: '一句话', media });
    assert.equal(done.status, 200, media);
    const system = String(calls.at(-1)[0].content);
    for (const word of words) assert.ok(system.includes(word), `${media} 缺「${word}」`);
    assert.ok(String(calls.at(-1)[1].content).endsWith('（用简体中文输出）'), '中文原文点名简体中文输出');
  }
  /* 英文原文不强加中文后缀 */
  await call({ prefs: prefsOf(), localChat, skills: () => [] }, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(calls.at(-1)[1].content, 'a cat');
});

test('media=auto 走通用方向，tone 附在原文后且截断到 30 字', async () => {
  const { calls, localChat } = localSpy();
  const auto = await call({ prefs: prefsOf(), localChat, skills: () => [] }, 'POST', 'prompt/optimize', { text: '雨夜便利店', media: 'auto', tone: '电影感' });
  assert.equal(auto.status, 200);
  assert.ok(String(calls[0][0].content).includes('图片或视频'));
  assert.equal(calls[0][1].content, '雨夜便利店\n\n（风格倾向：电影感）\n\n（用简体中文输出）');

  const longTone = '长'.repeat(40);
  await call({ prefs: prefsOf(), localChat, skills: () => [] }, 'POST', 'prompt/optimize', { text: 'rainy shop', media: 'auto', tone: longTone });
  assert.equal(calls[1][1].content, `rainy shop\n\n（风格倾向：${'长'.repeat(30)}）`);
});

test('入参校验：非法 media 或空 text 回 400 bad-request，不问模型', async () => {
  const { calls, localChat } = localSpy();
  const deps = { prefs: prefsOf(), localChat, skills: () => [] };
  for (const body of [{ text: '', media: 'image' }, { text: '   ', media: 'image' }, { text: 'a cat', media: 'nonsense' }]) {
    const bad = await call(deps, 'POST', 'prompt/optimize', body);
    assert.equal(bad.status, 400);
    assert.equal(bad.error?.extra?.code, 'bad-request');
    assert.ok(!('text' in (bad.body ?? {})), '失败时不把原文当 text 退回去');
  }
  assert.equal(calls.length, 0);
});

test('按媒体指定的 optimizeSkill 仍叠加进系统提示词（只改写法规则），包括 audio→music 映射与 default 不套', async () => {
  const { calls, localChat } = localSpy();
  const skills = () => [
    { uid: 'local/gold', name: 'gold', category: 'image', instructions: 'golden hour light', refs: [] },
    { uid: 'local/song', name: 'song', category: 'music', instructions: 'four bars, then the chorus', refs: [] },
  ];
  const named = await call({
    prefs: prefsOf({ optimizeSkill: { image: 'local/gold' } }), localChat, skills,
  }, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(named.status, 200);
  assert.equal(named.body.via, VIA);
  assert.ok(String(calls[0][0].content).includes('golden hour light'));

  const audio = await call({
    prefs: prefsOf({ optimizeSkill: {} }), localChat, skills,
  }, 'POST', 'prompt/optimize', { text: 'a soft piano loop', media: 'audio' });
  assert.equal(audio.status, 200);
  assert.ok(String(calls[1][0].content).includes('four bars, then the chorus'));

  await call({
    prefs: prefsOf({ optimizeSkill: { music: 'default' } }), localChat, skills,
  }, 'POST', 'prompt/optimize', { text: 'a soft piano loop', media: 'music' });
  assert.ok(!String(calls[2][0].content).includes('four bars, then the chorus'));
});

test('缺资产回 model-not-installed（页面据此显示安装按钮），空回答与启动失败也如实报错', async () => {
  const depsOf = (/** @type {any} */ localChat) => ({ prefs: prefsOf(), localChat, skills: () => [] });
  const missing = await call(depsOf(async () => ({ ok: false, text: '', reason: 'not-installed' })), 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(missing.status, 400);
  assert.equal(missing.error?.extra?.code, 'model-not-installed');
  assert.match(missing.body.error, /Qwen2\.5-1\.5B-Instruct-Q4_K_M\.gguf/);
  assert.ok(!('text' in missing.body));

  const empty = await call(depsOf(async () => ({ ok: false, text: '', reason: 'empty-answer' })), 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(empty.status, 502);
  assert.equal(empty.error?.extra?.code, 'empty-answer');

  const broken = await call(depsOf(async () => ({ ok: false, text: '', reason: 'start-failed', detail: 'model did not start' })), 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(broken.status, 502);
  assert.equal(broken.error?.extra?.code, 'provider-failed');
  assert.match(broken.body.error, /model did not start/);
});
