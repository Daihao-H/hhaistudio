// @ts-check
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ark, { buildRequestBody, checkVideoLength, videoAddress } from './doubao-ark.mjs';

const KEY = 'ark-test-0123456789';
const GENERATION = '/api/v3/contents/generations';

/** A local stand-in for Ark: the generation POST is answered by `reply`, artifacts by fixed fixtures. */
let server, base;
let reply = () => [200, {}];
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers, body: Buffer.concat(chunks).toString() };
    seen.push(call);
    const path = call.url.pathname;
    let status = 200, body = Buffer.from(''), type = 'application/json';
    if (path === GENERATION) {
      const answer = await reply(call);
      status = answer[0]; body = Buffer.isBuffer(answer[1]) ? answer[1] : Buffer.from(JSON.stringify(answer[1])); type = answer[2] ?? 'application/json';
    } else if (path === '/artifact/audio') { body = wavBytes(); type = 'audio/wav'; }
    else if (path === '/artifact/audio-2') { body = wavBytes(); type = 'audio/wav'; }
    else if (path === '/artifact/srt') { body = Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nBonjour\n'); type = 'application/x-subrip'; }
    else if (path === '/artifact/jsonl') { body = Buffer.from('{"text":"Bonjour"}\n'); type = 'application/json'; }
    else if (path === '/artifact/video') { body = Buffer.from('fake-mp4'); type = 'video/mp4'; }
    else { status = 404; body = Buffer.from('{"error":{"message":"expired"}}'); }
    res.writeHead(status, { 'content-type': type }).end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_ARK_URL = base;
});
after(() => server.close());

/** Two seconds of 24 kHz 16-bit mono WAV, so the landed duration can be measured. */
function wavBytes(sec = 2, rate = 24000) {
  const pcm = Buffer.alloc(sec * rate * 2);
  const b = Buffer.alloc(44 + pcm.length);
  b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(pcm.length, 40);
  pcm.copy(b, 44);
  return b;
}

const ctx = (extra = {}) => ({
  key: KEY, model: undefined, root: '/project', signal: new AbortController().signal, say: () => {},
  read: async (path) => (path.endsWith('.wav') ? new Uint8Array([1, 2, 3]) : new Uint8Array([4, 5])),
  ...extra,
});
const generation = () => seen.find((c) => c.url.pathname === GENERATION);
const payload = () => JSON.parse(/** @type {{ body: string }} */ (generation()).body);
const withAudio = (extra = {}) => ({ content: { audios: [{ url: `${base}/artifact/audio` }], ...extra } });

test('text: one text item, no task polling, the audio downloaded and landed with its duration', async () => {
  seen.length = 0;
  reply = () => [200, withAudio()];
  const result = await ark.run('seed-audio', { out: 'intro', mode: 'text', text: '[2.7s:5.7s]“你好”', include: ['subtitles.srt'] }, ctx());
  assert.equal(seen.filter((c) => c.url.pathname === GENERATION).length, 1, 'one synchronous call');
  assert.equal(generation().headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual(payload(), {
    model: 'doubao-seed-audio-1-5-261128',
    content: [{ type: 'text', text: '[2.7s:5.7s]“你好”' }],
    output_format: 'wav', include: ['subtitles.srt'], watermark: false,
  });
  assert.deepEqual(result.files.map((f) => f.path), ['assets/audio/seed-audio/intro.wav']);
  assert.deepEqual(result.index, [{ src: 'assets/audio/seed-audio/intro.wav', kind: 'sound', dur: 2, mode: 'text' }]);
  assert.deepEqual(result.receipt.audios, [{ src: 'assets/audio/seed-audio/intro.wav', dur: 2 }]);
  assert.equal(result.receipt.mode, 'text');
  assert.deepEqual(result.cost, { note: 'billed by Doubao Ark to your key' });
});

test('dub: the video comes from a public link, the reference audio inline, and the three rate dials are sent', async () => {
  seen.length = 0;
  reply = () => [200, withAudio({ audios: [{ url: `${base}/artifact/audio` }, { url: `${base}/artifact/audio-2` }] })];
  const linked = [];
  const withLink = ctx({
    link: async (path) => { linked.push(path); return path.endsWith('.mp4') ? 'https://relay.example/clip.mp4?sig=1' : ''; },
  });
  const result = await ark.run('seed-audio', {
    out: 'dub', mode: 'dub', text: '@音频1 说：你好', video: 'assets/video/clip.mp4', 'ref-audio': ['assets/audio/vo/ref.wav'],
    'sample-rate': 24000, 'speech-rate': 1.1, 'loudness-rate': 0.9, 'pitch-rate': 1.05, watermark: true,
  }, withLink);
  const body = payload();
  assert.deepEqual(body.content, [
    { type: 'text', text: '@音频1 说：你好' },
    { type: 'video_url', video_url: { url: 'https://relay.example/clip.mp4?sig=1' }, role: 'reference_video' },
    { type: 'audio_url', audio_url: { url: 'data:audio/wav;base64,AQID' }, role: 'reference_audio' },
  ]);
  assert.deepEqual(body.audio_config, { sample_rate: 24000, speech_rate: 1.1, loudness_rate: 0.9, pitch_rate: 1.05 });
  assert.equal(body.watermark, true);
  assert.equal(body.include, undefined);
  assert.deepEqual(linked, ['assets/video/clip.mp4', 'assets/audio/vo/ref.wav']);
  assert.deepEqual(result.files.map((f) => f.path), ['assets/audio/seed-audio/dub.wav', 'assets/audio/seed-audio/dub_2.wav']);
  assert.equal(result.index[1].dur, 2);
});

test('translate: dubbing config, both subtitle languages and the dubbed video all land', async () => {
  seen.length = 0;
  reply = () => [200, withAudio({
    subtitles: [{ url: `${base}/artifact/srt` }],
    subtitles_source: [{ url: `${base}/artifact/jsonl` }],
    video_url: `${base}/artifact/video`,
  })];
  const result = await ark.run('seed-audio', {
    out: 'fr', mode: 'translate', video: 'assets/video/clip.mp4', 'target-language': 'fr', 'sample-rate': 24000,
  }, ctx({ link: async () => 'https://relay.example/clip.mp4' }));
  const body = payload();
  assert.deepEqual(body.content, [{ type: 'video_url', video_url: { url: 'https://relay.example/clip.mp4' }, role: 'dubbing_video' }]);
  assert.deepEqual(body.dubbing_config, { target_language: 'fr' });
  assert.deepEqual(body.include, ['video_url', 'subtitles.srt', 'subtitles_source.srt']);
  assert.deepEqual(body.audio_config, { sample_rate: 24000 }, 'rate dials are not sent in translate');
  assert.deepEqual(result.files.map((f) => f.path), [
    'assets/audio/seed-audio/fr.wav',
    'assets/audio/seed-audio/fr.srt',
    'assets/audio/seed-audio/fr_source.jsonl',
    'assets/audio/seed-audio/fr_dubbed.mp4',
  ]);
  assert.deepEqual(result.receipt.subtitles.map(({ src, kind }) => ({ src, kind })), [{ src: 'assets/audio/seed-audio/fr.srt', kind: 'subtitles' }]);
  assert.equal(result.receipt.video, 'assets/audio/seed-audio/fr_dubbed.mp4');
  assert.equal(result.receipt.target_language, 'fr');
  assert.equal(result.index[1].kind, 'video');
  assert.equal(result.index[1].mode, 'translate');
});

test('an explicit --include replaces the defaults, and an unknown one is refused', () => {
  assert.deepEqual(buildRequestBody({ mode: 'translate', 'target-language': 'fr', video: 'v', include: ['subtitles.jsonl'] }, { videoUrl: 'https://x/v' }).include, ['subtitles.jsonl']);
  assert.throws(() => buildRequestBody({ mode: 'translate', 'target-language': 'fr', include: ['video.mp4'] }, { videoUrl: 'https://x/v' }), /--include is one of/);
});

test('the rate dials are refused in translate and stem separation before a request is made', async () => {
  seen.length = 0;
  const args = { out: 'x', mode: 'translate', video: 'assets/video/clip.mp4', 'target-language': 'fr', 'speech-rate': 1.2 };
  await assert.rejects(ark.run('seed-audio', args, ctx({ link: async () => 'https://relay.example/clip.mp4' })), /--speech-rate.*does not take these in translate mode/);
  assert.throws(() => buildRequestBody({ mode: 'text', text: 'x', stem: true, 'pitch-rate': 0.8 }), /does not take these in stem separation/);
  assert.equal(seen.length, 0);
});

test('a video longer than six minutes is refused before a link is made or a request is sent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ark-long-'));
  try {
    mkdirSync(join(root, 'assets/video'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=16x16:r=1:d=361', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets/video/long.mp4')]);
    seen.length = 0;
    let linked = false;
    await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'translate', video: 'assets/video/long.mp4', 'target-language': 'fr' },
      ctx({ root, link: async () => { linked = true; return 'https://relay.example/clip.mp4'; } })), /up to 6 minutes; this one is 361 s/);
    assert.equal(linked, false);
    assert.equal(seen.length, 0);
    checkVideoLength(360);
    checkVideoLength(null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('without a public address a project video is refused, never sent as base64 or an invented URL', async () => {
  seen.length = 0;
  await assert.rejects(videoAddress('assets/video/clip.mp4', ctx()), /public HTTP\(S\) address or a tos:\/\/ URI.*nothing was submitted/);
  await assert.rejects(videoAddress('assets/video/clip.mp4', ctx({ link: async () => 'file:///project/clip.mp4' })), /neither HTTP\(S\) nor tos:\/\//);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'translate', video: 'assets/video/clip.mp4', 'target-language': 'fr' }, ctx()), /nothing was submitted/);
  assert.equal(seen.length, 0);
});

test('402 and 401 are said plainly, with the Ark top-up and key names', async () => {
  seen.length = 0;
  reply = () => [402, { error: { message: 'out of balance' } }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), (e) => { assert.equal(e.code, 'balance'); return true; });
  reply = () => [401, { error: { message: 'invalid token' } }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), /ARK_API_KEY \(401\/403\)/);
  reply = () => [403, { error: { message: 'no access' } }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), /ARK_API_KEY \(401\/403\)/);
});

test('an expired artifact link is an explicit error, not a partial landing', async () => {
  seen.length = 0;
  reply = () => [200, { content: { audios: [{ url: `${base}/artifact/gone` }] } }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), /could not download an audio result.*24 h \/ 100 downloads/);
  reply = () => [200, { content: {} }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), /answered without a downloadable audio result/);
});

test('the mode and required flags are checked before anything is sent', async () => {
  seen.length = 0;
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text' }, ctx()), /--text is required/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'translate', 'target-language': 'fr' }, ctx()), /--video is required in translate mode/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'nope', text: 'hi' }, ctx()), /--mode is one of/);
  await assert.rejects(ark.run('seed-audio', { out: '../x', mode: 'text', text: 'hi' }, ctx()), /--out is a name/);
  assert.equal(seen.length, 0);
});

test('the verb contract: choices, defaults and project paths are enforced by checkArgs', async () => {
  const { checkArgs, VERBS } = await import('../get.mjs');
  assert.equal(VERBS['seed-audio'].timeoutSec, 900);
  assert.equal(VERBS['seed-audio'].dir, 'assets/audio/seed-audio');
  await assert.rejects(checkArgs('/project', 'seed-audio', { out: 'x', mode: 'text', text: 'hi', format: 'flac' }), /--format is one of wav, mp3, pcm, ogg_opus/);
  await assert.rejects(checkArgs('/project', 'seed-audio', { out: 'x', mode: 'text', text: 'hi', bogus: '1' }), /seed-audio has no --bogus/);
  await assert.rejects(checkArgs('/project', 'seed-audio', { mode: 'text', text: 'hi' }), /needs --out <name>/);
  const root = mkdtempSync(join(tmpdir(), 'ark-args-'));
  try {
    mkdirSync(join(root, 'assets/video'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=16x16:r=1:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets/video/clip.mp4')]);
    const args = await checkArgs(root, 'seed-audio', { out: 'dub', mode: 'dub', text: 'hi', video: 'assets/video/clip.mp4', include: ['subtitles.srt'] });
    assert.equal(args.format, 'wav');
    assert.deepEqual(args.include, ['subtitles.srt']);
    await assert.rejects(checkArgs(root, 'seed-audio', { out: 'x', mode: 'translate', 'target-language': 'fr', video: 'assets/video/nope.mp4' }), /--video assets\/video\/nope.mp4 is not in the project/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
