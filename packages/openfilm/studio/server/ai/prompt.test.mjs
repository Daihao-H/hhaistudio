import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError } from '../http.mjs';
import { promptRoute, OPTIMIZE_TEXT_MAX } from './prompt.mjs';
import { ffmpegPrograms } from '../../../src/ffmpeg-bin.mjs';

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

/* ── 看图反推（视觉通道）：本地开源视觉服务优先不外传；本地没有走已配 Key 的 Ark 并降级候选 ── */

const pngFile = () => {
  const root = mkdtempSync(join(tmpdir(), 'prompt-reverse-'));
  // 1x1 PNG 头字节（反推只验 data URI 编码与 mime，不解码像素）
  writeFileSync(join(root, 'pic.png'), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
  return root;
};

const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

test('反推优先用本机开源视觉模型（Ollama），图片转 base64 data URI，绝不发往云端', async () => {
  const root = pngFile();
  const seen = [];
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    seen.push(url);
    if (url.endsWith('/models')) return reply(200, { data: [{ id: 'qwen2.5vl:7b' }, { id: 'nomic-embed-text' }] });
    if (url.includes('11434') && url.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'qwen2.5vl:7b');
      const parts = body.messages[0].content;
      assert.equal(parts[0].type, 'text');
      assert.match(parts[1].image_url.url, /^data:image\/png;base64,/);
      return reply(200, { choices: [{ message: { content: '雨夜霓虹街头，浅景深，电影感构图' } }] });
    }
    throw new Error(`不该访问：${url}`);
  };
  const got = await call({
    fetchImpl,
    readSettings: async () => ({ keys: { 'doubao-ark': 'ark-secret' }, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], media: 'image', projectId: 'p1' });
  assert.equal(got.status, 200);
  assert.equal(got.body.text, '雨夜霓虹街头，浅景深，电影感构图');
  assert.equal(got.body.via, 'ollama/qwen2.5vl:7b');
  assert.ok(seen.every((u) => u.startsWith('http://127.0.0.1:11434')), '只访问本机视觉服务');
});

test('本机无视觉模型时走已配 Ark Key：自动挑候选模型并在未开通时降级到下一个', async () => {
  const root = pngFile();
  const tried = [];
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (url.startsWith('http://127.0.0.1:')) throw new Error('本地服务未启动');
    if (url.endsWith('/models')) {
      assert.equal(init.headers.authorization, 'Bearer ark-test-key');
      return reply(200, { data: [
        { id: 'doubao-seedance-2-6-261215' }, // 视频生成模型不能混入候选
        { id: 'doubao-seed-2-1-pro-260915' },
        { id: 'doubao-seed-2-1-lite-260915' },
      ] });
    }
    const model = JSON.parse(init.body).model;
    tried.push(model);
    if (tried.length === 1) return reply(404, { error: { message: 'ModelNotOpen: not activated' } });
    return reply(200, { choices: [{ message: { content: '  暖色台灯下的木质书桌，俯拍视角，写实摄影  ' } }] });
  };
  const got = await call({
    fetchImpl,
    readSettings: async () => ({ keys: { 'doubao-ark': 'ark-test-key' }, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.equal(got.status, 200);
  assert.equal(got.body.text, '暖色台灯下的木质书桌，俯拍视角，写实摄影');
  assert.equal(tried.length, 2, '第一个候选未开通后自动试第二个');
  assert.ok(tried.every((m) => m.startsWith('doubao-seed-')), `候选应是多模态对话模型而非视频生成模型：${tried}`);
  assert.match(got.body.via, /^doubao-ark\//);
});

test('反推如实拒绝：无视觉模型 no-vision-model、路径穿越 bad-request、缺参考图 bad-request', async () => {
  const root = pngFile();
  const offlineFetch = async () => { throw new Error('connection refused'); };
  const none = await call({
    fetchImpl: offlineFetch,
    env: {}, // 隔离测试进程里可能存在的 OPENFILM_VISION_* / ARK_API_KEY / OPENAI_API_KEY
    readSettings: async () => ({ keys: {}, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.equal(none.status, 400);
  assert.equal(none.error?.extra?.code, 'no-vision-model');

  const outside = await call({ fetchImpl: offlineFetch, project: async () => ({ path: root }) }, 'POST', 'prompt/reverse', { refs: ['../secret.png'], projectId: 'p1' });
  assert.equal(outside.status, 400);
  assert.equal(outside.error?.extra?.code, 'bad-request');

  const empty = await call({}, 'POST', 'prompt/reverse', { refs: [] });
  assert.equal(empty.status, 400);
});

const validPng = () => Buffer.concat([
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
  Buffer.alloc(32, 1),
]);

const localVisionSpy = () => {
  const seen = [];
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    seen.push({ url, init });
    if (url.endsWith('/models')) return reply(200, { data: [{ id: 'qwen2.5vl:7b' }] });
    if (url.endsWith('/chat/completions')) return reply(200, { choices: [{ message: { content: '反推结果' } }] });
    throw new Error(`unexpected url: ${url}`);
  };
  return { seen, fetchImpl };
};

test('P1-5 本地参考图走 readable() 与图片魔数：.film/、绝对路径逃逸、伪装图片一律拒绝', async () => {
  const root = pngFile();
  const mkdirSyncRef = await import('node:fs').then((m) => m.mkdirSync);
  mkdirSyncRef(join(root, '.film'), { recursive: true });
  writeFileSync(join(root, '.film', 'hidden.png'), validPng());
  writeFileSync(join(root, 'fake.png'), Buffer.from('<html><script>alert(1)</script></html>'));
  const outsideFile = join(root, '..', `outside-${process.pid}.png`);
  writeFileSync(outsideFile, validPng());
  try {
    const { seen, fetchImpl } = localVisionSpy();
    const deps = { fetchImpl, env: {}, readSettings: async () => ({ keys: {}, off: [] }), project: async () => ({ path: root }) };
    for (const ref of ['.film/hidden.png', 'fake.png', outsideFile]) {
      const got = await call(deps, 'POST', 'prompt/reverse', { refs: [ref], projectId: 'p1' });
      assert.equal(got.status, 400, ref);
      assert.equal(got.error?.extra?.code, 'bad-request', ref);
    }
    assert.equal(seen.length, 0, '非法参考图不进入模型调用');

    /* 绝对路径指向项目内文件仍然允许（项目内绝对路径由 relative 换算后经 readable 校验） */
    const ok = await call(deps, 'POST', 'prompt/reverse', { refs: [join(root, 'pic.png')], projectId: 'p1' });
    assert.equal(ok.status, 200);
  } finally {
    try { (await import('node:fs')).rmSync(outsideFile, { force: true }); } catch {}
  }
});

test('P1-5 远程参考图防 SSRF：环回/私网/云元数据/IPv6 环回/DNS 指向私网一律拦截且不发请求', async () => {
  const root = pngFile();
  const called = [];
  const fetchImpl = async (/** @type {string} */ url) => { called.push(url); return reply(200, validPng()); };
  const deps = {
    fetchImpl, env: {}, readSettings: async () => ({ keys: {}, off: [] }),
    lookupImpl: async () => [{ address: '192.168.1.100' }],
    project: async () => ({ path: root }),
  };
  const urls = [
    'http://127.0.0.1:4748/a.png',
    'http://localhost:8080/a.png',
    'http://169.254.169.254/latest/meta-data/iam',
    'http://10.1.2.3/a.png',
    'http://192.168.1.1/a.png',
    'http://172.16.0.1/a.png',
    'http://[::1]/a.png',
    'http://[::ffff:127.0.0.1]/a.png',
    'http://internal.example.com/a.png', // DNS 解析到 192.168.1.100
    'file:///etc/passwd',
  ];
  for (const url of urls) {
    const got = await call(deps, 'POST', 'prompt/reverse', { refs: [url], projectId: 'p1' });
    assert.equal(got.status, 400, url);
    assert.equal(got.error?.extra?.code, 'bad-request', url);
  }
  assert.deepEqual(called, [], '内网目标一个请求都不发出');
});

test('P1-5 远程参考图防重定向跳内网、限制跳数、手动 redirect:manual', async () => {
  const root = pngFile();
  const seen = [];
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    seen.push(url);
    assert.equal(init.redirect, 'manual');
    return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:9000/secret.png' } });
  };
  const deps = { fetchImpl, env: {}, readSettings: async () => ({ keys: {}, off: [] }), project: async () => ({ path: root }) };
  const got = await call(deps, 'POST', 'prompt/reverse', { refs: ['http://93.184.216.34/a.png'], projectId: 'p1' });
  assert.equal(got.status, 400);
  assert.deepEqual(seen, ['http://93.184.216.34/a.png'], '重定向目标为环回地址时在第一跳就拒绝，不发第二次请求');

  /* 公网之间无限互相重定向：最多跟 3 跳后停止 */
  const loopSeen = [];
  const loopFetch = async (/** @type {string} */ url, /** @type {any} */ init) => {
    loopSeen.push(url);
    assert.equal(init.redirect, 'manual');
    return new Response(null, { status: 302, headers: { location: 'http://93.184.216.34/next.png' } });
  };
  const looped = await call({ ...deps, fetchImpl: loopFetch }, 'POST', 'prompt/reverse', { refs: ['http://93.184.216.34/start.png'], projectId: 'p1' });
  assert.equal(looped.status, 400);
  assert.equal(loopSeen.length, 4, '初始 1 次 + 最多 3 次重定向');
});

test('P1-5 远程参考图流式限量、Content-Length 预检与图片魔数判定 MIME', async () => {
  const root = pngFile();
  const depsBase = { env: {}, readSettings: async () => ({ keys: {}, off: [] }), project: async () => ({ path: root }) };

  /* Content-Length 直接超限：直接 cancel 响应体，不构造流读取器 */
  let bodyCancelled = false;
  const bigHeaderFetch = async () => /** @type {any} */ ({
    ok: true, status: 200,
    headers: new Headers({ 'content-length': String(20 * 1024 * 1024), 'content-type': 'image/png' }),
    body: { cancel: async () => { bodyCancelled = true; } },
  });
  const bigHeader = await call({ ...depsBase, fetchImpl: bigHeaderFetch }, 'POST', 'prompt/reverse', { refs: ['http://93.184.216.34/big.png'], projectId: 'p1' });
  assert.equal(bigHeader.status, 400);
  assert.match(bigHeader.body.error, /10MB/);
  assert.equal(bodyCancelled, true, 'Content-Length 超限直接取消响应体');

  /* 无 Content-Length、分块流累计超 10MB：流式中断 */
  let chunksSent = 0;
  let cancelled = false;
  const mb = new Uint8Array(1024 * 1024);
  const chunkedFetch = async () => new Response(new ReadableStream({
    pull(controller) { chunksSent += 1; controller.enqueue(mb); if (chunksSent >= 20) controller.close(); },
    cancel() { cancelled = true; },
  }), { status: 200, headers: { 'content-type': 'image/png' } });
  const chunked = await call({ ...depsBase, fetchImpl: chunkedFetch }, 'POST', 'prompt/reverse', { refs: ['http://93.184.216.34/stream.png'], projectId: 'p1' });
  assert.equal(chunked.status, 400);
  assert.match(chunked.body.error, /10MB/);
  assert.ok(chunksSent < 20, `超过 10MB 后立即中止，绝不把 20MB 流读完（实际拉流 ${chunksSent} 次）`);
  assert.equal(cancelled, true, '超限流被 cancel 释放');

  /* content-type 撒谎说是 text/plain，但真实字节是 PNG：MIME 按魔数给 image/png */
  const { fetchImpl: baseSpy } = localVisionSpy();
  const pngAsTextFetch = async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (url.startsWith('http://93.184.216.34/')) return new Response(validPng(), { status: 200, headers: { 'content-type': 'text/plain' } });
    return baseSpy(url, init);
  };
  const sniffed = await call({ ...depsBase, fetchImpl: pngAsTextFetch }, 'POST', 'prompt/reverse', { refs: ['http://93.184.216.34/pic'], projectId: 'p1' });
  assert.equal(sniffed.status, 200);

  /* content-type 谎报 image/png 但内容是脚本：拒绝 */
  const fakePngFetch = async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (url.startsWith('http://93.184.216.34/')) return new Response(Buffer.from('#!/bin/sh\necho pwned'), { status: 200, headers: { 'content-type': 'image/png' } });
    return baseSpy(url, init);
  };
  const fakePng = await call({ ...depsBase, fetchImpl: fakePngFetch }, 'POST', 'prompt/reverse', { refs: ['http://93.184.216.34/evil.png'], projectId: 'p1' });
  assert.equal(fakePng.status, 400);
});

test('P1-6 显式 OPENFILM_VISION_BASE_URL 为独占通道：/models 挂了或推理失败都不静默外发到 Ark', async () => {
  const root = pngFile();
  const seen = [];
  const fetchImpl = async (/** @type {string} */ url) => {
    seen.push(url);
    if (url.startsWith('http://127.0.0.1:9999/')) throw new Error('connection refused');
    if (url.includes('volces.com') || url.includes('openai.com')) return reply(200, { data: [{ id: 'doubao-seed-2-1-lite' }] });
    return reply(200, { data: [{ id: 'qwen2.5vl:7b' }] });
  };
  const down = await call({
    fetchImpl,
    env: { OPENFILM_VISION_BASE_URL: 'http://127.0.0.1:9999/v1' },
    readSettings: async () => ({ keys: { 'doubao-ark': 'ark-key' }, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.equal(down.status, 502);
  assert.equal(down.error?.extra?.code, 'local-vision-unavailable');
  assert.match(down.body.error, /图片没有发往云端/);
  assert.ok(seen.every((u) => u.startsWith('http://127.0.0.1:9999/')), '显式本地端点不可达时绝不请求 Ark/OpenAI');

  /* /models 正常但 chat/completions 失败：同样只在显式端点上失败，不外发云端 */
  const chatSeen = [];
  const chatFailFetch = async (/** @type {string} */ url) => {
    chatSeen.push(url);
    if (url.startsWith('http://127.0.0.1:9999/')) {
      if (url.endsWith('/models')) return reply(200, { data: [{ id: 'qwen2.5vl:7b' }] });
      throw new Error('chat boom');
    }
    return reply(200, { choices: [{ message: { content: 'cloud answered (leak!)' } }] });
  };
  const chatFail = await call({
    fetchImpl: chatFailFetch,
    env: { OPENFILM_VISION_BASE_URL: 'http://127.0.0.1:9999/v1' },
    readSettings: async () => ({ keys: { 'doubao-ark': 'ark-key' }, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.notEqual(chatFail.status, 200);
  assert.ok(chatSeen.every((u) => u.startsWith('http://127.0.0.1:9999/')), '推理失败也不切云端');

  /* 显式指定了 OPENFILM_VISION_MODEL：无需先探 /models，直接用该模型请求显式端点 */
  const directSeen = [];
  const directFetch = async (/** @type {string} */ url, /** @type {any} */ init) => {
    directSeen.push(url);
    if (url.endsWith('/chat/completions')) {
      assert.equal(JSON.parse(init.body).model, 'my-local-vlm');
      return reply(200, { choices: [{ message: { content: 'ok local' } }] });
    }
    throw new Error('models should not be required when model is set');
  };
  const direct = await call({
    fetchImpl: directFetch,
    env: { OPENFILM_VISION_BASE_URL: 'http://127.0.0.1:9999/v1/', OPENFILM_VISION_MODEL: 'my-local-vlm' },
    readSettings: async () => ({ keys: { 'doubao-ark': 'ark-key' }, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.equal(direct.status, 200);
  assert.deepEqual(directSeen, ['http://127.0.0.1:9999/v1/chat/completions']);
});

test('P1-6 设置里断开（off）的 doubao-ark / openai 不被环境变量 Key 绕过', async () => {
  const root = pngFile();
  const seen = [];
  const fetchImpl = async (/** @type {string} */ url) => {
    seen.push(url);
    if (url.startsWith('http://127.0.0.1:')) return reply(200, { data: [] }); // 本机没视觉模型
    return reply(200, { data: [{ id: 'doubao-seed-2-1-lite' }], choices: [{ message: { content: 'leak' } }] });
  };
  const got = await call({
    fetchImpl,
    env: { ARK_API_KEY: 'env-ark-secret', OPENAI_API_KEY: 'env-openai-secret' },
    readSettings: async () => ({ keys: {}, off: ['doubao-ark', 'openai'] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.equal(got.status, 400);
  assert.equal(got.error?.extra?.code, 'no-vision-model');
  assert.ok(seen.every((u) => u.startsWith('http://127.0.0.1:')), 'off 后环境变量 Key 不得触发任何云端请求');
});

test('P2-1 Ark 模型筛选覆盖 doubao-1.5-vision 等命名并排除绘图/视频/语音模型，OpenAI 不再被 Ark 挤掉', async () => {
  const root = pngFile();
  const tried = [];
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (url.startsWith('http://127.0.0.1:')) throw new Error('local down');
    if (url.endsWith('/models')) {
      return reply(200, { data: [
        { id: 'doubao-seedream-4-5-251128' }, // 绘图模型不能混入
        { id: 'doubao-seedance-2-0-250615' }, // 视频模型不能混入
        { id: 'doubao-tts-2-0' },
        { id: 'doubao-1.5-vision-pro-250328' },
        { id: 'doubao-seed-2-1-lite-260915' },
        { id: 'doubao-seed-2-0-pro-260515' },
      ] });
    }
    const model = JSON.parse(init.body).model;
    tried.push(model);
    /* Ark 前几个候选全部失败，逼到跨 provider 的 OpenAI 兜底 */
    if (!url.includes('openai.com')) return reply(500, { error: { message: 'ark model broken' } });
    return reply(200, { choices: [{ message: { content: 'openai cross-provider answer' } }] });
  };
  const got = await call({
    fetchImpl, env: {},
    readSettings: async () => ({ keys: { 'doubao-ark': 'ark-k', openai: 'openai-k' }, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.equal(got.status, 200);
  assert.equal(got.body.text, 'openai cross-provider answer');
  assert.match(got.body.via, /^openai\/gpt-4o-mini/);
  assert.ok(tried.includes('gpt-4o-mini'), 'OpenAI 排在第 2 位，Ark 首选失败后跨 provider 尝试 OpenAI');
  assert.ok(!tried.some((m) => /seedream|seedance|tts/i.test(m)), '非对话视觉模型不进入 chat 请求');

  /* 不配置 OpenAI 时 Ark 独占候选（最多 3 个），doubao-1.5-vision-pro 应在 3 个 Ark 备选里被真正尝试 */
  const triedArkOnly = [];
  const fetchArkOnly = async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (url.startsWith('http://127.0.0.1:')) throw new Error('local down');
    if (url.endsWith('/models')) {
      return reply(200, { data: [
        { id: 'doubao-seedream-4-5-251128' }, { id: 'doubao-seedance-2-0-250615' }, { id: 'doubao-tts-2-0' },
        { id: 'doubao-1.5-vision-pro-250328' }, { id: 'doubao-seed-2-1-lite-260915' }, { id: 'doubao-seed-2-0-pro-260515' },
      ] });
    }
    const model = JSON.parse(init.body).model;
    triedArkOnly.push(model);
    return reply(500, { error: { message: 'ark down' } });
  };
  const gotArkOnly = await call({
    fetchImpl: fetchArkOnly, env: {},
    readSettings: async () => ({ keys: { 'doubao-ark': 'ark-k' }, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.notEqual(gotArkOnly.status, 200);
  assert.ok(triedArkOnly.includes('doubao-1.5-vision-pro-250328'), `doubao-1.5-vision 应入选 Ark 候选：${triedArkOnly}`);
  assert.ok(!triedArkOnly.some((m) => /seedream|seedance|tts/i.test(m)), '非对话视觉模型不进入 Ark chat 请求');
});

test('P2-1 反推只收 media:image：media=video 明确回 400 unsupported-media 且不发起任何网络/模型请求', async () => {
  const root = pngFile();
  let netCalls = 0;
  const fetchImpl = async () => { netCalls += 1; throw new Error('no net'); };
  const got = await call({
    fetchImpl, env: {}, readSettings: async () => ({ keys: { 'doubao-ark': 'k' }, off: [] }),
    project: async () => ({ path: root }),
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], media: 'video', projectId: 'p1' });
  assert.equal(got.status, 400);
  assert.equal(got.error?.extra?.code, 'unsupported-media');
  assert.equal(netCalls, 0);
});

test('P2-2 客户端断连（res close 且未写完）立即中止本地优化 signal，返回 cancelled 而不是 provider-failed', async () => {
  const res = Object.assign(new EventEmitter(), { status: 0, body: '', writableEnded: false, writeHead(s) { this.status = s; }, end(b) { this.body = b; this.writableEnded = true; } });
  let seenSignal = null;
  let resolveEntered;
  const entered = new Promise((r) => { resolveEntered = r; });
  const localChat = (messages, opts) => {
    seenSignal = opts?.signal;
    resolveEntered();
    return new Promise((resolve) => {
      opts?.signal?.addEventListener('abort', () => resolve({ ok: false, text: '', reason: 'cancelled' }), { once: true });
    });
  };
  const req = Readable.from([Buffer.from(JSON.stringify({ text: '雨夜街角', media: 'image' }))]);
  req.method = 'POST';
  const pending = promptRoute(/** @type {any} */ (req), /** @type {any} */ res, ['prompt', 'optimize'], { prefs: prefsOf(), localChat, skills: () => [] });
  await entered;
  res.writableEnded = false;
  res.emit('close');
  await assert.rejects(pending, (e) => e?.extra?.code === 'cancelled');
  assert.equal(seenSignal?.aborted, true, '路由把断连信号传进了本机模型调用');
  assert.equal(res.body, '', '已取消的请求不再往断开的响应里写 JSON');
});

test('P2-2 反推中途断连：中止当前视觉请求 signal，不再继续降级打后面的候选模型', async () => {
  const root = pngFile();
  const res = Object.assign(new EventEmitter(), { status: 0, body: '', writableEnded: false, writeHead(s) { this.status = s; }, end(b) { this.body = b; this.writableEnded = true; } });
  const chatUrls = [];
  let chatStarted;
  const started = new Promise((r) => { chatStarted = r; });
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (url.endsWith('/models')) return reply(200, { data: [{ id: 'qwen2.5vl:7b' }, { id: 'llava:13b' }] });
    chatUrls.push(url);
    if (chatUrls.length === 1) {
      chatStarted();
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    }
    return reply(200, { choices: [{ message: { content: 'should never be reached' } }] });
  };
  const req = Readable.from([Buffer.from(JSON.stringify({ refs: ['pic.png'], projectId: 'p1' }))]);
  req.method = 'POST';
  const pending = promptRoute(/** @type {any} */ (req), /** @type {any} */ res, ['prompt', 'reverse'], {
    fetchImpl, env: {}, readSettings: async () => ({ keys: {}, off: [] }), project: async () => ({ path: root }),
  });
  await started;
  res.emit('close');
  await assert.rejects(pending, (e) => e?.extra?.code === 'cancelled');
  assert.equal(chatUrls.length, 1, '取消后绝不触发第二个候选模型请求');
});

test('P2-2 降级候选数量有上限：即使云端列出很多模型，最多尝试 4 个候选后如实报错', async () => {
  const root = pngFile();
  const models = Array.from({ length: 10 }, (_, i) => ({ id: `doubao-seed-2-1-lite-${260900 + i}` }));
  let chatCalls = 0;
  const fetchImpl = async (/** @type {string} */ url) => {
    if (url.startsWith('http://127.0.0.1:')) throw new Error('local down');
    if (url.endsWith('/models')) return reply(200, { data: models });
    chatCalls += 1;
    return reply(500, { error: { message: 'boom' } });
  };
  const got = await call({ fetchImpl, env: {}, readSettings: async () => ({ keys: { 'doubao-ark': 'k', openai: 'ok' }, off: [] }), project: async () => ({ path: root }) }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.notEqual(got.status, 200);
  assert.equal(chatCalls, 4, `最多尝试 4 个候选，实际 ${chatCalls}`);
});

test('P2-3 模型列表有 TTL 缓存与并发单飞：并发两次反推只拉一次 /models，TTL 内第二次复用缓存', async () => {
  const root = pngFile();
  let modelFetches = 0;
  let chatCalls = 0;
  const fetchImpl = async (/** @type {string} */ url) => {
    if (url.includes('11434') && url.endsWith('/models')) {
      modelFetches += 1;
      await new Promise((r) => setTimeout(r, 20));
      return reply(200, { data: [{ id: 'qwen2.5vl:7b' }] });
    }
    if (url.endsWith('/chat/completions')) { chatCalls += 1; return reply(200, { choices: [{ message: { content: 'ok' } }] }); }
    throw new Error('unexpected ' + url);
  };
  const deps = { fetchImpl, env: {}, readSettings: async () => ({ keys: {}, off: [] }), project: async () => ({ path: root }) };
  const [a, b] = await Promise.all([
    call(deps, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' }),
    call(deps, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(modelFetches, 1, '并发两个请求单飞共享同一次 /models 探测');
  assert.equal(chatCalls, 2);

  const c = await call(deps, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.equal(c.status, 200);
  assert.equal(modelFetches, 1, '45s TTL 内不重复探测 /models');
});

test('P2-3 真实 ffmpeg 大图压缩：2400x1200 PNG 等比压成 ≤1568 宽的 JPEG 再发给视觉模型（不放大、不变形）', async (t) => {
  const root = pngFile();
  const bigPng = join(root, 'big.png');
  try {
    execFileSync(ffmpegPrograms().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=orange:s=2400x1200', '-frames:v', '1', '-y', bigPng]);
  } catch {
    t.skip('本机无可用 ffmpeg，跳过真实压缩集成测试（fallback 逻辑由另一用例覆盖）');
    return;
  }
  let sentUrl = '';
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (url.endsWith('/models')) return reply(200, { data: [{ id: 'qwen2.5vl:7b' }] });
    sentUrl = JSON.parse(init.body).messages[0].content[1].image_url.url;
    return reply(200, { choices: [{ message: { content: 'desc' } }] });
  };
  const got = await call({ fetchImpl, env: {}, readSettings: async () => ({ keys: {}, off: [] }), project: async () => ({ path: root }) }, 'POST', 'prompt/reverse', { refs: ['big.png'], projectId: 'p1' });
  assert.equal(got.status, 200);
  assert.match(sentUrl, /^data:image\/jpeg;base64,/);
  const jpeg = Buffer.from(sentUrl.split(',')[1], 'base64');
  const dims = execFileSync(ffmpegPrograms().ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', 'pipe:0'], { input: jpeg }).toString().trim();
  assert.equal(dims, '1568,784', `期望 1568x784（等比缩小一半比例），实际 ${dims}`);
});

test('P2-3 压缩不可用时回退原图字节：compressImage 注入抛错或返回 null 都不影响正常反推', async () => {
  const root = pngFile();
  let sentUrl = '';
  const fetchImpl = async (/** @type {string} */ url, /** @type {any} */ init) => {
    if (url.endsWith('/models')) return reply(200, { data: [{ id: 'qwen2.5vl:7b' }] });
    sentUrl = JSON.parse(init.body).messages[0].content[1].image_url.url;
    return reply(200, { choices: [{ message: { content: 'ok' } }] });
  };
  const got = await call({
    fetchImpl, env: {}, readSettings: async () => ({ keys: {}, off: [] }), project: async () => ({ path: root }),
    compressImage: async () => { throw new Error('ffmpeg missing'); },
  }, 'POST', 'prompt/reverse', { refs: ['pic.png'], projectId: 'p1' });
  assert.equal(got.status, 200);
  assert.match(sentUrl, /^data:image\/png;base64,/);
});

test('P2-4 项目级技能真实从 <project>/skills/<name>/SKILL.md 生效：显式 projectId 与 currentProject 兜底都生效', async () => {
  const projDir = mkdtempSync(join(tmpdir(), 'proj-skills-p24-'));
  const otherDir = mkdtempSync(join(tmpdir(), 'proj-skills-other-'));
  const marker = 'PROJECT_SKILL_UNIQUE_RULE_XYZ_42';
  try {
    mkdirSync(join(projDir, 'skills', 'proj-style'), { recursive: true });
    writeFileSync(join(projDir, 'skills', 'proj-style', 'SKILL.md'), `---\nname: proj-style\ndescription: image prompt project rule\n---\n\n${marker}\n`);
    const { listSkills } = await import('../../../src/skills.mjs');
    const found = listSkills({ project: projDir }).find((s) => s.name === 'proj-style');
    assert.ok(found, '夹具项目技能应能被真实 listSkills 找到');
    const prefs = prefsOf({ optimizeSkill: { image: found.uid } });

    /* 显式 projectId：通过 deps.project 解析到项目目录 */
    const spyA = localSpy();
    const gotA = await call({ prefs, localChat: spyA.localChat, project: async (id) => (id === 'projA' ? { path: projDir } : null) }, 'POST', 'prompt/optimize', { text: '一只猫', media: 'image', projectId: 'projA' });
    assert.equal(gotA.status, 200);
    assert.ok(String(spyA.calls[0][0].content).includes(marker), '项目目录里的技能规则必须进入系统提示词');

    /* 未传 projectId：用 currentProject 兜底（真实路由 index.mjs 注入最近打开项目） */
    const spyB = localSpy();
    const gotB = await call({ prefs, localChat: spyB.localChat, project: async () => null, currentProject: async () => ({ path: projDir }) }, 'POST', 'prompt/optimize', { text: '一只猫', media: 'image' });
    assert.equal(gotB.status, 200);
    assert.ok(String(spyB.calls[0][0].content).includes(marker), '未传 projectId 时 currentProject 兜底生效');

    /* 项目目录解析不到该项目（错误项目）：不能读到别的项目的私有技能 */
    const spyC = localSpy();
    const gotC = await call({ prefs, localChat: spyC.localChat, project: async () => ({ path: otherDir }), currentProject: async () => ({ path: otherDir }) }, 'POST', 'prompt/optimize', { text: '一只猫', media: 'image', projectId: 'projMissing' });
    assert.equal(gotC.status, 200);
    assert.ok(!String(spyC.calls[0][0].content).includes(marker), '别的项目目录不能串入该项目技能');
  } finally {
    rmSync(projDir, { recursive: true, force: true });
    rmSync(otherDir, { recursive: true, force: true });
  }
});

test('P2-5 文本优化统一使用带示例与长度约束的 systemPromptFor；text 超过 2000 字回 400 text-too-long 不调模型', async () => {
  const { calls, localChat } = localSpy();
  const deps = { prefs: prefsOf(), localChat, skills: () => [] };
  const ok = await call(deps, 'POST', 'prompt/optimize', { text: '猫'.repeat(OPTIMIZE_TEXT_MAX), media: 'image' });
  assert.equal(ok.status, 200);
  const sys = String(calls[0][0].content);
  assert.ok(sys.includes('示例：'), '系统提示词带 few-shot 示例');
  assert.ok(sys.includes('40–120'), '系统提示词带 40-120 字长度约束');

  const tooLong = await call(deps, 'POST', 'prompt/optimize', { text: '猫'.repeat(OPTIMIZE_TEXT_MAX + 1), media: 'image' });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.error?.extra?.code, 'text-too-long');
  assert.equal(calls.length, 1, '超长文本不进入模型');
});
