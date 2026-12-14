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
  ACE_MUSIC_ID, DEFAULT_PORT, FALLBACK_PORT, SERVICE_BACKEND_ARGS, SERVICE_ENV, buildSessionBody, durationFromEvents,
  portOfServiceJson, portsToTry, readinessError, runArgs, serviceStartArgs, songRecordPath,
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
  const start = serviceStartArgs('D:\\ACE-Music-V1-Flash', 'C:\\data\\acemusic');
  assert.deepEqual(start.slice(0, 2), ['service', 'start']);
  assert.equal(start[start.indexOf('--models') + 1], join('D:\\ACE-Music-V1-Flash', 'models'));
  assert.equal(start[start.indexOf('--out') + 1], 'C:\\data\\acemusic');
  assert.ok(start.includes('--json'));
  /* 实测的后端：pytorch + transformers，两半都在显卡上（vLLM/int8 那一版要另下 232 MB wheel，本轮不做） */
  for (const [flag, value] of [['--backend', 'pytorch'], ['--lm-backend', 'transformers'], ['--lm-device', 'cuda'], ['--audio-device', 'cuda']]) {
    assert.equal(start[start.indexOf(flag) + 1], value, flag);
  }
  assert.deepEqual(SERVICE_BACKEND_ARGS, ['--backend', 'pytorch', '--lm-backend', 'transformers', '--lm-device', 'cuda', '--audio-device', 'cuda']);
  /* 这台机器上 --staged 会让 worker 秒崩（退出码 5），所以永远不传；输出走 Studio 自己的日志，不再 --quiet */
  assert.equal(start.includes('--staged'), false, 'never staged');
  assert.equal(start.includes('--quiet'), false, 'its words are worth keeping in the log');
  /* 手搭的运行时不被改写；12 GB 显卡走低显存档 */
  assert.deepEqual(SERVICE_ENV, { ACEMUSIC_AUTO_CONFIG: '0', ACEMUSIC_LOW_VRAM: '1' });

  const run = runArgs('calm solo piano', { duration: 30, seed: 7, lyrics: '[Verse]\nhi' }, 'C:\\out\\song.flac');
  assert.deepEqual(run.slice(0, 2), ['run', 'calm solo piano']);
  assert.equal(run[run.indexOf('-o') + 1], 'C:\\out\\song.flac');
  assert.equal(run[run.indexOf('--duration') + 1], '30');
  assert.equal(run[run.indexOf('--seed') + 1], '7');
  assert.equal(run[run.indexOf('--lyrics') + 1], '[Verse]\nhi');
  assert.ok(run.includes('--json'));
  /* no duration/seed/lyrics: only the words that were given */
  assert.deepEqual(runArgs('lofi', {}, 'o.flac'), ['run', 'lofi', '-o', 'o.flac', '--json', '--quiet']);
});

/* ── T01：session 拆出来的能力层（retake / cover / score / wake / cover 状态 / song 反查）──
   这一半要过 HTTP：起一个假 ACE 服务替身（身份、readiness、session、事件、flac、wake、cover 都能捏），
   用 `HHAI_ACEMUSIC_URL` 指过去；歌曲记录落在测试自己的 `OPENFILM_HOME`（studioHome），不碰真的 home。
   不真起 acemusic 服务、不联网下载——替身说什么，侧车就该信什么。 */
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  aceMusicRoute, coverSetup, coverSong, generate, landSong, retakeSong, songIdForPath, songScore, wakeModel,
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
      return say(200, { id: `new-${state.sessions.length}`, options: { duration: body.duration ?? 30 } });
    }
    if (parts[0] === 'api' && parts[1] === 'sessions' && parts.length === 3) {
      return say(200, state.infoOf[parts[2]] ?? { status: 'complete', options: {} });
    }
    if (parts.at(-1) === 'events') return say(200, { events: state.events, status: state.events.at(-1)?.status ?? 'complete' });
    if (parts.at(-1) === 'flac') { res.writeHead(200, { 'content-type': 'audio/flac' }); return res.end(FLAC); }
    if (parts.at(-1) === 'stop') { state.stops.push(parts[2]); return say(200, { stopped: true }); }
    if (parts.at(-1) === 'retake') { state.retakes.push({ id: parts[2], body }); return say(200, { id: 'retaken-1', options: { duration: 30 } }); }
    if (parts.at(-1) === 'score') {
      return state.score === '409' ? say(409, { error: 'Install SheetSage2 first', install: true })
        : say(200, { abc: 'X:1\nK:C\n', source: 'song', seconds: 30 });
    }
    if (parts.at(-1) === 'wake') { state.wake += 1; return say(200, { accepted: true }); }
    if (parts.at(-1) === 'setup') return say(200, { ready: true, folder: body.folder ?? '', device: 'cuda' });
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

test('wakeModel：服务在但冷着，发 /api/model/wake 并如实回报；服务没起就先走启动那条路', async () => {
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
  state.identity = 'acemusic';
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
