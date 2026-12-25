import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { HttpError } from '../http.mjs';
import { promptRoute } from './prompt.mjs';
/* 设置页存进 prefs 的那个字符串就是这一份纯函数算出来的（studio/ui/src/lib/prompt-assistant-slot.ts）：
   import 它，才是真的把「页面存进去的」与「服务端读出来的」钉在一起，而不是各写各的形状。 */
import { COMFY_ID, comfySlotValue } from '../../ui/src/lib/prompt-assistant-slot.ts';

/**
 * 这个测试钉住什么：
 *  - 提示词助手的配置写进去再读出来还是它写的样子（存的就是既有的 prefs.promptAssistant）；
 *  - 没配模型的时候，三个动作都**如实报错**（有稳定的 code），绝不把原文原样还回来假装优化过；
 *  - 配好了的服务是真的被问到的（OpenAI 的对话形状：地址、请求头、请求体），答回来的话连同它来自哪个服务一起给回；
 *  - 服务连不上、没填密钥，都说清楚是什么问题，不说成别的；
 *  - 按媒体指定的 Skill，它的那些话真的进了这次的提问里 —— 音频那一档（页面的第三个 tab）也一样；
 *  - 设置页「ComfyUI (Qwen H3)」那两栏存进来的字符串，服务端真的读得出来、真的照它去问。
 */

/** 记住问了哪些、问了什么样的一次调用。 */
const spy = () => {
  const calls = [];
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ choices: [{ message: { content: '改写之后的提示词' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { calls, fetchImpl };
};

/** 一份在内存里的 prefs：写进去的东西读回来还是它写的样子（像 prefs.json 那样一个键一个键地合）。 */
const prefsOf = (start = {}) => {
  const data = { promptAssistant: null, optimizeSkill: null, ...start };
  return {
    data,
    read: () => data,
    write: (/** @type {Record<string, any>} */ patch) => {
      for (const [key, value] of Object.entries(patch)) {
        if (value && typeof value === 'object' && !Array.isArray(value) && data[key] && typeof data[key] === 'object') data[key] = { ...data[key], ...value };
        else data[key] = value;
      }
      return data;
    },
  };
};

/** 一次调用（像 server.mjs 那样：路径拆开，每一段解码）。 */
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

/** 一个有钥匙的服务、一份本地服务、一个没钥匙的服务。 */
const keysOf = (/** @type {string} */ key) => ({
  settings: async () => ({ keys: {}, use: {}, model: {}, off: [], custom: [], accounts: {}, libraryOff: false, librarySemanticRemote: false }),
  providerKey: (/** @type {any} */ service) => (service.id === 'openai' && key ? { key, source: 'file', env: '' } : null),
});

test('配置写进去再读出来，还是写进去的样子', async () => {
  const prefs = prefsOf();
  const deps = { prefs };
  const put = await call(deps, 'PUT', 'prompt/config', {
    optimize: { provider: 'openai', modelId: 'gpt-4o-mini' },
    translate: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', modelId: 'qwen3' },
    vision: { modelId: 'qwen2.5vl' },
  });
  assert.equal(put.status, 200);
  assert.deepEqual(put.body.optimize, { provider: 'openai', modelId: 'gpt-4o-mini' });
  assert.deepEqual(put.body.translate, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', modelId: 'qwen3' });
  assert.deepEqual(put.body.vision, { modelId: 'qwen2.5vl' });
  /* 存在既有的 prefs 里（promptAssistant），不另建存储 */
  assert.match(String(prefs.data.promptAssistant.optimize), /"provider":"openai"/);
  const got = await call(deps, 'GET', 'prompt/config');
  assert.equal(got.status, 200);
  assert.deepEqual(got.body.optimize, { provider: 'openai', modelId: 'gpt-4o-mini' });
  assert.deepEqual(got.body.translate, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', modelId: 'qwen3' });
  assert.deepEqual(got.body.vision, { modelId: 'qwen2.5vl' });
});

test('prefs 里存的是一个服务名（页面那边存的就是这种），也读得出服务', async () => {
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: 'openai' } }) };
  const got = await call(deps, 'GET', 'prompt/config');
  assert.equal(got.status, 200);
  assert.deepEqual(got.body.optimize, { provider: 'openai' });
});

test('没配模型的时候，如实报错，不把原文还回来', async () => {
  const { calls, fetchImpl } = spy();
  const deps = { prefs: prefsOf(), keys: keysOf('sk-test'), fetchImpl };
  const optimize = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(optimize.status, 400);
  assert.equal(optimize.error?.extra?.code, 'no-prompt-model');
  assert.ok(!('text' in (optimize.body ?? {})), '没有优化过的话，就不该有 text');
  const translate = await call(deps, 'POST', 'prompt/translate', { text: 'hello', targetLang: 'Chinese' });
  assert.equal(translate.status, 400);
  assert.equal(translate.error?.extra?.code, 'no-prompt-model');
  assert.ok(!('text' in (translate.body ?? {})));
  const reverse = await call(deps, 'POST', 'prompt/reverse', { refs: ['https://example.com/a.png'], media: 'image' });
  assert.equal(reverse.status, 400);
  assert.equal(reverse.error?.extra?.code, 'no-prompt-model');
  assert.equal(calls.length, 0, '没有模型，就一次也不该去问服务');
});

test('音频那一档也是认的：页面上第三个 tab 就是它', async () => {
  const { calls, fetchImpl } = spy();
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) } }), keys: keysOf('sk-test'), fetchImpl };
  /* audio（页面的 MediaKind）要认；music 是它的别名，也要认 */
  for (const media of ['audio', 'music']) {
    const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media });
    assert.equal(done.status, 200, media);
    assert.equal(done.body.text, '改写之后的提示词', media);
  }
  assert.equal(calls.length, 2);
  /* 不认的还是不认 */
  const wrong = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'nonsense' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.error?.extra?.code, 'bad-request');
});

test('按媒体给不同的专业方向：音乐补配器/BPM，音效补声源/空间，图片补场景/光线，视频补运镜/机位', async () => {
  const { calls, fetchImpl } = spy();
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) } }), keys: keysOf('sk-test'), fetchImpl };
  const expected = {
    music: ['音乐', '配器', 'BPM'],
    sfx: ['音效', '声源', '空间'],
    image: ['图片', '构图', '光线'],
    video: ['视频', '运镜', '机位'],
  };
  for (const [media, words] of Object.entries(expected)) {
    const done = await call(deps, 'POST', 'prompt/optimize', { text: '一句话', media });
    assert.equal(done.status, 200, media);
    const sent = JSON.parse(String(calls.at(-1).init.body));
    const system = String(sent.messages[0].content);
    for (const word of words) assert.ok(system.includes(word), `${media} 缺「${word}」`);
  }
  assert.equal(calls.length, 4);
});

test('media=auto 走通用方向，可选 tone 作为风格倾向附在用户原文后', async () => {
  const { calls, fetchImpl } = spy();
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) } }), keys: keysOf('sk-test'), fetchImpl };
  const auto = await call(deps, 'POST', 'prompt/optimize', { text: '雨夜便利店', media: 'auto', tone: '电影感' });
  assert.equal(auto.status, 200);
  const sent = JSON.parse(String(calls.at(-1).init.body));
  assert.ok(String(sent.messages[0].content).includes('图片或视频'));
  assert.equal(sent.messages[1].content, '雨夜便利店\n\n（风格倾向：电影感）');
  const plain = await call(deps, 'POST', 'prompt/optimize', { text: '雨夜便利店', media: 'sfx' });
  assert.equal(plain.status, 200);
  const sentPlain = JSON.parse(String(calls.at(-1).init.body));
  assert.equal(sentPlain.messages[1].content, '雨夜便利店', '不传 tone 时原文不附加内容');
});

test('配好了的服务是真的被问到的，答回来的话带着它来自哪个服务', async () => {
  const { calls, fetchImpl } = spy();
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) } }), keys: keysOf('sk-test'), fetchImpl };
  const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(done.status, 200);
  assert.equal(done.body.text, '改写之后的提示词');
  assert.equal(done.body.via, 'openai/gpt-4o-mini');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(calls[0].init.headers.authorization, 'Bearer sk-test');
  const sent = JSON.parse(String(calls[0].init.body));
  assert.equal(sent.model, 'gpt-4o-mini');
  assert.ok(sent.messages.some((/** @type {any} */ m) => m.content.includes('a cat')));
});

test('翻译按给的语言问，答回来的是服务的话', async () => {
  const { calls, fetchImpl } = spy();
  const deps = { prefs: prefsOf({ promptAssistant: { translate: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) } }), keys: keysOf('sk-test'), fetchImpl };
  const done = await call(deps, 'POST', 'prompt/translate', { text: 'hello', targetLang: 'Chinese' });
  assert.equal(done.status, 200);
  assert.equal(done.body.text, '改写之后的提示词');
  assert.equal(done.body.via, 'openai/gpt-4o-mini');
  const sent = JSON.parse(String(calls[0].init.body));
  assert.ok(sent.messages[0].content.includes('Chinese'), '要问的是给的那种语言');
});

test('反推把参考图当图片发去，问的是配好的视觉模型', async () => {
  const { calls, fetchImpl } = spy();
  const deps = {
    prefs: prefsOf({
      promptAssistant: {
        optimize: JSON.stringify({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', modelId: 'qwen3' }),
        vision: JSON.stringify({ modelId: 'qwen2.5vl' }),
      },
    }),
    keys: keysOf('sk-test'),
    fetchImpl,
  };
  const done = await call(deps, 'POST', 'prompt/reverse', { refs: ['https://example.com/a.png'], media: 'image' });
  assert.equal(done.status, 200);
  assert.equal(done.body.via, 'ollama/qwen2.5vl@http://127.0.0.1:11434/v1');
  assert.equal(calls[0].url, 'http://127.0.0.1:11434/v1/chat/completions');
  const sent = JSON.parse(String(calls[0].init.body));
  assert.equal(sent.model, 'qwen2.5vl');
  const parts = sent.messages.at(-1).content;
  assert.ok(Array.isArray(parts));
  assert.ok(parts.some((/** @type {any} */ p) => p.type === 'image_url' && p.image_url.url === 'https://example.com/a.png'));
});

test('服务连不上，如实说是连不上', async () => {
  const deps = {
    prefs: prefsOf({ promptAssistant: { optimize: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) } }),
    keys: keysOf('sk-test'),
    fetchImpl: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:443'); },
  };
  const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(done.status, 502);
  assert.equal(done.error?.extra?.code, 'provider-unavailable');
  assert.ok(!('text' in (done.body ?? {})));
});

test('服务没有钥匙，说清楚是缺钥匙', async () => {
  const { fetchImpl } = spy();
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) } }), keys: keysOf(''), fetchImpl };
  const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(done.status, 400);
  assert.equal(done.error?.extra?.code, 'no-key');
  assert.ok(!('text' in (done.body ?? {})));
});

test('按媒体指定的 Skill，它的话进了这次的提问', async () => {
  const { calls, fetchImpl } = spy();
  const deps = {
    prefs: prefsOf({
      promptAssistant: { optimize: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) },
      optimizeSkill: { image: 'local/gold' },
    }),
    keys: keysOf('sk-test'),
    fetchImpl,
    skills: () => [{ uid: 'local/gold', name: 'gold', category: 'image', instructions: 'golden hour light', refs: [] }],
  };
  const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(done.status, 200);
  const sent = JSON.parse(String(calls[0].init.body));
  assert.ok(sent.messages[0].content.includes('golden hour light'), '指定的那个 Skill 的话要进去');
});

test('音频那一档的提示词优化也套得上技能（页面的第三个 tab 就是它）', async () => {
  const { calls, fetchImpl } = spy();
  const skills = () => [{ uid: 'local/song', name: 'song', category: 'music', instructions: 'four bars, then the chorus', refs: [] }];
  const stored = { promptAssistant: { optimize: JSON.stringify({ provider: 'openai', modelId: 'gpt-4o-mini' }) } };
  /* 指定的那个：按 uid 认（存的是 music 那一档） */
  const named = await call({ prefs: prefsOf({ ...stored, optimizeSkill: { music: 'local/song' } }), keys: keysOf('sk-test'), fetchImpl, skills }, 'POST', 'prompt/optimize', { text: 'a soft piano loop', media: 'audio' });
  assert.equal(named.status, 200);
  assert.ok(JSON.parse(String(calls[0].init.body)).messages[0].content.includes('four bars, then the chorus'), '指定的那个技能的话要进去');
  /* 自动挑：音频档挑的是音乐那一类的技能（修之前恒为 null，一个字都不套） */
  const auto = await call({ prefs: prefsOf({ ...stored, optimizeSkill: {} }), keys: keysOf('sk-test'), fetchImpl, skills }, 'POST', 'prompt/optimize', { text: 'a soft piano loop', media: 'audio' });
  assert.equal(auto.status, 200);
  assert.ok(JSON.parse(String(calls[1].init.body)).messages[0].content.includes('four bars, then the chorus'), '自动挑也要挑到音乐那一类');
  /* 不用技能：那就是不用 */
  const none = await call({ prefs: prefsOf({ ...stored, optimizeSkill: { music: 'default' } }), keys: keysOf('sk-test'), fetchImpl, skills }, 'POST', 'prompt/optimize', { text: 'a soft piano loop', media: 'audio' });
  assert.equal(none.status, 200);
  assert.ok(!JSON.parse(String(calls[2].init.body)).messages[0].content.includes('four bars, then the chorus'), '设为不用技能，就不套');
});

/* 下面两条钉的是「设置页那两栏存进来的字符串，服务端真的读得出来」这件事。 */

test('设置页的 ComfyUI 两栏（地址与模型名）存进来，服务端读得出、真的照它去问', async () => {
  const { calls, fetchImpl } = spy();
  /* 页面那边存的就是这个字符串（studio/ui/src/lib/prompt-assistant-slot.ts 的 comfySlotValue） */
  const stored = comfySlotValue({ baseUrl: 'http://127.0.0.1:8188/v1', modelId: 'Qwen3-8B' });
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: stored } }), keys: keysOf(''), fetchImpl, providers: [] };
  const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(done.status, 200, '两栏都存进去了，就不该再被拒');
  assert.equal(done.body.via, 'comfyui-qwen/Qwen3-8B@http://127.0.0.1:8188/v1');
  assert.equal(calls.length, 1, '只问一次');
  assert.equal(calls[0].url, 'http://127.0.0.1:8188/v1/chat/completions', '照它自己配的地址去问');
  assert.equal(JSON.parse(String(calls[0].init.body)).model, 'Qwen3-8B', '照它自己说的模型名去问');
  /* 读回来的配置也是这两栏 */
  const got = await call(deps, 'GET', 'prompt/config');
  assert.deepEqual(got.body.optimize, { provider: COMFY_ID, baseUrl: 'http://127.0.0.1:8188/v1', modelId: 'Qwen3-8B' });
});

test('ComfyUI 那一档没有填地址与模型名：用随库的本机千问顶上，本机也没有才如实说资产没找到', async () => {
  const { calls, fetchImpl } = spy();
  const ask = (optimize, localChat) => call({ prefs: prefsOf({ promptAssistant: { optimize } }), keys: keysOf(''), fetchImpl, providers: [], localChat }, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  /* 只选了后端（两栏都空，页面存的是裸 id）：落到本机千问，本机有资产就照常回答 */
  const bare = await ask(COMFY_ID, async () => ({ ok: true, text: '一只橘猫坐在窗台上，午后侧光', reason: '' }));
  assert.equal(bare.status, 200);
  assert.equal(bare.body.text, '一只橘猫坐在窗台上，午后侧光');
  assert.match(String(bare.body.via), /^local-qwen\//, 'via 说的是本机千问，不是 ComfyUI');
  assert.equal(calls.length, 0, '本机千问不走 HTTP 表，不该有这个服务的请求');
  /* 本机千问也没有资产：如实说没装，不说成「没配模型」或「没答出来」 */
  const none = await ask(COMFY_ID, async () => ({ ok: false, text: '', reason: 'not-installed' }));
  assert.equal(none.status, 400);
  assert.equal(none.error?.extra?.code, 'model-not-installed');
  /* 只填了地址：那一栏是完整的 ComfyUI 配置，缺的是模型名 —— 照实说，别偷偷换成本机 */
  const half = await ask(comfySlotValue({ baseUrl: 'http://127.0.0.1:8188/v1', modelId: '' }), async () => ({ ok: true, text: 'x', reason: '' }));
  assert.equal(half.status, 400);
  assert.equal(half.error?.extra?.code, 'no-prompt-model');
  assert.equal(calls.length, 0, '没有配全，就一次也不该去问服务');
});

test('设置里选「本机千问」：不问任何 HTTP 服务，资产缺失说 model-not-installed', async () => {
  const { calls, fetchImpl } = spy();
  const ask = (localChat) => call({ prefs: prefsOf({ promptAssistant: { optimize: 'local-qwen' } }), keys: keysOf(''), fetchImpl, providers: [], localChat }, 'POST', 'prompt/optimize', { text: '雨夜街头', media: 'image' });
  const done = await ask(async () => ({ ok: true, text: '雨夜霓虹街头，撑伞人穿深蓝风衣', reason: '' }));
  assert.equal(done.status, 200);
  assert.equal(done.body.via, 'local-qwen/qwen3-1.7b');
  assert.equal(calls.length, 0);
  const broken = await ask(async () => ({ ok: false, text: '', reason: 'start-failed', detail: 'model did not start' }));
  assert.equal(broken.status, 502);
  assert.equal(broken.error?.extra?.code, 'provider-failed');
});

test('本机千问没有视觉投影器：看图反推照实拒绝，不发图', async () => {
  const { calls, fetchImpl } = spy();
  const deps = {
    prefs: prefsOf({ promptAssistant: { optimize: 'local-qwen', vision: 'local-qwen' } }),
    keys: keysOf(''), fetchImpl, providers: [], localChat: async () => ({ ok: true, text: 'x', reason: '' }),
    currentProject: async () => ({ path: process.cwd() }),
  };
  const done = await call(deps, 'POST', 'prompt/reverse', { refs: ['a.png'], media: 'image' });
  assert.equal(done.status, 400);
  assert.equal(done.error?.extra?.code, 'no-vision-model');
  assert.equal(calls.length, 0);
});

/* 下面三条钉的是「页面那边存的就是一个 id」这件事：服务端要把它读成真的能用的那一组。 */

test('页面存的是服务 id（openai），服务端真的拿它去问，模型从它自己的清单里取', async () => {
  const { calls, fetchImpl } = spy();
  const deps = {
    prefs: prefsOf({ promptAssistant: { optimize: 'openai' } }),
    keys: keysOf('sk-test'),
    fetchImpl,
    providers: [{ id: 'openai', models: { translate: [{ id: 'gpt-4o-mini' }] } }],
  };
  const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(done.status, 200);
  assert.equal(done.body.via, 'openai/gpt-4o-mini');
  assert.equal(calls.length, 1, '只问一次');
  assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(JSON.parse(String(calls[0].init.body)).model, 'gpt-4o-mini');
});

test('本地后端（ollama）：地址是它默认的那个，模型是问它自己要来的', async () => {
  const calls = [];
  const fetchImpl = async (/** @type {string} */ url) => {
    calls.push(url);
    const body = url.endsWith('/models') ? { data: [{ id: 'qwen3' }] } : { choices: [{ message: { content: '改写之后的提示词' } }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: 'ollama' } }), keys: keysOf(''), fetchImpl, providers: [] };
  const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(done.status, 200);
  assert.equal(done.body.via, 'ollama/qwen3');
  assert.equal(calls[0], 'http://127.0.0.1:11434/v1/models', '先问它自己有什么模型');
  assert.equal(calls[1], 'http://127.0.0.1:11434/v1/chat/completions');
});

test('应用里自己的模型（密钥在应用里），服务端看不到它，如实说没配模型，一次也不问', async () => {
  const { calls, fetchImpl } = spy();
  const deps = { prefs: prefsOf({ promptAssistant: { optimize: 'byok-my-own-model' } }), keys: keysOf('sk-test'), fetchImpl, providers: [] };
  const done = await call(deps, 'POST', 'prompt/optimize', { text: 'a cat', media: 'image' });
  assert.equal(done.status, 400);
  assert.equal(done.error?.extra?.code, 'no-prompt-model');
  assert.equal(calls.length, 0);
});
