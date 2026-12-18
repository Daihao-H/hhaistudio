// @ts-check
/**
 * 视频 → 同步音效这一条路由的守卫（studio/server/sfx-video.mjs）：没有密钥不渲染不调用、区间不对当场拒绝、
 * 成功时落盘的样子、以及临时视频用完就没了。
 *
 * V3.7 加上的：同一个请求号只有一个请求能往下走（不会两次计费）、复用只认请求号而且要先看产物还在不在、
 * 每一次请求的记录落在工程里（重启后还查得到）、取消分「提交前」和「提交后」两种。
 *
 * 这里没有网络：渲染器、方舟的 provider 和工程都是假的，云端一次也没被叫到。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { sfxVideoRoute } from './sfx-video.mjs';

/** 一个工程文件夹（里面的 assets/ 是音效落下的地方）。 */
const makeProject = () => {
  const root = mkdtempSync(join(tmpdir(), 'sfx-video-project-'));
  mkdirSync(join(root, 'assets', 'audio'), { recursive: true });
  return root;
};

/** 一段请求：只有 Studio 的 readJson 用得到的那点东西。 */
const ask = (/** @type {Record<string, unknown>} */ body, method = 'POST') => ({
  method,
  headers: {},
  async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); },
});

/** 一个回答：Studio 的 json() 写什么，这里就收到什么。 */
const reply = () => {
  /** @type {{ status: number, body: any }} */
  const res = { status: 0, body: null };
  res.writeHead = (/** @type {number} */ status) => { res.status = status; };
  res.end = (/** @type {string} */ text) => { res.body = JSON.parse(text); };
  return res;
};

/** 几秒的 wav：真的能算出时长的那种。 */
const wavBytes = (/** @type {number} */ sec = 7, rate = 24000) => {
  const pcm = Buffer.alloc(sec * rate * 2);
  const b = Buffer.alloc(44 + pcm.length);
  b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(pcm.length, 40);
  pcm.copy(b, 44);
  return b;
};

/** 假的渲染器：把「画出来的那一段」记下来，写一个假 mp4 到它要的地方。 */
const fakeRender = (/** @type {any[]} */ calls) => async (/** @type {any} */ args, /** @type {any} */ opts) => {
  calls.push({ args, opts });
  writeFileSync(opts.out, 'fake-mp4');
  return { out: opts.out, encoder: 'fake', lines: [] };
};

/**
 * 假的方舟：它被叫到时记下参数，给回一段 7 秒的 wav。
 * delayMs：它在云端那边磨蹭多久（把并发的窗口打开）；before：进云端之前先做的事（比如把连接掐了）。
 */
const fakeProvider = (/** @type {any[]} */ calls, fail = null, delayMs = 0, before = null) => ({
  id: 'doubao-ark', name: 'Doubao Ark', env: 'ARK_API_KEY', keysUrl: '', billingUrl: '',
  verbs: /** @type {any} */ (['seed-audio']),
  run: async (/** @type {string} */ verb, /** @type {any} */ args, /** @type {any} */ ctx) => {
    calls.push({ verb, args, ctx });
    if (before) await before(ctx);
    if (delayMs) await new Promise((done) => setTimeout(done, delayMs));
    if (fail) throw fail;
    const path = 'assets/audio/seed-audio/sfx.wav';
    return {
      files: [{ path, bytes: new Uint8Array(wavBytes(7)) }],
      index: [{ src: path, kind: 'sound', dur: 7, mode: 'video-sfx' }],
      receipt: { provider: 'doubao-ark', model: 'doubao-seed-audio-1-5-261128', mode: 'video-sfx', audios: [{ src: path, dur: 7 }] },
      cost: { note: 'billed by Doubao Ark to your key' },
    };
  },
});

/** 一次请求的回答（POST）。 */
const make = (/** @type {any} */ deps, body) => {
  const res = reply();
  return sfxVideoRoute(ask(body), res, [], deps).then(() => res);
};

/** 一次查询的回答（GET /api/sfx-video/<requestId>）。 */
const askStatus = (/** @type {any} */ deps, /** @type {string} */ requestId) => {
  const res = reply();
  return sfxVideoRoute(ask({}, 'GET'), res, [requestId], deps).then(() => res);
};

test('没有密钥：当场拒绝，不渲染、不调用云端，也不落任何东西', async () => {
  const root = makeProject();
  const renders = [];
  const calls = [];
  try {
    const res = reply();
    await sfxVideoRoute(ask({ projectId: 'p1', from: 0, to: 10, requestId: 'no-key-1' }), res, [], {
      provider: fakeProvider(calls), project: async () => ({ id: 'p1', path: root }), key: '', render: fakeRender(renders),
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'no-key');
    assert.match(res.body.error, /方舟/);
    assert.equal(renders.length, 0, '没有密钥就不渲染');
    assert.equal(calls.length, 0, '没有密钥就不调用云端');
    assert.equal(existsSync(join(root, 'assets', 'audio', 'sfx')), false, '没有落盘');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('没有请求号：400 no-request-id，什么也不做', async () => {
  const root = makeProject();
  const renders = [];
  const calls = [];
  try {
    const res = reply();
    await sfxVideoRoute(ask({ projectId: 'p1', from: 0, to: 10 }), res, [], {
      provider: fakeProvider(calls), project: async () => ({ id: 'p1', path: root }), key: 'ark-test-key', render: fakeRender(renders),
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'no-request-id');
    assert.equal(renders.length, 0);
    assert.equal(calls.length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a stale editor revision cannot start rendering or upload', async () => {
  const root = makeProject();
  const calls = [];
  try {
    writeFileSync(join(root, 'film.html'), 'another version');
    const response = await make({
      provider: fakeProvider(calls), project: async () => ({ id: 'p1', path: root }), key: 'ark-test-key',
      render: fakeRender(calls),
    }, { projectId: 'p1', requestId: 'old-editor-before-render', from: 1, to: 8, revision: '0000000000000000' });
    assert.equal(response.status, 409);
    assert.equal(response.body.code, 'picture-changed');
    assert.equal(calls.length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('区间不对：太短、太长、to 在 from 之前，都不渲染也不调用云端', async () => {
  const root = makeProject();
  const renders = [];
  const calls = [];
  try {
    let n = 0;
    for (const [body, status, code] of [
      [{ projectId: 'p1', from: 0, to: 3 }, 400, 'too-short'],
      [{ projectId: 'p1', from: 0, to: 400 }, 400, 'too-long'],
      [{ projectId: 'p1', from: 10, to: 10 }, 400, 'bad-request'],
      [{ projectId: 'p1', from: 10, to: 5 }, 400, 'bad-request'],
      [{ projectId: 'p1', from: 'x', to: 10 }, 400, 'bad-request'],
    ]) {
      n += 1;
      const res = reply();
      await sfxVideoRoute(ask({ ...body, requestId: `bad-range-${n}` }), res, [], {
        provider: fakeProvider(calls), project: async () => ({ id: 'p1', path: root }), key: 'ark-test-key', render: fakeRender(renders),
      });
      assert.equal(res.status, status, JSON.stringify(body));
      assert.equal(res.body.code, code, JSON.stringify(body));
    }
    assert.equal(renders.length, 0, '没有渲染');
    assert.equal(calls.length, 0, '没有调用云端');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('没有这个工程：404，什么也不做', async () => {
  const renders = [];
  const calls = [];
  const res = reply();
  await sfxVideoRoute(ask({ projectId: 'nope', from: 0, to: 10, requestId: 'no-project-1' }), res, [], {
    provider: fakeProvider(calls), project: async () => { throw new Error('no such project'); }, key: 'ark-test-key', render: fakeRender(renders),
  });
  assert.equal(res.status, 404, JSON.stringify(res.body));
  assert.equal(res.body.code, 'no-project');
  assert.equal(renders.length, 0);
  assert.equal(calls.length, 0);
});

test('成功：无声的一段被送去云端，音效落在工程的 assets/audio/sfx/ 里，临时视频用完就没了', async () => {
  const root = makeProject();
  const renders = [];
  const calls = [];
  try {
    const res = reply();
    await sfxVideoRoute(ask({ projectId: 'p3', from: 0, to: 10, text: '只出脚步声', requestId: 'ok-1' }), res, [], {
      provider: fakeProvider(calls), project: async () => ({ id: 'p1', path: root }), key: 'ark-test-key', render: fakeRender(renders),
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ok, true);
    assert.equal(res.body.requestId, 'ok-1');
    assert.equal(res.body.reused, false);
    assert.equal(res.body.path, 'assets/audio/sfx/sfx-0-10.wav');
    assert.equal(res.body.dur, 7);
    assert.equal(res.body.seconds, 7);
    assert.equal(res.body.model, 'doubao-seed-audio-1-5-261128');
    assert.ok(existsSync(join(root, 'assets', 'audio', 'sfx', 'sfx-0-10.wav')), '音效在工程里');
    assert.equal(readFileSync(join(root, 'assets', 'audio', 'sfx', 'sfx-0-10.wav')).length, wavBytes(7).length);

    /* 画的是时间轴上看得见的这一段，而且不带声音 */
    assert.equal(renders.length, 1);
    assert.deepEqual(renders[0].args, [root, '0-10']);
    assert.equal(renders[0].opts.silent, true);
    assert.equal(renders[0].opts.out.endsWith('clip.mp4'), true);

    /* 云端拿到的是这一段无声视频和一句话 */
    assert.equal(calls.length, 1);
    assert.equal(calls[0].verb, 'seed-audio');
    assert.equal(calls[0].args.mode, 'video-sfx');
    assert.match(calls[0].args.text, /拟音/);
    assert.match(calls[0].args.text, /只出脚步声/);
    assert.equal(calls[0].args['video-seconds'], 10);
    assert.equal(existsSync(calls[0].args.video), false, '临时视频已经删了');

    /* 临时文件夹也不在了 */
    assert.equal(existsSync(dirname(renders[0].opts.out)), false, '临时视频不留着');

    /* 这一次的记录在工程里：服务重启后靠它回答「上一次做成了什么」 */
    const record = JSON.parse(readFileSync(join(root, '.film', 'sfx-video', 'ok-1.json'), 'utf8'));
    assert.equal(record.status, 'done');
    assert.equal(record.path, 'assets/audio/sfx/sfx-0-10.wav');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('同一个请求号再来一次：给上一次的结果，不再上一次云（不两次计费）', async () => {
  const root = makeProject();
  const renders = [];
  const calls = [];
  try {
    const body = { projectId: 'p4', from: 0, to: 10, requestId: 'again-1' };
    const first = reply();
    await sfxVideoRoute(ask(body), first, [], {
      provider: fakeProvider(calls), project: async () => ({ id: 'p1', path: root }), key: 'ark-test-key', render: fakeRender(renders),
    });
    const again = reply();
    await sfxVideoRoute(ask(body), again, [], {
      provider: fakeProvider(calls), project: async () => ({ id: 'p1', path: root }), key: 'ark-test-key', render: fakeRender(renders),
    });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.reused, true, '这是同一次请求的重放');
    assert.equal(again.body.path, first.body.path);
    assert.equal(again.body.dur, first.body.dur);
    assert.equal(calls.length, 1, '只上一次云');
    assert.equal(renders.length, 1, '只渲染一次');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('云端状态不明：说清楚可能已经在云端跑过，别自动重发；临时视频照样删掉', async () => {
  const root = makeProject();
  const renders = [];
  const calls = [];
  try {
    const res = reply();
    await sfxVideoRoute(ask({ projectId: 'p5', from: 0, to: 10, requestId: 'cloud-1' }), res, [], {
      provider: fakeProvider(calls, new Error('the request was aborted after it was sent')),
      project: async () => ({ id: 'p1', path: root }), key: 'ark-test-key', render: fakeRender(renders),
    });
    assert.equal(res.status, 502, JSON.stringify(res.body));
    assert.equal(res.body.ok, false);
    assert.equal(res.body.code, 'state-unknown');
    assert.match(res.body.error, /控制台/);
    assert.equal(calls.length, 1, '不自动重发');
    assert.equal(existsSync(dirname(renders[0].opts.out)), false, '临时视频不留着');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('这一段没有画面：400，临时视频照样删掉', async () => {
  const root = makeProject();
  const calls = [];
  try {
    const res = reply();
    await sfxVideoRoute(ask({ projectId: 'p6', from: 0, to: 10, requestId: 'no-picture-1' }), res, [], {
      provider: fakeProvider(calls),
      project: async () => ({ id: 'p6', path: root }),
      key: 'ark-test-key',
      render: async () => { throw new Error('nothing to render between 0:00 and 0:10'); },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'no-picture');
    assert.equal(calls.length, 0, '没有画面就不去云端');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('20 个同样的请求号一起来：云端只被叫了一次，工程里只留下一个产物', async () => {
  const root = makeProject();
  const renders = [];
  const calls = [];
  try {
    const body = { projectId: 'p20', from: 0, to: 10, requestId: 'twenty-1' };
    const deps = {
      provider: fakeProvider(calls, null, 80),
      project: async () => ({ id: 'p20', path: root }),
      key: 'ark-test-key',
      render: fakeRender(renders),
    };
    const answers = await Promise.all(Array.from({ length: 20 }, () => make(deps, body)));
    /* 证据一：云端只被叫了一次（不会重复计费） */
    assert.equal(calls.length, 1, '云端只被叫了一次');
    /* 证据二：工程里只有一个产物 */
    const files = readdirSync(join(root, 'assets', 'audio', 'sfx'));
    assert.equal(files.length, 1, '只留下一个产物');
    assert.equal(files[0], 'sfx-0-10.wav');
    /* 其余的要么拿到同一个结果，要么被说「在跑」 */
    for (const res of answers) {
      assert.ok(res.status === 200 || (res.status === 409 && res.body.code === 'busy'), JSON.stringify(res.body));
      if (res.status === 200) assert.equal(res.body.path, 'assets/audio/sfx/sfx-0-10.wav');
    }
    console.log(`[证据] 20 个同样的请求号：云端被叫 ${calls.length} 次，工程里的产物 ${files.length} 个，回答 ${answers.filter((r) => r.status === 200).length} 个 200、${answers.filter((r) => r.body?.code === 'busy').length} 个 busy`);
    /* 客户端拿同一个请求号再来一次：拿到结果，不再上一次云 */
    const again = await make(deps, body);
    assert.equal(again.status, 200);
    assert.equal(again.body.reused, true);
    assert.equal(calls.length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('两个不同的工程（不同的请求号）互不阻塞：两个都真的跑起来了', async () => {
  const one = makeProject();
  const two = makeProject();
  const renders = [];
  const calls = [];
  try {
    const deps = {
      provider: fakeProvider(calls, null, 40),
      key: 'ark-test-key',
      render: fakeRender(renders),
    };
    const [a, b] = await Promise.all([
      make({ ...deps, project: async () => ({ id: 'a', path: one }) }, { projectId: 'a', from: 0, to: 10, requestId: 'other-a' }),
      make({ ...deps, project: async () => ({ id: 'b', path: two }) }, { projectId: 'b', from: 0, to: 10, requestId: 'other-b' }),
    ]);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(b.status, 200, JSON.stringify(b.body));
    assert.equal(calls.length, 2, '两个都去了云端');
    assert.ok(existsSync(join(one, 'assets', 'audio', 'sfx', 'sfx-0-10.wav')));
    assert.ok(existsSync(join(two, 'assets', 'audio', 'sfx', 'sfx-0-10.wav')));
  } finally {
    rmSync(one, { recursive: true, force: true });
    rmSync(two, { recursive: true, force: true });
  }
});

test('同一个工程里两个不同的请求号（用户主动「重新生成」）：各做各的，各留各的文件', async () => {
  const root = makeProject();
  const calls = [];
  try {
    const deps = {
      provider: fakeProvider(calls),
      project: async () => ({ id: 'p', path: root }),
      key: 'ark-test-key',
      render: fakeRender([]),
    };
    const first = await make(deps, { projectId: 'p', from: 0, to: 10, requestId: 'regen-a' });
    const second = await make(deps, { projectId: 'p', from: 0, to: 10, requestId: 'regen-b' });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(calls.length, 2, '「重新生成」是新的一次生成（会再计费一次，这是用户自己要的）');
    assert.notEqual(first.body.path, second.body.path, '两次各留各的文件');
    const files = readdirSync(join(root, 'assets', 'audio', 'sfx')).sort();
    assert.equal(files.length, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('复用之前要看产物还在不在：没了或坏了就让人重新生成，云端不再被叫', async () => {
  const root = makeProject();
  const calls = [];
  try {
    const deps = {
      provider: fakeProvider(calls),
      project: async () => ({ id: 'p', path: root }),
      key: 'ark-test-key',
      render: fakeRender([]),
    };
    const body = { projectId: 'p', from: 0, to: 10, requestId: 'artifact-1' };
    const first = await make(deps, body);
    assert.equal(first.status, 200);

    /* 产物没了：409 artifact-missing，云端不再被叫 */
    const file = join(root, 'assets', 'audio', 'sfx', 'sfx-0-10.wav');
    rmSync(file);
    const gone = await make(deps, body);
    assert.equal(gone.status, 409, JSON.stringify(gone.body));
    assert.equal(gone.body.code, 'artifact-missing');
    assert.match(gone.body.error, /重新生成/);
    assert.equal(calls.length, 1, '不偷偷再上一次云');

    /* 产物坏了（不是 wav）：一样 409 */
    writeFileSync(file, 'this is not a wav');
    const broken = await make(deps, body);
    assert.equal(broken.status, 409, JSON.stringify(broken.body));
    assert.equal(broken.body.code, 'artifact-missing');
    assert.equal(calls.length, 1, '不偷偷再上一次云');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('同一个请求号带来另一段内容：409 request-mismatch（每一次「重新生成」都要新的请求号）', async () => {
  const root = makeProject();
  const calls = [];
  try {
    const deps = {
      provider: fakeProvider(calls),
      project: async () => ({ id: 'p', path: root }),
      key: 'ark-test-key',
      render: fakeRender([]),
    };
    const first = await make(deps, { projectId: 'p', from: 0, to: 10, text: '脚步声', requestId: 'mismatch-1' });
    assert.equal(first.status, 200);
    const other = await make(deps, { projectId: 'p', from: 0, to: 12, text: '脚步声', requestId: 'mismatch-1' });
    assert.equal(other.status, 409, JSON.stringify(other.body));
    assert.equal(other.body.code, 'request-mismatch');
    const otherText = await make(deps, { projectId: 'p', from: 0, to: 10, text: '雨声', requestId: 'mismatch-1' });
    assert.equal(otherText.status, 409);
    assert.equal(otherText.body.code, 'request-mismatch');
    const otherProject = await make(deps, { projectId: 'other', from: 0, to: 10, text: '脚步声', requestId: 'mismatch-1' });
    assert.equal(otherProject.status, 409);
    assert.equal(otherProject.body.code, 'request-mismatch');
    assert.equal(calls.length, 1, '不重复计费');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('提交前取消：云端没被叫，状态是 cancelled，临时视频删了', async () => {
  const root = makeProject();
  const renders = [];
  const calls = [];
  const control = new AbortController();
  try {
    const deps = {
      provider: fakeProvider(calls),
      project: async () => ({ id: 'p', path: root }),
      key: 'ark-test-key',
      /* 画到一半客户端就走了 */
      render: async (/** @type {any} */ args, /** @type {any} */ opts) => {
        renders.push({ args, opts });
        writeFileSync(opts.out, 'fake-mp4');
        control.abort();
        return { out: opts.out, encoder: 'fake', lines: [] };
      },
      signal: control.signal,
    };
    const res = await make(deps, { projectId: 'p', from: 0, to: 10, requestId: 'cancel-1' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'cancelled');
    assert.equal(calls.length, 0, '没提交给云端：没有上传，没有计费');
    assert.equal(existsSync(dirname(renders[0].opts.out)), false, '临时视频删了');
    const status = await askStatus({ ...deps, projects: async () => [{ path: root }] }, 'cancel-1');
    assert.equal(status.status, 200);
    assert.equal(status.body.status, 'cancelled');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('提交后中断：状态是 unknown，文案写着可能继续计费，绝不自动重发', async () => {
  const root = makeProject();
  const calls = [];
  const control = new AbortController();
  try {
    const deps = {
      provider: fakeProvider(calls, new Error('the request was aborted after it was sent'), 0, async () => { control.abort(); }),
      project: async () => ({ id: 'p', path: root }),
      key: 'ark-test-key',
      render: fakeRender([]),
      signal: control.signal,
    };
    const res = await make(deps, { projectId: 'p', from: 0, to: 10, requestId: 'unknown-1' });
    assert.equal(res.status, 502, JSON.stringify(res.body));
    assert.equal(res.body.code, 'state-unknown');
    assert.match(res.body.error, /可能继续计费/);
    assert.equal(calls.length, 1, '不自动重发');
    const status = await askStatus({ ...deps, projects: async () => [{ path: root }] }, 'unknown-1');
    assert.equal(status.body.status, 'unknown');
    /* 同一个请求号再来：不重发，还是说状态不明 */
    const again = await make(deps, { projectId: 'p', from: 0, to: 10, requestId: 'unknown-1' });
    assert.equal(again.status, 502);
    assert.equal(again.body.code, 'state-unknown');
    assert.equal(calls.length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('测试缝：OPENFILM_SFX_PROVIDER_ID 只在环境变量里生效；没有它时还是火山方舟', async () => {
  const root = makeProject();
  const renders = [];
  try {
    /* 环境变量指着一个没有的服务商：就没有服务商（不联网） */
    process.env.OPENFILM_SFX_PROVIDER_ID = 'not-a-service';
    const res = await make({ project: async () => ({ id: 'p', path: root }), key: 'k', render: fakeRender(renders) }, { projectId: 'p', from: 0, to: 10, requestId: 'seam-1' });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, 'no-provider');
    assert.equal(renders.length, 0);

    /* 没有这个环境变量：还是火山方舟（缺密钥，当场拒绝） */
    delete process.env.OPENFILM_SFX_PROVIDER_ID;
    const plain = await make({ project: async () => ({ id: 'p', path: root }), key: '', render: fakeRender(renders) }, { projectId: 'p', from: 0, to: 10, requestId: 'seam-2' });
    assert.equal(plain.status, 400, JSON.stringify(plain.body));
    assert.equal(plain.body.code, 'no-key');
    assert.match(plain.body.error, /方舟/);
  } finally {
    delete process.env.OPENFILM_SFX_PROVIDER_ID;
    rmSync(root, { recursive: true, force: true });
  }
});

test('服务重启之后：同一个请求号还查得到做成了什么，而且不调用云端', async () => {
  const root = makeProject();
  const calls = [];
  try {
    const deps = {
      provider: fakeProvider(calls),
      project: async () => ({ id: 'p', path: root }),
      key: 'ark-test-key',
      render: fakeRender([]),
    };
    const first = await make(deps, { projectId: 'p', from: 0, to: 10, requestId: 'restart-1' });
    assert.equal(first.status, 200);

    /* 重启：换一份模块（内存里的记录没了，工程里的还在） */
    const fresh = await import('./sfx-video.mjs?restart=1');
    const res = reply();
    await fresh.sfxVideoRoute(ask({}, 'GET'), res, ['restart-1'], { projects: async () => [{ path: root }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ok, true);
    assert.equal(res.body.requestId, 'restart-1');
    assert.equal(res.body.status, 'done');
    assert.equal(res.body.answer.path, first.body.path);
    assert.equal(res.body.answer.dur, first.body.dur);
    assert.equal(calls.length, 1, '查询不调用云端');

    /* 从没见过的请求号：404 */
    const none = reply();
    await fresh.sfxVideoRoute(ask({}, 'GET'), none, ['never-seen'], { projects: async () => [{ path: root }] });
    assert.equal(none.status, 404);
    assert.equal(none.body.code, 'unknown-request');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('rendering a changed timeline never submits a stale clip', async () => {
  const root = makeProject();
  const calls = [];
  try {
    writeFileSync(join(root, 'film.html'), 'first cut');
    const response = await make({
      provider: fakeProvider(calls), project: async () => ({ id: 'p1', path: root }), key: 'ark-test-key',
      render: async (args, opts) => {
        writeFileSync(join(root, 'film.html'), 'changed cut');
        return fakeRender([])(args, opts);
      },
    }, { projectId: 'p1', requestId: 'changed-cut-before-upload', from: 1, to: 8 });
    assert.equal(response.status, 409);
    assert.equal(response.body.code, 'picture-changed');
    assert.equal(calls.length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
