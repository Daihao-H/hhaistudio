// @ts-check
/**
 * ACE Music V1 Flash 的侧车契约（studio/server/ace-music.mjs）：面板请求 → `POST /api/sessions` 的字段、事件里的
 * `audio.end` → 时长、`readiness != ready` 的 503 是「还没就绪」而不是「参数错」、`service.json` 的端口与 23784
 * 回退、以及两条兜底命令的拼装。
 *
 * 全部是纯函数或对着假服务替身：不真起服务、不联网、不跑生成（本机首启要联网自举约 2.2 GB，测试里不做）。
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ACE_MUSIC_ID, ACE_LOW_VRAM_MAX_GB, DEFAULT_PORT, FALLBACK_PORT, SERVICE_BACKEND_ARGS, SERVICE_ENV, aceServiceEnv, buildSessionBody, durationFromEvents,
  portOfServiceJson, portsToTry, sessionBudgetMs, readinessError, runArgs, serviceStartArgs, songRecordPath, aceModelsFolder,
  aceRuntimeReady, portableAceRuntime, prepareAceRuntime, aceDeviceDecision, aceTorchPool, acePythonBase, DEVICE_PROBE,
  serviceBackendArgs, aceLmDecision, TRITON_SMOKE, aceAheadDecision, AHEAD_GAP_MS,
} from './ace-music.mjs';
import { LocalError } from '../../src/local-errors.mjs';

test('the model id and the service’s two ports are the ones the provider and the docs use', () => {
  assert.equal(ACE_MUSIC_ID, 'ace-music-v1-flash');
  assert.equal(DEFAULT_PORT, 23765);
  assert.equal(FALLBACK_PORT, 23784);
});

test('the session body carries the caption and only the options the first version uses', () => {
  /* abc is always said, false unless asked for: the service's default costs about a minute a song */
  assert.deepEqual(buildSessionBody('calm solo piano', {}), { caption: 'calm solo piano', abc: false });
  assert.deepEqual(buildSessionBody('  jazz duet  ', { lyrics: '[Verse]\nhello', duration: 30, seed: 7 }),
    { caption: 'jazz duet', lyrics: '[Verse]\nhello', duration: 30, seed: 7, abc: false });
  /* an empty lyrics box is pure music: the field is left out, not sent as "" */
  assert.deepEqual(buildSessionBody('lofi', { lyrics: '   ' }), { caption: 'lofi', abc: false });
  /* duration is clamped to the service’s own 0.08–600 s */
  assert.equal(buildSessionBody('x', { duration: 1000 }).duration, 600);
  assert.equal(buildSessionBody('x', { duration: 0.01 }).duration, 0.08);
  assert.equal(buildSessionBody('x', { duration: 0 }).duration, undefined);
  assert.equal(buildSessionBody('x', { duration: 'nope' }).duration, undefined);
  /* a seed must be an integer; -1 lets the service draw one */
  assert.equal(buildSessionBody('x', { seed: 1.5 }).seed, undefined);
  assert.equal(buildSessionBody('x', { seed: -1 }).seed, -1);
  assert.equal(buildSessionBody('x', { abc: true, music: false }).abc, true);
  assert.equal(buildSessionBody('x', { abc: true, music: false }).music, false);
  /* anything that is not a real "yes" is the cheap path: false, not left for the service's own default */
  assert.equal(buildSessionBody('x', { abc: 'yes' }).abc, false);
  assert.equal(buildSessionBody('x', {}).abc, false);
  /* no caption is a bad request, said with what to do */
  assert.throws(() => buildSessionBody('   ', {}), (e) => e instanceof LocalError && e.code === 'bad-request');
});

test('max_duration is a ceiling of its own: absent unless asked, clamped like duration', () => {
  assert.equal('max_duration' in buildSessionBody('x', {}), false, '不传就别在请求里出现这个键');
  assert.equal(buildSessionBody('x', { maxDuration: 90 }).max_duration, 90);
  assert.equal(buildSessionBody('x', { maxDuration: 90 }).duration, undefined, '上限不是目标：不能顺手发 duration');
  assert.equal(buildSessionBody('x', { maxDuration: 9999 }).max_duration, 600);
  assert.equal(buildSessionBody('x', { maxDuration: 0.01 }).max_duration, 0.08);
  assert.equal(buildSessionBody('x', { maxDuration: 0 }).max_duration, undefined);
  assert.equal(buildSessionBody('x', { maxDuration: 'nope' }).max_duration, undefined);
  assert.deepEqual(buildSessionBody('x', { maxDuration: 90, duration: 90 }),
    { caption: 'x', duration: 90, max_duration: 90, abc: false }, '两个都给了就各自如实发（正常只会给一个）');
  /* 下一步 retake / cover 要拿 song id：留一个按 id 可查的记录 */
  assert.match(songRecordPath('song/abc?123'), /[\\/]acemusic[\\/]songs[\\/]song_abc_123\.json$/);
});

test('the song’s length is the last audio.end over 48 000', () => {
  const at = (end) => ({ event: 'audio', start: Math.max(0, end - 4800), end, sample_rate: 48000 });
  assert.equal(durationFromEvents([at(48000)]), 1);
  assert.equal(durationFromEvents([at(48000), { event: 'lm_progress', tokens: 10 }, at(48000 * 3.5)]), 3.5);
  /* a later, smaller end does not shorten it: the last one said wins */
  assert.equal(durationFromEvents([at(48000 * 4), at(48000 * 2)]), 2);
  assert.equal(durationFromEvents([]), null);
  assert.equal(durationFromEvents(null), null);
  assert.equal(durationFromEvents([{ event: 'audio', end: 0 }]), null);
});

test('readiness is a 503 of its own kind, never a bad request', () => {
  const notReady = readinessError(503, 'model warming');
  assert.ok(notReady instanceof LocalError);
  assert.equal(notReady.code, 'engine-not-ready');
  assert.match(notReady.message, /还没就绪/);
  assert.match(notReady.action, /2\.2 GB/);
  assert.equal(readinessError(400, 'bad caption'), null);
  assert.equal(readinessError(200), null);
});

test('the service’s own service.json says the port it really took, in whichever shape it wrote', () => {
  assert.equal(portOfServiceJson({ port: 23784 }), 23784);
  assert.equal(portOfServiceJson({ port: '23790' }), 23790);
  assert.equal(portOfServiceJson({ url: 'http://127.0.0.1:23791' }), 23791);
  assert.equal(portOfServiceJson({ address: '127.0.0.1:23792' }), 23792);
  assert.equal(portOfServiceJson({ service: { port: 23793 } }), 23793);
  /* nothing usable: the caller falls back to the default, then to the last fallback */
  assert.equal(portOfServiceJson({}), null);
  assert.equal(portOfServiceJson({ port: 0 }), null);
  assert.equal(portOfServiceJson({ port: 70000 }), null);
  assert.equal(portOfServiceJson(null), null);
  assert.equal(portOfServiceJson('nonsense'), null);
  assert.deepEqual(portsToTry(null), [23765, 23784]);
  assert.deepEqual(portsToTry(23765), [23765, 23784]);
  assert.deepEqual(portsToTry(23790), [23790, 23765, 23784], 'a moved service is asked first, the fallbacks still tried');
});

test('the two fallback commands are assembled from the CLI’s own words', () => {
  /* 权重目录显式给：默认值会读这台机器的偏好（modelRoot 里可能就有一套 HAIM 权重），测试不该依赖它 */
  const models = join('D:\\ACE-Music-V1-Flash', 'models');
  const start = serviceStartArgs('D:\\ACE-Music-V1-Flash', 'C:\\data\\acemusic', models);
  assert.deepEqual(start.slice(0, 2), ['service', 'start']);
  assert.equal(start[start.indexOf('--models') + 1], models);
  assert.equal(start[start.indexOf('--out') + 1], 'C:\\data\\acemusic');
  assert.ok(start.includes('--json'));
  /* 实测的后端：pytorch + transformers，两半都在显卡上（vLLM/int8 那一版要 CPython 3.13；transformers 后端会忽略
     --precision，所以这里也不许出现这个旗标） */
  for (const [flag, value] of [['--backend', 'pytorch'], ['--lm-backend', 'transformers'], ['--lm-device', 'cuda'], ['--audio-device', 'cuda']]) {
    assert.equal(start[start.indexOf(flag) + 1], value, flag);
  }
  assert.deepEqual(SERVICE_BACKEND_ARGS, ['--backend', 'pytorch', '--lm-backend', 'transformers', '--lm-device', 'cuda', '--audio-device', 'cuda']);
  assert.equal(start.includes('--precision'), false, 'transformers ignores it, so it must not look like INT8');
  /* 这台机器上 --staged 会让 worker 秒崩（退出码 5），所以永远不传；输出走 Studio 自己的日志，不再 --quiet */
  assert.equal(start.includes('--staged'), false, 'never staged');
  assert.equal(start.includes('--quiet'), false, 'its words are worth keeping in the log');
  /* 手搭的运行时不被改写；12 GB 显卡走低显存档（DECODER_HALF 会被 Triton 路径带崩，见源码注释）。
     另外三条是国内镜像：换一台电脑第一次用它要把 uv / torch 自己装起来，直连 pypi.org 与 astral.sh 常常不通 */
  assert.deepEqual(SERVICE_ENV, {
    ACEMUSIC_AUTO_CONFIG: '0', ACEMUSIC_LOW_VRAM: '1',
    /* 8 秒试唱是实测拐点：整窗 71.6 s → 44.8 s 就绪，首首仍 34.5 s */
    ACEMUSIC_WARMUP_SECONDS: '8',
    UV_DEFAULT_INDEX: 'https://pypi.tuna.tsinghua.edu.cn/simple',
    UV_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple',
    PIP_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple',
    UV_PYTHON_INSTALL_MIRROR: 'https://registry.npmmirror.com/-/binary/python-build-standalone',
  });

  const run = runArgs('calm solo piano', { duration: 30, seed: 7, lyrics: '[Verse]\nhi' }, 'C:\\out\\song.flac');  assert.deepEqual(run.slice(0, 2), ['run', 'calm solo piano']);
  assert.equal(run[run.indexOf('-o') + 1], 'C:\\out\\song.flac');
  assert.equal(run[run.indexOf('--duration') + 1], '30');
  assert.equal(run[run.indexOf('--seed') + 1], '7');
  assert.equal(run[run.indexOf('--lyrics') + 1], '[Verse]\nhi');
  assert.ok(run.includes('--json'));
  /* no duration/seed/lyrics: only the words that were given */
  assert.deepEqual(runArgs('lofi', {}, 'o.flac'), ['run', 'lofi', '-o', 'o.flac', '--json', '--quiet']);
});

test('the low-VRAM profile follows the card: 12 GB and below keeps it, bigger cards run upstream’s own profile', () => {
  assert.equal(ACE_LOW_VRAM_MAX_GB, 12);
  /* ≤12 GB（含本机 2060 的 12 GB）：与现状一字不差 */
  for (const gb of [6, 8, 10, 12]) {
    assert.equal(aceServiceEnv(gb).ACEMUSIC_LOW_VRAM, '1', `${gb} GB stays low`);
    assert.deepEqual(aceServiceEnv(gb), SERVICE_ENV, `${gb} GB is the baseline table`);
  }
  /* >12 GB（Quadro RTX 8000 48 GB 这类）：不写 LOW_VRAM，DiT/解码器同时在卡、编码器常驻显存 */
  for (const gb of [12.1, 16, 24, 48]) {
    assert.equal(Object.hasOwn(aceServiceEnv(gb), 'ACEMUSIC_LOW_VRAM'), false, `${gb} GB drops the low profile`);
  }
  /* 问不到显存（nvidia-smi 没应答 / 解析空）：保守回退低显存档，不要让大卡猜成小卡或相反 */
  for (const unknown of [null, undefined, Number.NaN]) {
    assert.equal(aceServiceEnv(unknown).ACEMUSIC_LOW_VRAM, '1', String(unknown));
  }
  /* 大卡这一档只掉 LOW_VRAM 一项：不自动改写运行时、预热秒数、国内镜像都照旧 */
  const big = aceServiceEnv(48);
  assert.equal(big.ACEMUSIC_AUTO_CONFIG, '0');
  assert.equal(big.ACEMUSIC_WARMUP_SECONDS, '8');
  assert.equal(big.UV_INDEX_URL, 'https://pypi.tuna.tsinghua.edu.cn/simple');
  assert.deepEqual(Object.keys(big).sort(), Object.keys(SERVICE_ENV).filter((one) => one !== 'ACEMUSIC_LOW_VRAM').sort());
  /* 基线表本身不被改：多次调用不互相污染 */
  assert.equal(SERVICE_ENV.ACEMUSIC_LOW_VRAM, '1');
  assert.equal(aceServiceEnv(48).ACEMUSIC_LOW_VRAM, undefined);
  assert.equal(aceServiceEnv(12).ACEMUSIC_LOW_VRAM, '1');
});

/* ── T01：session 拆出来的能力层（retake / cover / score / wake / cover 状态 / song 反查）──
   这一半要过 HTTP：起一个假 ACE 服务替身（身份、readiness、session、事件、flac、wake、cover 都能捏），
   用 `HHAI_ACEMUSIC_URL` 指过去；歌曲记录落在测试自己的 `OPENFILM_HOME`（studioHome），不碰真的 home。
   不真起 acemusic 服务、不联网下载——替身说什么，侧车就该信什么。 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  aceMusicHealth, aceMusicRoute, coverSetup, coverSong, generate, healthPorts, landSong, retakeSong, songIdForPath, songScore, wakeModel,
} from './ace-music.mjs';

const home = mkdtempSync(join(tmpdir(), 'ace-music-t01-home-'));
/* prefs 里明确指一个空目录：ACE Music「装没装」在本测试里始终是「目录无效」，任何机器上说的一样 */
mkdirSync(home, { recursive: true });
writeFileSync(join(home, 'prefs.json'), JSON.stringify({ aceMusicDir: mkdtempSync(join(tmpdir(), 'ace-music-t01-empty-')) }));

/** 假服务替身的行为，每个测试自己捏。 */
const state = {
  identity: 'acemusic',
  readiness: 'ready',
  /** session id → { status, options }：retake / cover 对源歌的那一次 GET */
  infoOf: {},
  /** 新 session 的事件页（status 总在页上） */
  events: [],
  /** `POST /api/sessions` 收到的 body，按次记 */
  sessions: [],
  /** `POST /api/sessions/{id}/retake` 收到的 { id, body } */
  retakes: [],
  /** 被 stop 过的源歌 id */
  stops: [],
  /** `/api/model/wake` 收到几次 */
  wake: 0,
  /** score 的行为：null = 200 带谱；'409' = 没装 SheetSage2 */
  score: null,
  /** `/api/startup` 的模型加载结果：一条 failed 的记录就是「模型没加载起来」 */
  models: [],
};

const FLAC = Buffer.alloc(32, 7);

/** @type {import('node:http').Server} */
const ace = createServer((req, res) => {
  const at = new URL(req.url ?? '', 'http://ace');
  const parts = at.pathname.split('/').filter(Boolean);
  const read = new Promise((done) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
  });
  void read.then((raw) => {
    const body = raw ? JSON.parse(raw) : {};
    const say = (status, said) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(said)); };
    if (parts[0] === 'api' && parts[1] === 'identity') return say(200, { service: state.identity });
    if (parts[0] === 'api' && parts[1] === 'info') return say(200, { readiness: state.readiness });
    if (parts[0] === 'api' && parts[1] === 'sessions' && parts.length === 2 && req.method === 'POST') {
      state.sessions.push(body);
      return say(200, { id: `new-${state.sessions.length}`, options: { duration: body.duration } });
    }
    if (parts[0] === 'api' && parts[1] === 'sessions' && parts.length === 3) {
      return say(200, state.infoOf[parts[2]] ?? { status: 'complete', options: {} });
    }
    if (parts.at(-1) === 'events') return say(200, { events: state.events, status: state.events.at(-1)?.status ?? 'complete' });
    if (parts.at(-1) === 'flac') { res.writeHead(200, { 'content-type': 'audio/flac' }); return res.end(state.emptyFlac ? undefined : FLAC); }
    if (parts.at(-1) === 'stop') { state.stops.push(parts[2]); return say(200, { stopped: true }); }
    if (parts.at(-1) === 'retake') { state.retakes.push({ id: parts[2], body }); return say(200, { id: 'retaken-1', options: { duration: 30 } }); }
    if (parts.at(-1) === 'score') {
      return state.score === '409' ? say(409, { error: 'Install SheetSage2 first', install: true })
        : say(200, { abc: 'X:1\nK:C\n', source: 'song', seconds: 30 });
    }
    if (parts.at(-1) === 'wake') { state.wake += 1; return say(200, { accepted: true }); }
    if (parts.at(-1) === 'setup') return say(200, { ready: true, folder: body.folder ?? '', device: 'cuda' });
    if (parts.at(-1) === 'startup') return say(200, { readiness: state.readiness, models: state.models });
    say(404, { error: 'no such thing' });
  });
});

/** @type {import('node:http').Server} */
const api = createServer((req, res) => {
  const parts = new URL(req.url ?? '', 'http://studio').pathname.split('/').filter(Boolean).slice(2);
  aceMusicRoute(req, res, parts).catch((e) => {
    res.writeHead(e.status ?? 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message, ...(e.extra ?? {}) }));
  });
});

let acePort = 0;
let apiPort = 0;
before(async () => {
  process.env.OPENFILM_HOME = home;
  await new Promise((done) => ace.listen(0, '127.0.0.1', () => done(undefined)));
  acePort = /** @type {import('node:net').AddressInfo} */ (ace.address()).port;
  process.env.HHAI_ACEMUSIC_URL = `http://127.0.0.1:${acePort}`;
  await new Promise((done) => api.listen(0, '127.0.0.1', () => done(undefined)));
  apiPort = /** @type {import('node:net').AddressInfo} */ (api.address()).port;
});
after(() => {
  /* keep-alive sockets would keep this file's process alive after its last test: the runner would wait for a file
     that has nothing left to say */
  ace.closeAllConnections();
  api.closeAllConnections();
  ace.close();
  api.close();
  delete process.env.HHAI_ACEMUSIC_URL;
  delete process.env.OPENFILM_HOME;
});

test('计划级参数同名进 body：给了才有这个键，没给就没有', () => {
  assert.deepEqual(buildSessionBody('x', { bpm: 120, keyscale: 'B♭ major', timesignature: 4 }),
    { caption: 'x', bpm: 120, keyscale: 'B♭ major', timesignature: 4, abc: false });
  assert.equal('bpm' in buildSessionBody('x', {}), false);
  assert.equal('keyscale' in buildSessionBody('x', { keyscale: '   ' }), false);
  assert.equal('timesignature' in buildSessionBody('x', { timesignature: 'nope' }), false);
});

test('retakeSong：还在跑的源歌先停，再按 {seconds, seed} retake，跟着新编号到完成，fork 整条记下', async () => {
  state.identity = 'acemusic';
  state.readiness = 'ready';
  state.score = null;
  state.infoOf['src-1'] = { status: 'running', options: {} };
  state.events = [
    { seq: 1, event: 'status', status: 'running' },
    { seq: 2, event: 'fork', source: 'src-1', seed: 43 },
    { seq: 3, event: 'audio', start: 0, end: 48000 * 12 },
    { seq: 4, event: 'status', status: 'complete' },
  ];
  const out = join(mkdtempSync(join(tmpdir(), 'ace-music-t01-retake-')), 'retake.flac');
  const made = await retakeSong('src-1', { seconds: 30, seed: 43, out });
  assert.deepEqual(state.stops, ['src-1'], 'running 的源歌先 stop（ACE 要求先 pause 或 stop 才 retake）');
  assert.deepEqual(state.retakes, [{ id: 'src-1', body: { seconds: 30, seed: 43 } }]);
  assert.equal(made.id, 'retaken-1');
  assert.deepEqual(made.fork, { source: 'src-1', seed: 43 }, 'fork 按 {source, seed} 建模（官方事件表没有 cut 字段）');
  assert.equal(made.duration, 12);
  const record = JSON.parse(readFileSync(songRecordPath('retaken-1'), 'utf8'));
  assert.deepEqual(record.fork, { source: 'src-1', seed: 43 });
  assert.equal(record.hasScore, false, 'retake 不带谱：保守按无谱记');
});

test('coverSong：读原歌词与原时长，POST 取谱，按 {caption, score, duration, lyrics, seed} 建新单，记录里带谱', async () => {
  state.infoOf['src-2'] = { status: 'complete', options: { lyrics: '[Verse]\nla', duration: 30 } };
  const out = join(mkdtempSync(join(tmpdir(), 'ace-music-t01-cover-')), 'cover.flac');
  const made = await coverSong({ sourceId: 'src-2', caption: 'jazz trio', seed: 9, out });
  assert.equal(state.sessions.length, 1);
  const body = state.sessions[0];
  assert.equal(body.caption, 'jazz trio');
  assert.equal(body.score, 'X:1\nK:C\n', '谱是 POST 取来的，原样给新单');
  assert.equal(body.duration, 30, '沿用原时长');
  assert.equal(body.lyrics, '[Verse]\nla', '沿用原歌词');
  assert.equal(body.seed, 9);
  assert.equal(made.id, 'new-1');
  const record = JSON.parse(readFileSync(songRecordPath('new-1'), 'utf8'));
  assert.equal(record.hasScore, true, '带着谱建的单，记录里就是带谱');
  /* 歌词的三种语义（API.md）：显式空串是「纯音乐」（instrumental），没给才沿用原歌词 */
  await coverSong({ sourceId: 'src-2', caption: 'pure music', seed: 10, lyrics: '', out });
  assert.equal(state.sessions[1].lyrics, '', '显式空歌词 ＝ 纯音乐，不沿用原歌词');
  await coverSong({ sourceId: 'src-2', caption: 'again', seed: 11, out });
  assert.equal(state.sessions[2].lyrics, '[Verse]\nla', '没给歌词才沿用原歌词');
});

test('songScore：409 是「要装 SheetSage2」，一个自己的错误码与下一步，不是普通失败', async () => {
  state.score = '409';
  await assert.rejects(() => songScore('src-2'),
    (e) => e instanceof LocalError && e.code === 'sheetsage2-missing' && /SheetSage2/.test(e.action) && /非商用/.test(e.action));
  state.score = null;
});

test('coverSong：源歌没做完就复刻不了（score 的前置是 finished），在这里就说清，不等 score 端点失败', async () => {
  state.infoOf['src-3'] = { status: 'running', options: {} };
  await assert.rejects(() => coverSong({ sourceId: 'src-3', caption: 'x' }),
    (e) => e instanceof LocalError && e.code === 'bad-request' && /做完/.test(e.message));
});

test('被暂停的歌结束等待而不是死等，也不被顺手 stop 掉（它是可以恢复的）', async () => {
  const stopsBefore = state.stops.length;
  state.events = [{ seq: 1, event: 'status', status: 'paused' }];
  await assert.rejects(() => generate('paused song', { ensure: false, out: join(mkdtempSync(join(tmpdir(), 'ace-music-t01-paused-')), 'p.flac') }),
    (e) => e instanceof LocalError && e.code === 'paused');
  assert.equal(state.stops.length, stopsBefore, 'paused 不主动 stop');
});

test('generate 的对外契约不变：成功时就是 { path, duration, id } 三个键', async () => {
  state.events = [
    { seq: 1, event: 'audio', start: 0, end: 48000 * 8 },
    { seq: 2, event: 'status', status: 'complete' },
  ];
  const out = join(mkdtempSync(join(tmpdir(), 'ace-music-t01-gen-')), 'song.flac');
  const made = await generate('a quiet song', { ensure: false, out });
  assert.deepEqual(Object.keys(made).sort(), ['duration', 'id', 'path']);
  assert.equal(made.id, `new-${state.sessions.length}`);
  assert.equal(made.duration, 8);
  /* abc:false 时记录里 hasScore 就是 false */
  const record = JSON.parse(readFileSync(songRecordPath(made.id), 'utf8'));
  assert.equal(record.hasScore, false);
});

test('auto duration follows LM metadata, records real samples and reserves 100% for saved audio', async () => {
  const out = join(mkdtempSync(join(tmpdir(),'ace-auto-')), 'song.flac');
  state.events = [
    {seq:1,event:'metadata',metadata:{duration:165}},
    {seq:2,event:'audio',end:48000*164.8},
    {seq:3,event:'status',status:'complete'},
  ];
  const progress = [];
  const made = await generate('quiet guitar',{ensure:false,out}, (ratio,note)=>progress.push([ratio,note]));
  assert.deepEqual(progress,[[0.99,'164.8 / 165 s'],[1,'complete']]);
  assert.equal(made.duration,164.8);
  assert.deepEqual(readFileSync(out),FLAC);
  state.emptyFlac = true;
  try {
    await assert.rejects(generate('quiet guitar',{ensure:false,out}), e=>e.code==='engine-failed');
    assert.deepEqual(readFileSync(out),FLAC);
  } finally { state.emptyFlac = false; }
});

test('wakeModel：服务在但冷着，发 /api/model/wake 并如实回报；服务没起就先走启动那条路', async () => {
  const was = { identity: state.identity, readiness: state.readiness };
  try {
    state.readiness = 'cold';
    const said = await wakeModel({ waitMs: 1600 });
    assert.equal(state.wake, 1, '冷着的模型被唤醒');
    assert.equal(said.ok, false);
    assert.equal(said.readiness, 'cold');
    state.readiness = 'ready';
    const ok = await wakeModel({ waitMs: 1500 });
    assert.equal(ok.ok, true);
    /* 服务没在回答：先 start（目录没指对时，把启动的错说出来——测试里不真起服务） */
    state.identity = 'not-acemusic';
    await assert.rejects(() => wakeModel({ waitMs: 1000 }), (e) => e instanceof LocalError && e.code === 'ace-music-missing');
  } finally {
    /* 下一条用例靠这份状态：一条断言失败不能把它留在「不是 acemusic」上 */
    state.identity = was.identity;
    state.readiness = was.readiness;
  }
});

test('landSong 把落地路径回写进记录；songIdForPath 按「落地的那份」找到歌，找不到答 null', () => {
  const dir = join(home, 'acemusic', 'songs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'song-a.json'), JSON.stringify({
    id: 'song-a', path: 'X:\\tmp\\ace-music.flac',
    landed: 'D:\\proj\\audio\\music\\music-20261213-153045-1-a3f.wav',
    duration: 30, at: '2026-12-13T07:30:45.000Z', seed: 7, hasScore: true,
  }));
  const hit = songIdForPath('audio/music/music-20261213-153045-1-a3f.wav');
  assert.ok(hit);
  assert.equal(hit.id, 'song-a');
  assert.equal(hit.hasScore, true);
  assert.equal(hit.duration, 30);
  assert.equal(hit.seed, 7);
  assert.equal(songIdForPath('audio/music/别的名字.wav'), null);
  /* 回写：record 只有临时 flac 时，landed 写进去之后按落地名找得到 */
  writeFileSync(join(dir, 'song-b.json'), JSON.stringify({ id: 'song-b', path: 'X:\\tmp\\ace-music.flac', duration: 12 }));
  assert.equal(landSong('song-b', 'D:\\proj\\audio\\music\\music-20261213-160000-2-b7e.wav'), true);
  assert.equal(songIdForPath('audio/music/music-20261213-160000-2-b7e.wav')?.id, 'song-b');
  /* 没有这条记录：回写失败不抛，只说没写上 */
  assert.equal(landSong('song-没有的', 'D:\\x.wav'), false);
});

test('四条新路由都在：wake、cover 的看与设、song 的反查（没有编号答 null，不是 404）', async () => {
  const base = `http://127.0.0.1:${apiPort}`;
  const wake = await fetch(`${base}/api/ace-music/wake`, { method: 'POST' });
  assert.equal(wake.status, 200);
  assert.equal((await wake.json()).ok, true);
  const cover = await fetch(`${base}/api/ace-music/cover`);
  assert.equal(cover.status, 200);
  assert.equal((await cover.json()).ready, false);
  const setup = await fetch(`${base}/api/ace-music/cover`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder: 'D:\\ss2' }),
  });
  assert.equal(setup.status, 200);
  assert.equal((await setup.json()).ready, true);
  const song = await fetch(`${base}/api/ace-music/song?path=${encodeURIComponent('audio/music/x.wav')}`);
  assert.equal(song.status, 200);
  assert.equal(await song.json(), null);
  /* 找到时顺手带回原歌的 caption（它只在服务的会话里）：复刻的「新编曲风格」要预填它（Q3） */
  state.infoOf['song-a'] = { status: 'complete', options: { caption: 'warm piano' } };
  const hit = await fetch(`${base}/api/ace-music/song?path=${encodeURIComponent('audio/music/music-20261213-153045-1-a3f.wav')}`);
  assert.equal(hit.status, 200);
  const said = await hit.json();
  assert.equal(said.id, 'song-a');
  assert.equal(said.caption, 'warm piano', 'caption 是服务的会话里顺手带回来的');
  /* 服务答不上来（会话没了）：反查照样成立，只是没有 caption */
  state.infoOf['song-a'] = undefined;
  const bare = await fetch(`${base}/api/ace-music/song?path=${encodeURIComponent('audio/music/music-20261213-153045-1-a3f.wav')}`);
  assert.equal((await bare.json()).caption, undefined);
});
test('long LM plans extend the default budget but respect an explicit timeout', () => {
  assert.equal(sessionBudgetMs(null), 3600000);
  assert.equal(sessionBudgetMs(30), 600000);
  assert.equal(sessionBudgetMs(0.08), 120000);
  assert.equal(sessionBudgetMs(600), 12000000);
  assert.equal(sessionBudgetMs(600, 5000), 5000);
});

test('HHAI_ACEMUSIC_URL 点名的地址是唯一会被问的端口：别的实例不替它回答', async () => {
  const was = state.identity;
  try {
    assert.deepEqual(healthPorts(), [acePort], '环境变量点名一个服务，就只问它');
    state.identity = 'not-acemusic';
    const now = await aceMusicHealth();
    assert.equal(now.up, false, '替身说自己不是 acemusic：没有别的实例被当成它（本机 23765 上真有一个，也不该被问到）');
    assert.equal(now.port, acePort);
  } finally { state.identity = was; }
});

test('readiness: failed 当场说清（带着加载器的原话），不再等预算', async () => {
  const was = { readiness: state.readiness, models: state.models, wake: state.wake };
  try {
    state.readiness = 'failed';
    state.models = [{ name: 'Language model', status: 'failed', error: 'No module named compressed_tensors' }];
    const began = Date.now();
    await assert.rejects(() => wakeModel({ waitMs: 60_000 }),
      (e) => e instanceof LocalError && e.code === 'engine-failed' && e.message.includes('compressed_tensors') && e.action.includes('service.log'));
    assert.ok(Date.now() - began < 10_000, '不等 60 秒预算：失败是当场说的');
    assert.equal(state.wake, was.wake, 'failed 不是 cold：不发 /api/model/wake');
  } finally { state.readiness = was.readiness; state.models = was.models; }
});

test('auto preparation requires explicit idle status and empty queues',async()=>{
  const {idleColdAce}=await import('./ace-music.mjs');
  const idle={readiness:'cold',busy:false,running:[],queued:[]};
  assert.equal(idleColdAce(idle),true);
  for(const patch of [{busy:true},{running:['active']},{queued:1},{queued:undefined},{readiness:'warming'}])
    assert.equal(idleColdAce({...idle,...patch}),false);
});

test('typing must not wake an externally supplied cold service',async()=>{
  const {hintAceWarmup}=await import('./ace-music.mjs');
  const was=state.readiness,count=state.wake,songs=state.sessions.length;
  try {
    state.readiness='cold';
    assert.deepEqual(await hintAceWarmup(),{accepted:false});
    assert.equal(state.wake,count);
    assert.equal(state.sessions.length,songs);
  } finally {state.readiness=was;}
});

test('concurrent cold preparation shares one wake without sharing cancellation or generating songs', async () => {
  const was = state.readiness, wake = state.wake, songs = state.sessions.length;
  state.readiness='cold';
  const timer=setTimeout(()=>{state.readiness='ready';},550);
  try {
    const results=await Promise.allSettled(Array.from({length:12},(_,i)=>wakeModel({
      waitMs:4000,signal:i===0?AbortSignal.timeout(250):undefined,
    })));
    assert.equal(state.wake-wake,1);
    assert.equal(state.sessions.length,songs);
    assert.equal(results[0].reason.code,'cancelled');
    assert.ok(results.slice(1).every(r=>r.status==='fulfilled'&&r.value.ok));
  } finally { clearTimeout(timer);state.readiness=was; }
});

test('ACE cancelled before preparation does not wake; a later cold cycle can retry', async () => {
  const was=state.readiness, count=state.wake;
  try {
    state.readiness='cold';
    await assert.rejects(wakeModel({signal:AbortSignal.abort()}),e=>e.code==='cancelled');
    assert.equal(state.wake,count);
    await assert.rejects(wakeModel({signal:AbortSignal.timeout(250)}),e=>e.code==='cancelled');
    assert.equal(state.wake,count+1);
    const retry=await wakeModel({waitMs:100});
    assert.equal(retry.ok,false);
    assert.equal(state.wake,count+2);
  } finally {state.readiness=was;}
});

test('wakeModel 跟着 signal 停：客户端走了，等待不留在后台', async () => {
  const was = state.readiness;
  try {
    state.readiness = 'cold';
    await assert.rejects(() => wakeModel({ waitMs: 60_000, signal: AbortSignal.timeout(300) }),
      (e) => e instanceof LocalError && e.code === 'cancelled');
  } finally { state.readiness = was; }
});

test('权重目录：HHAI_ACEMUSIC_MODELS 点名的那一套压过安装目录里的 models（新机器只挂权重仓就够）', () => {
  const saved = process.env.HHAI_ACEMUSIC_MODELS;
  const separate = mkdtempSync(join(tmpdir(), 'ace-models-'));
  try {
    process.env.HHAI_ACEMUSIC_MODELS = separate;
    assert.equal(aceModelsFolder('D:\\ACE-Music-V1-Flash'), separate, '点名的目录直接用');
    /* 点名一个不存在的目录不算数：退回这台机器的规则，不会把 --models 指到空目录上 */
    process.env.HHAI_ACEMUSIC_MODELS = join(separate, 'not-there');
    const fallback = aceModelsFolder('D:\\ACE-Music-V1-Flash');
    assert.ok(fallback.endsWith(join('ACE-Music-V1-Flash', 'models')) || fallback.endsWith(join('ACE-Music-V1-Flash', 'models')));
    assert.equal(fallback.includes('not-there'), false, '不存在的点名不用');
  } finally {
    if (saved === undefined) delete process.env.HHAI_ACEMUSIC_MODELS; else process.env.HHAI_ACEMUSIC_MODELS = saved;
  }
});

test('换一台电脑第一次用：环境不在就准备，uv 从模型库拷过去，源走镜像', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const was = process.env.LOCALAPPDATA;
  const home = mkdtempSync(join(tmpdir(), 'ace-home-'));
  try {
    process.env.LOCALAPPDATA = home;
    assert.equal(aceRuntimeReady(), false, '空 home 里没有 venv：这台电脑还没准备过');
    const scripts = join(home, 'acemusic', 'runtime', 'abc', 'venv', 'Scripts');
    mkdirSync(scripts, { recursive: true });
    writeFileSync(join(scripts, 'python.exe'), '');
    assert.equal(aceRuntimeReady(), true, 'venv 里有 python 就算装好了');
  } finally {
    if (was === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = was;
    rmSync(home, { recursive: true, force: true });
  }
  /* 接线：起服务前先准备环境；uv 从模型库那颗拷；装不上给一句人话 */
  const source = readFileSync(new URL('./ace-music.mjs', import.meta.url), 'utf8');
  assert.match(source, /if \(!\(await prepareAceRuntime\(folder, exe\)\)\)/);
  assert.match(source, /join\(folder, 'tools', 'uv\.exe'\)/);
  assert.match(source, /\['setup', '-q'\]/);
  assert.match(source, /runtime-missing/);
});

test('模型库里带了可搬运行时：整份拷进本地，改三条路径，不联网也不用 setup', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const was = process.env.LOCALAPPDATA;
  const root = mkdtempSync(join(tmpdir(), 'ace-portable-'));
  const home = join(root, 'home');
  const hash = 'cfa520d88ea3246fe60605a87e6f67fcf5a1a7321899d1ea6bcd29f6cc689627';
  const ace = join(root, 'MX', 'ACE-Music-V1-Flash');
  const bundle = join(ace, 'runtime', hash);
  try {
    /* 一份最小的「可搬运行时」：venv 里的 python、src 里的包、project 里的锁、ready */
    mkdirSync(join(bundle, 'venv', 'Scripts'), { recursive: true });
    mkdirSync(join(bundle, 'venv', 'Lib', 'site-packages'), { recursive: true });
    mkdirSync(join(bundle, 'src', 'acemusic'), { recursive: true });
    mkdirSync(join(bundle, 'project'), { recursive: true });
    writeFileSync(join(bundle, 'venv', 'Scripts', 'python.exe'), '');
    writeFileSync(join(bundle, 'venv', 'Lib', 'site-packages', 'acemusic-src.pth'), 'D:\\ACE-Music-V1-Flash\\ACE-Music-V1-Flash-src\n');
    writeFileSync(join(bundle, 'venv', 'pyvenv.cfg'), 'home = C:\\Users\\someone\\AppData\\Local\\Programs\\Python\\Python312\nversion_info = 3.12.10\n');
    writeFileSync(join(bundle, 'src', 'acemusic', '__init__.py'), '');
    writeFileSync(join(bundle, 'project', 'pyproject.toml'), '');
    writeFileSync(join(bundle, 'ready'), hash);
    process.env.LOCALAPPDATA = home;

    const found = portableAceRuntime(ace);
    assert.equal(found?.hash, hash, 'runtime 下的哈希目录里有 venv 与 src，就是可搬的一份');

    const ok = await prepareAceRuntime(ace, join(ace, 'acemusic.exe'));
    assert.equal(ok, true, '拷好就算准备完成');
    assert.equal(aceRuntimeReady(), true);
    const local = join(home, 'acemusic', 'runtime', hash);
    assert.equal(readFileSync(join(local, 'ready'), 'utf8'), hash, 'ready 里写的是这个哈希');
    assert.equal(existsSync(join(local, 'src', 'acemusic', '__init__.py')), true, '源码跟着拷过来');
    /* 三条写死的路径按这台电脑改：venv 的 home 指 MX 里的 ComfyUI Python，两份 pth 指本地 src 与 MX 里的 torch */
    assert.match(readFileSync(join(local, 'venv', 'pyvenv.cfg'), 'utf8'), new RegExp(`^home = ${join(root, 'MX').replace(/\\/g, '\\\\')}.+python_embeded`));
    assert.equal(readFileSync(join(local, 'venv', 'Lib', 'site-packages', 'acemusic-src.pth'), 'utf8').trim(), join(local, 'src'));
    assert.equal(readFileSync(join(local, 'venv', 'Lib', 'site-packages', 'comfy-torch.pth'), 'utf8').trim(),
      join(root, 'MX', 'runtime', 'comfyui', 'python_embeded', 'Lib', 'site-packages'));
    /* 第二次跑不该再拷一遍、也不该走 setup：ready 在就直接返回 */
    assert.equal(await prepareAceRuntime(ace, join(ace, 'acemusic.exe')), true);
  } finally {
    if (was === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = was;
    rmSync(root, { recursive: true, force: true });
  }
});

test('the device verdict names the driver floor of the CUDA the runtime actually carries', () => {
  /* 借来的那份是 cu130：CUDA 13.x 要驱动 580+（NVIDIA CUDA 13.0 Release Notes, Table 2） */
  const old = aceDeviceDecision({ torch: '2.9.1+cu130', cu: '13.0', ok: false });
  assert.equal(old.state, 'no-gpu');
  assert.equal(old.code, 'ace-gpu-missing');
  assert.match(old.message, /2\.9\.1\+cu130/);
  assert.match(old.fix, /580/);
  /* ACE 自己那份 cu128 的底是 525：RTX 3060 + 576.52 这类机器就靠这一条才起得来 */
  assert.match(aceDeviceDecision({ torch: '2.7.1+cu128', cu: '12.8', ok: false }).fix, /525/);
  /* 有卡就照实说哪张卡 */
  const ok = aceDeviceDecision({ torch: '2.7.1+cu128', cu: '12.8', ok: true, name: 'NVIDIA GeForce RTX 3060', cc: [8, 6] });
  assert.equal(ok.state, 'cuda');
  assert.match(ok.message, /RTX 3060/);
  /* 比 Turing 更老的卡（算力 6.x）这一份 torch 不支持 */
  assert.equal(aceDeviceDecision({ torch: '2.7.1+cu128', cu: '12.8', ok: true, name: 'GTX 1080', cc: [6, 1] }).code, 'ace-gpu-old');
  /* 问不到（运行时还没就位、import torch 炸了）不是「没显卡」，别把话说死 */
  assert.equal(aceDeviceDecision(null).state, 'unavailable');
});

test('a runtime with Triton runs the quantized language model, and one without it keeps the baseline', () => {
  /* 没有 Triton：回基线，位宽不参与 */
  assert.deepEqual(aceLmDecision({ triton: null }), { quantized: false, bits: 16 });
  assert.deepEqual(aceLmDecision({ triton: '3.5.1' }), { quantized: true, bits: 8 });
  assert.deepEqual(aceLmDecision({ triton: '3.5.1', bits: 4 }), { quantized: true, bits: 4 });
  assert.deepEqual(aceLmDecision({ triton: '3.5.1', bits: 16 }), { quantized: true, bits: 16 });
  /* 7 这种档位不存在，落到 8；环境变量强制回基线时，装了 Triton 也不用 */
  assert.deepEqual(aceLmDecision({ triton: '3.5.1', bits: 7 }), { quantized: true, bits: 8 });
  assert.deepEqual(aceLmDecision({ triton: '3.5.1', preferred: 'transformers' }), { quantized: false, bits: 16 });
  /* 强制 nanovllm 但 Triton 没装上：还是基线，别起一个注定崩的 worker */
  assert.deepEqual(aceLmDecision({ triton: null, preferred: 'nanovllm' }), { quantized: false, bits: 16 });
  /* import 得到了 Triton、但内核冒烟编不过（tcc 编译失败）：同样回基线，不装量化路径 */
  assert.deepEqual(aceLmDecision({ triton: '3.5.1', probeFail: "tcc.exe: cuda_utils.c: No such file" }), { quantized: false, bits: 16 });
  assert.deepEqual(aceLmDecision({ triton: null, probeFail: 'no-cuda' }), { quantized: false, bits: 16 });
  /* 冒烟脚本真的在 CUDA 上编一个 triton 核并跑一遍，而不是只 import 一下 */
  assert.ok(TRITON_SMOKE.includes('@triton.jit'), '探测要真的编译 triton 内核');
  assert.ok(TRITON_SMOKE.includes('torch.cuda.synchronize'), '探测要等内核跑完');
  assert.ok(TRITON_SMOKE.includes('HHAITRITONFAIL'), '编不过要打出失败原话');
});

test('the backend flags carry the quantized language model only when it was chosen', () => {
  assert.deepEqual(serviceBackendArgs(), SERVICE_BACKEND_ARGS);
  const quantized = serviceBackendArgs({ quantized: true, bits: 8 });
  assert.equal(quantized[quantized.indexOf('--lm-backend') + 1], 'nanovllm');
  assert.equal(quantized[quantized.indexOf('--bits') + 1], '8');
  assert.equal(quantized.includes('--precision'), false, '--bits 就是位宽，别同时发两个');
  const onCpu = serviceBackendArgs({ device: 'cpu', quantized: true, bits: 4 });
  assert.equal(onCpu[onCpu.indexOf('--lm-device') + 1], 'cpu');
  assert.equal(onCpu[onCpu.indexOf('--audio-device') + 1], 'cpu');
  assert.equal(onCpu[onCpu.indexOf('--bits') + 1], '4');
  /* serviceStartArgs 把选好的后端带进命令行；不传就是基线（老调用点一个字都不用改） */
  const start = serviceStartArgs('C:\\MX\\ACE-Music-V1-Flash', 'C:\\out', 'C:\\models', 'cuda', { quantized: true, bits: 8 });
  assert.equal(start[start.indexOf('--lm-backend') + 1], 'nanovllm');
  assert.equal(start[start.indexOf('--bits') + 1], '8');
  assert.equal(start[start.length - 1], '--json');
});

test('the service runs on the device the probe named, and both halves follow it', () => {
  const folder = 'C:\\MX\\ACE-Music-V1-Flash';
  const cuda = serviceStartArgs(folder, 'C:\\out', 'C:\\models', 'cuda');
  assert.equal(cuda[cuda.indexOf('--lm-device') + 1], 'cuda');
  assert.equal(cuda[cuda.indexOf('--audio-device') + 1], 'cuda');
  const cpu = serviceStartArgs(folder, 'C:\\out', 'C:\\models', 'cpu');
  assert.equal(cpu[cpu.indexOf('--lm-device') + 1], 'cpu');
  assert.equal(cpu[cpu.indexOf('--audio-device') + 1], 'cpu', '音频那一半也要跟着走 CPU，否则它照样去要显卡');
});

test('a MX that carries its own torch pool hands ACE that one, and the ComfyUI borrow is dropped', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ace-torch-pool-'));
  const home = join(root, 'home');
  const hash = 'cfa520d88ea3246fe60605a87e6f67fcf5a1a7321899d1ea6bcd29f6cc689627';
  const mx = join(root, 'MX');
  const ace = join(mx, 'ACE-Music-V1-Flash');
  const bundle = join(ace, 'runtime', hash);
  const pool = join(mx, 'runtime', 'torch-cu128');
  const was = process.env.LOCALAPPDATA;
  try {
    mkdirSync(join(bundle, 'venv', 'Scripts'), { recursive: true });
    mkdirSync(join(bundle, 'venv', 'Lib', 'site-packages'), { recursive: true });
    mkdirSync(join(bundle, 'src', 'acemusic'), { recursive: true });
    mkdirSync(join(bundle, 'project'), { recursive: true });
    writeFileSync(join(bundle, 'venv', 'Scripts', 'python.exe'), '');
    writeFileSync(join(bundle, 'venv', 'pyvenv.cfg'), 'home = C:\\Python312\nversion_info = 3.12.10\n');
    writeFileSync(join(bundle, 'src', 'acemusic', '__init__.py'), '');
    writeFileSync(join(bundle, 'project', 'pyproject.toml'), '');
    writeFileSync(join(bundle, 'ready'), hash);
    mkdirSync(join(pool, 'torch'), { recursive: true });
    writeFileSync(join(pool, 'torch', '__init__.py'), '');
    mkdirSync(join(mx, 'runtime', 'comfyui', 'python_embeded'), { recursive: true });
    writeFileSync(join(mx, 'runtime', 'comfyui', 'python_embeded', 'python.exe'), '');
    process.env.LOCALAPPDATA = home;

    assert.equal(aceTorchPool(ace), pool, '总仓里有 runtime\\torch-cu128\\torch\\__init__.py 就是有');
    assert.equal(await prepareAceRuntime(ace, join(ace, 'acemusic.exe')), true);
    const sp = join(home, 'acemusic', 'runtime', hash, 'venv', 'Lib', 'site-packages');
    assert.equal(readFileSync(join(sp, 'torch-cu128.pth'), 'utf8').trim(), pool, 'ACE 用自己那份 torch');
    assert.equal(existsSync(join(sp, 'comfy-torch.pth')), false, '借 ComfyUI 的那条被摘掉，免得两个 torch 抢同一个 import');
    /* 总仓里没有这份池子（老仓库）时，仍然退回借 ComfyUI 的 */
    rmSync(pool, { recursive: true, force: true });
    assert.equal(aceTorchPool(ace), '');
    assert.equal(await prepareAceRuntime(ace, join(ace, 'acemusic.exe')), true);
    assert.equal(readFileSync(join(sp, 'comfy-torch.pth'), 'utf8').trim(), join(mx, 'runtime', 'comfyui', 'python_embeded', 'Lib', 'site-packages'));
  } finally {
    if (was === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = was;
    rmSync(root, { recursive: true, force: true });
  }
});

test('the device probe is one line of python whose every statement closes what it opens', () => {
  /* 探测脚本用 `;` 拼成一行：一条语句里字典没收尾就拼下一个 `;`，python 直接 SyntaxError，
     上层只会看到「torch 没加载起来」——真机上就是这样把一台好机器判成没卡的。 */
  for (const statement of DEVICE_PROBE.split(';')) {
    let depth = 0;
    for (const ch of statement) {
      if ('([{'.includes(ch)) depth++;
      if (')]}'.includes(ch)) depth--;
      assert.ok(depth >= 0, `unbalanced in: ${statement}`);
    }
    assert.equal(depth, 0, `statement not closed: ${statement}`);
  }
  for (const needed of ['import json,torch', 'torch.cuda.is_available()', 'print("HHAIPROBE"']) {
    assert.ok(DEVICE_PROBE.includes(needed), needed);
  }
});

test('a MX that carries a standalone CPython boots the venv from it instead of ComfyUI’s embeddable copy', async () => {
  /* 嵌入版（python_embeded）的标准库是 python312.zip、扩展靠 registry 找回系统 Python：换一台没装 Python 的电脑，
     torch.fx 要的 sympy 就没了，模型一加载就报「Qwen3_5ForCausalLM 导不进来」。独立 CPython 自带 Lib 与 DLL。 */
  const root = mkdtempSync(join(tmpdir(), 'ace-pybase-'));
  const home = join(root, 'home');
  const hash = 'cfa520d88ea3246fe60605a87e6f67fcf5a1a7321899d1ea6bcd29f6cc689627';
  const mx = join(root, 'MX');
  const ace = join(mx, 'ACE-Music-V1-Flash');
  const bundle = join(ace, 'runtime', hash);
  const base = join(mx, 'runtime', 'pybase', 'cpython-3.12.16-windows-x86_64-none');
  const was = process.env.LOCALAPPDATA;
  try {
    mkdirSync(join(bundle, 'venv', 'Scripts'), { recursive: true });
    mkdirSync(join(bundle, 'venv', 'Lib', 'site-packages'), { recursive: true });
    mkdirSync(join(bundle, 'src', 'acemusic'), { recursive: true });
    mkdirSync(join(bundle, 'project'), { recursive: true });
    writeFileSync(join(bundle, 'venv', 'Scripts', 'python.exe'), '');
    writeFileSync(join(bundle, 'venv', 'pyvenv.cfg'), 'home = C:\\Python312\ninclude-system-site-packages = true\n');
    writeFileSync(join(bundle, 'src', 'acemusic', '__init__.py'), '');
    writeFileSync(join(bundle, 'project', 'pyproject.toml'), '');
    writeFileSync(join(bundle, 'ready'), hash);
    mkdirSync(join(base, 'Lib'), { recursive: true });
    writeFileSync(join(base, 'python.exe'), '');
    writeFileSync(join(base, 'Lib', 'os.py'), '');
    mkdirSync(join(mx, 'runtime', 'comfyui', 'python_embeded'), { recursive: true });
    writeFileSync(join(mx, 'runtime', 'comfyui', 'python_embeded', 'python.exe'), '');
    process.env.LOCALAPPDATA = home;

    assert.equal(acePythonBase(ace), base);
    assert.equal(await prepareAceRuntime(ace, join(ace, 'acemusic.exe')), true);
    const cfg = readFileSync(join(home, 'acemusic', 'runtime', hash, 'venv', 'pyvenv.cfg'), 'utf8');
    assert.match(cfg, new RegExp(`home = ${base.replace(/\\/g, '\\\\')}`), '底座是独立 CPython，不是嵌入版');
    assert.match(cfg, /include-system-site-packages = false/, '独立底座不再混系统环境');
    /* 没有独立底座（老仓库）：照样退回 ComfyUI 的嵌入版，并且要混它的 site-packages 才有依赖可用 */
    rmSync(join(mx, 'runtime', 'pybase'), { recursive: true, force: true });
    assert.equal(acePythonBase(ace), '');
    assert.equal(await prepareAceRuntime(ace, join(ace, 'acemusic.exe')), true);
    const old = readFileSync(join(home, 'acemusic', 'runtime', hash, 'venv', 'pyvenv.cfg'), 'utf8');
    assert.match(old, /python_embeded/);
    assert.match(old, /include-system-site-packages = true/);
  } finally {
    if (was === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = was;
    rmSync(root, { recursive: true, force: true });
  }
});

test('打开面板的提前热只在卡真的空着时发生，别把别人正在跑的图挤下卡', () => {
  /* 卡空着、服务冷着、没任务：该热 */
  assert.deepEqual(aceAheadDecision({}), { accepted: true, reason: 'cold' });
  assert.deepEqual(aceAheadDecision({ sinceHintMs: AHEAD_GAP_MS + 1 }), { accepted: true, reason: 'cold' });
  /* 已经起来 / 正在加载：什么都不做（再问也是白问） */
  assert.equal(aceAheadDecision({ up: true, ready: true }).accepted, false);
  assert.equal(aceAheadDecision({ up: true, readiness: 'warming' }).reason, 'warming');
  /* 有歌在做、或者有图/视频在跑、或者重活排着队：不许动 */
  assert.deepEqual(aceAheadDecision({ busy: true }), { accepted: false, reason: 'busy' });
  assert.deepEqual(aceAheadDecision({ active: 1 }), { accepted: false, reason: 'gpu-busy' });
  assert.deepEqual(aceAheadDecision({ heavyQueued: true }), { accepted: false, reason: 'gpu-busy' });
  /* 用户自己选了「跑完立刻释放」：提前热违背他的意思 */
  assert.deepEqual(aceAheadDecision({ mode: 'always' }), { accepted: false, reason: 'mode-always' });
  /* 刚热过一次：面板开关几下不反复搬 9 GB 权重 */
  assert.deepEqual(aceAheadDecision({ sinceHintMs: 1000 }), { accepted: false, reason: 'recent' });
});

test('the verdict names the driver this machine actually has, so nobody only upgrades to 525 and stays broken', () => {
  /* 2026-12-29 那台新装机：ACE 借 cu128（自己够 525），但随包 ComfyUI 的 cu130 内核要 580 */
  const old = aceDeviceDecision({ torch: '2.7.1+cu128', cu: '12.8', ok: false }, { driver: '516.94', cuda: '11.7' });
  assert.match(old.message, /516\.94/);
  assert.match(old.message, /CUDA 11\.7/);
  assert.match(old.fix, /516\.94/);
  assert.match(old.fix, /580/, '整链的线是 580：只升到 525 会在这里好、在画布继续坏');
  /* 驱动已经够新：不塞「本机低于 580」那种话，只留引擎自己那条门槛 */
  const fresh = aceDeviceDecision({ torch: '2.9.1+cu130', cu: '13.0', ok: false }, { driver: '597.16', cuda: '13.0' });
  assert.doesNotMatch(fresh.fix, /低于/);
  assert.doesNotMatch(fresh.message, /597\.16 低于/);
  /* 问不到驱动时还是一句完整的话，不编驱动号 */
  assert.doesNotMatch(aceDeviceDecision({ torch: '2.7.1+cu128', cu: '12.8', ok: false }).message, /驱动是/);
});
