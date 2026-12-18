// @ts-check
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ark, { buildRequestBody, checkVideoLength, fileFallback, prepareVideo, videoAddress } from './doubao-ark.mjs';

const KEY = 'ark-test-0123456789';
const GENERATION = '/api/v3/contents/generations';
const FILES = '/api/v3/files';
const FILE_ID = 'file-test-1';

/** A local stand-in for Ark: the generation POST, the Files API `agent` upload, and the artifact fixtures. */
let server, base, root, videoBytes;
let reply = () => [200, {}];
/** `agent` uploads are active at once; these switches make the one detail lookup and its failures testable. */
let directUrl = true, detailUrl = true, detailDelayMs = 0, failedAt = '';
const seen = [];

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'ark-fixture-'));
  mkdirSync(join(root, 'assets/video'), { recursive: true });
  const video = join(root, 'assets/video/clip.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:r=24:d=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
  videoBytes = new Uint8Array(readFileSync(video));

  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers, body: Buffer.concat(chunks) };
    seen.push(call);
    const path = call.url.pathname;
    let status = 200, body = Buffer.from(''), type = 'application/json';
    if (path === GENERATION) {
      const answer = await reply(call);
      status = answer[0]; body = Buffer.isBuffer(answer[1]) ? answer[1] : Buffer.from(JSON.stringify(answer[1])); type = answer[2] ?? 'application/json';
    } else if (path === FILES && req.method === 'POST') {
      body = Buffer.from(JSON.stringify({
        object: 'file', id: FILE_ID, purpose: 'agent', status: failedAt === 'upload' ? 'failed' : 'active',
        ...(failedAt === 'upload' ? { error: { message: 'upload rejected' } } : {}),
        ...(directUrl && !failedAt ? { download_url: `${base}/artifact/uploaded-video` } : {}),
      }));
    } else if (path === `${FILES}/${FILE_ID}` && req.method === 'GET') {
      if (detailDelayMs) await new Promise((done) => setTimeout(done, detailDelayMs));
      body = Buffer.from(JSON.stringify({
        id: FILE_ID, status: failedAt === 'detail' ? 'failed' : 'active',
        ...(failedAt === 'detail' ? { error: { message: 'detail failed' } } : {}),
        ...(detailUrl && failedAt !== 'detail' ? { download_url: `${base}/artifact/uploaded-video` } : {}),
      }));
    } else if (path === '/artifact/audio' || path === '/artifact/audio-2') { body = wavBytes(2); type = 'audio/wav'; }
    else if (path === '/artifact/srt') { body = Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nBonjour\n'); type = 'application/x-subrip'; }
    else if (path === '/artifact/jsonl') { body = Buffer.from('{"text":"Bonjour"}\n'); type = 'application/json'; }
    else if (path === '/artifact/video' || path === '/artifact/uploaded-video') { body = Buffer.from('fake-mp4'); type = 'video/mp4'; }
    else { status = 404; body = Buffer.from('{"error":{"message":"expired"}}'); }
    res.writeHead(status, { 'content-type': type }).end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_ARK_URL = base;
  fileFallback.timeoutMs = 60;
});
after(() => { server.close(); rmSync(root, { recursive: true, force: true }); });

/** Seconds of 24 kHz 16-bit mono WAV, so landed durations can be measured. */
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

const files = () => ({ 'assets/video/clip.mp4': videoBytes, 'assets/audio/vo/ref.wav': new Uint8Array(wavBytes(3)) });
const ctx = (extra = {}) => ({
  key: KEY, model: undefined, root, signal: new AbortController().signal, say: () => {},
  read: async (path) => files()[path] ?? new Uint8Array([4, 5]),
  ...extra,
});
const generation = () => seen.find((c) => c.url.pathname === GENERATION);
const payload = () => JSON.parse(generation().body.toString());
const uploaded = () => seen.filter((c) => c.url.pathname.startsWith(FILES));
const withAudio = (extra = {}) => ({ content: { audios: [{ url: `${base}/artifact/audio` }], ...extra } });
const reset = () => {
  seen.length = 0; reply = () => [200, {}];
  directUrl = true; detailUrl = true; detailDelayMs = 0; failedAt = '';
  fileFallback.timeoutMs = 60;
};
const translate = (extra = {}) => ark.run('seed-audio', { out: 'fr', mode: 'translate', video: 'assets/video/clip.mp4', 'target-language': 'fr', ...extra }, ctx());

test('text: one text item, no task polling, the audio downloaded and landed with its duration', async () => {
  reset();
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

test('dub: a temporary link is preferred, the validated reference audio goes inline, the rate dials are sent', async () => {
  reset();
  reply = () => [200, withAudio({ audios: [{ url: `${base}/artifact/audio` }, { url: `${base}/artifact/audio-2` }] })];
  const linked = [];
  const withLink = ctx({ link: async (path) => { linked.push(path); return path.endsWith('.mp4') ? 'https://relay.example/clip.mp4?sig=1' : ''; } });
  const result = await ark.run('seed-audio', {
    out: 'dub', mode: 'dub', text: '@音频1 说：你好', video: 'assets/video/clip.mp4', 'ref-audio': ['assets/audio/vo/ref.wav'],
    'sample-rate': 24000, 'speech-rate': 1.1, 'loudness-rate': 0.9, 'pitch-rate': 1.05, watermark: true,
  }, withLink);
  const body = payload();
  assert.deepEqual(body.content, [
    { type: 'text', text: '@音频1 说：你好' },
    { type: 'video_url', video_url: { url: 'https://relay.example/clip.mp4?sig=1' }, role: 'reference_video' },
    { type: 'audio_url', audio_url: { url: `data:audio/wav;base64,${Buffer.from(wavBytes(3)).toString('base64')}` }, role: 'reference_audio' },
  ]);
  assert.deepEqual(body.audio_config, { sample_rate: 24000, speech_rate: 1.1, loudness_rate: 0.9, pitch_rate: 1.05 });
  assert.equal(body.watermark, true);
  assert.equal(body.include, undefined);
  assert.deepEqual(linked, ['assets/video/clip.mp4', 'assets/audio/vo/ref.wav']);
  assert.deepEqual(result.files.map((f) => f.path), ['assets/audio/seed-audio/dub.wav', 'assets/audio/seed-audio/dub_2.wav']);
  assert.equal(result.index[1].dur, 2);
  assert.equal(uploaded().length, 0, 'a temporary link needs no Files API upload');
});

test('translate: purpose=agent upload is active immediately with its download_url, no detail lookup', async () => {
  reset();
  reply = () => [200, withAudio({
    subtitles: [{ url: `${base}/artifact/srt` }],
    subtitles_source: [{ url: `${base}/artifact/jsonl` }],
    video_url: `${base}/artifact/video`,
  })];
  const result = await translate({ 'sample-rate': 24000 });
  assert.deepEqual(uploaded().map((c) => `${c.method} ${c.url.pathname}`), [`POST ${FILES}`], 'agent upload is active at once');
  const upload = uploaded()[0];
  assert.equal(upload.headers.authorization, `Bearer ${KEY}`);
  assert.match(upload.body.toString(), /name="purpose"\r\n\r\nagent/);
  assert.match(upload.body.toString(), /name="file"; filename="clip.mp4"/);
  assert.match(upload.body.toString(), /ftyp/, 'the project video bytes are sent');
  const body = payload();
  assert.deepEqual(body.content, [{ type: 'video_url', video_url: { url: `${base}/artifact/uploaded-video` }, role: 'dubbing_video' }]);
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
  assert.match(result.receipt.notes.join(' '), /video uploaded to Ark Files API \(purpose=agent\), referenced by temporary download_url/);
  assert.match(result.receipt.notes.join(' '), /frame rate could not be read/);
  assert.doesNotMatch(JSON.stringify(result.receipt), /ark-test-0123456789|\/api\/v3\/files/, 'no key or upload address in the receipt');
});

test('one bounded detail lookup supplies a download_url when the upload response did not', async () => {
  reset();
  reply = () => [200, withAudio()];
  directUrl = false;
  await translate();
  assert.deepEqual(uploaded().map((c) => `${c.method} ${c.url.pathname}`), [`POST ${FILES}`, `GET ${FILES}/${FILE_ID}`]);
  assert.equal(uploaded()[1].headers.authorization, `Bearer ${KEY}`);
  assert.equal(payload().content[0].video_url.url, `${base}/artifact/uploaded-video`);
});

test('--video-url skips the upload and takes a public address as given', async () => {
  reset();
  reply = () => [200, withAudio()];
  const result = await ark.run('seed-audio', { out: 'byurl', mode: 'translate', 'video-url': 'https://public.example/clip.mp4', 'target-language': 'fr' }, ctx());
  assert.equal(payload().content[0].video_url.url, 'https://public.example/clip.mp4');
  assert.equal(uploaded().length, 0);
  assert.equal(result.receipt.notes, undefined);
  await assert.rejects(videoAddress('', { 'video-url': 'file:///project/clip.mp4' }, ctx()), /public HTTP\(S\) address or a tos:\/\/ URI/);
  assert.equal((await videoAddress('', { 'video-url': 'tos://bucket/clip.mp4' }, ctx())).url, 'tos://bucket/clip.mp4');
});

test('an explicit --include replaces the defaults, and an unknown one is refused', () => {
  assert.deepEqual(buildRequestBody({ mode: 'translate', 'target-language': 'fr', include: ['subtitles.jsonl'] }, { videoUrl: 'https://x/v' }).include, ['subtitles.jsonl']);
  assert.throws(() => buildRequestBody({ mode: 'translate', 'target-language': 'fr', include: ['video.mp4'] }, { videoUrl: 'https://x/v' }), /--include is one of/);
});

test('the rate dials are refused in translate and stem separation before a request is made', async () => {
  reset();
  const args = { out: 'x', mode: 'translate', 'video-url': 'https://public.example/clip.mp4', 'target-language': 'fr', 'speech-rate': 1.2 };
  await assert.rejects(ark.run('seed-audio', args, ctx()), /--speech-rate.*does not take these in translate mode/);
  assert.throws(() => buildRequestBody({ mode: 'text', text: 'x', stem: true, 'pitch-rate': 0.8 }), /does not take these in stem separation/);
  assert.equal(seen.length, 0);
});

test('videos outside 4–360 s are refused before any upload or request', async () => {
  reset();
  for (const [sec, match] of [[361, /from 4 to 360 seconds; this one is 361 s/], [2, /from 4 to 360 seconds; this one is 2 s/]]) {
    const dir = mkdtempSync(join(tmpdir(), 'ark-video-'));
    try {
      mkdirSync(join(dir, 'assets/video'), { recursive: true });
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=gray:s=16x16:r=1:d=${sec}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'assets/video/long.mp4')]);
      seen.length = 0;
      await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'translate', video: 'assets/video/long.mp4', 'target-language': 'fr' }, ctx({ root: dir })), match);
      assert.equal(seen.length, 0, 'nothing was uploaded or submitted');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  checkVideoLength(4); checkVideoLength(360); checkVideoLength(null);
});

test('a timeline source window is rendered with its scalar speed before upload', async () => {
  const prepared = await prepareVideo('assets/video/clip.mp4', { 'video-start': 0, 'video-end': 5, 'video-speed': 1.25 }, ctx());
  assert.ok(prepared);
  assert.equal(prepared.seconds, 4);
  const probe = join(root, 'prepared-check.mp4');
  try {
    writeFileSync(probe, prepared.bytes);
    const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', probe], { encoding: 'utf8' }).trim());
    assert.ok(Math.abs(duration - 4) < 0.15, `expected a 4 s rendered window, got ${duration} s`);
  } finally { rmSync(probe, { force: true }); }
  await assert.rejects(prepareVideo('assets/video/clip.mp4', { 'video-start': 4, 'video-end': 3 }, ctx()), /--video-end must be after --video-start/);
  const cancelled = new AbortController();
  cancelled.abort(new Error('cancelled before timeline render'));
  await assert.rejects(prepareVideo('assets/video/clip.mp4', { 'video-start': 0, 'video-end': 5 }, ctx({ signal: cancelled.signal })), /cancelled before timeline render/);
});

test('Files API failures: failed, no URL and a bounded lookup timeout are all said plainly', async () => {
  reset();
  failedAt = 'upload';
  await assert.rejects(translate(), /could not upload .*upload rejected/);
  failedAt = ''; directUrl = false; detailUrl = false;
  await assert.rejects(translate(), /no usable download_url.*--video-url/);
  reset();
  directUrl = false; failedAt = 'detail';
  await assert.rejects(translate(), /could not prepare the uploaded video .*detail failed/);
  reset();
  directUrl = false; detailDelayMs = 200; fileFallback.timeoutMs = 50;
  await assert.rejects(translate(), /could not check the uploaded video .*within 0 s/);
  assert.equal(generation(), undefined, 'no generation request after a failed upload');
  reset();
});

test('reference audio: at most six segments, each 2–30 s and under 15 MB', async () => {
  reset();
  const many = Array.from({ length: 7 }, () => 'assets/audio/vo/ref.wav');
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'dub', text: 'hi', 'ref-audio': many }, ctx()), /at most 6 reference recordings/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'dub', text: 'hi', 'ref-audio': ['assets/audio/vo/ref.wav'] }, ctx({ read: async () => new Uint8Array(wavBytes(1)) })), /2–30 s recordings/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'dub', text: 'hi', 'ref-audio': ['assets/audio/vo/ref.ogg'] }, ctx()), /wav or mp3 reference recordings/);
  assert.equal(generation(), undefined);
});

test('a prompt over 10,000 characters is refused before a request is made', async () => {
  reset();
  assert.throws(() => buildRequestBody({ mode: 'text', text: '汉'.repeat(10001) }), /at most 10000/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: '汉'.repeat(10001) }, ctx()), /at most 10000/);
  assert.equal(seen.length, 0);
});

test('402 and 401 are said plainly, with the Ark top-up and key names', async () => {
  reset();
  reply = () => [402, { error: { message: 'out of balance' } }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), (e) => { assert.equal(e.code, 'balance'); return true; });
  reply = () => [401, { error: { message: 'invalid token' } }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), /ARK_API_KEY \(401\/403\)/);
  reply = () => [403, { error: { message: 'no access' } }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), /ARK_API_KEY \(401\/403\)/);
});

test('an expired artifact link is an explicit error, not a partial landing', async () => {
  reset();
  reply = () => [200, { content: { audios: [{ url: `${base}/artifact/gone` }] } }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), /could not download an audio result.*24 h \/ 100 downloads/);
  reply = () => [200, { content: {} }];
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text', text: 'hi' }, ctx()), /answered without a downloadable audio result/);
});

test('the mode and required flags are checked before anything is sent', async () => {
  reset();
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'text' }, ctx()), /--text is required/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'translate', 'target-language': 'fr' }, ctx()), /--video is required in translate mode/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'nope', text: 'hi' }, ctx()), /--mode is one of/);
  await assert.rejects(ark.run('seed-audio', { out: '../x', mode: 'text', text: 'hi' }, ctx()), /--out is a name/);
  assert.equal(seen.length, 0);
});

test('the verb contract: choices, the video-url flag and project paths are enforced by checkArgs', async () => {
  const { checkArgs, VERBS } = await import('../get.mjs');
  assert.equal(VERBS['seed-audio'].timeoutSec, 1200);
  assert.equal(VERBS['seed-audio'].dir, 'assets/audio/seed-audio');
  await assert.rejects(checkArgs('/project', 'seed-audio', { out: 'x', mode: 'text', text: 'hi', format: 'flac' }), /--format is one of wav, mp3, pcm, ogg_opus/);
  await assert.rejects(checkArgs('/project', 'seed-audio', { out: 'x', mode: 'text', text: 'hi', bogus: '1' }), /seed-audio has no --bogus/);
  await assert.rejects(checkArgs('/project', 'seed-audio', { mode: 'text', text: 'hi' }), /needs --out <name>/);
  const args = await checkArgs(root, 'seed-audio', { out: 'dub', mode: 'translate', 'video-url': 'https://public.example/clip.mp4', 'target-language': 'fr' });
  assert.equal(args['video-url'], 'https://public.example/clip.mp4');
  const windowed = await checkArgs(root, 'seed-audio', { out: 'dub', mode: 'translate', video: 'assets/video/clip.mp4', 'video-start': '1', 'video-end': '5', 'video-speed': '1.25', 'target-language': 'fr' });
  assert.equal(windowed['video-start'], 1);
  assert.equal(windowed['video-end'], 5);
  assert.equal(windowed['video-speed'], 1.25);
  await assert.rejects(checkArgs(root, 'seed-audio', { out: 'x', mode: 'translate', 'target-language': 'fr', video: 'assets/video/nope.mp4' }), /--video assets\/video\/nope.mp4 is not in the project/);
});

test('video-sfx: the prompt and the video go as text and reference_video, on Ark\'s own model and endpoint', async () => {
  reset();
  reply = () => [200, withAudio()];
  const result = await ark.run('seed-audio', { out: 'sfx', mode: 'video-sfx', text: '照着画面出声', video: 'assets/video/clip.mp4', 'video-seconds': 5 }, ctx());
  assert.equal(seen.filter((c) => c.url.pathname === GENERATION).length, 1, 'one synchronous call');
  assert.equal(generation().url.pathname, '/api/v3/contents/generations', 'Ark\'s generation endpoint');
  assert.equal(generation().headers.authorization, `Bearer ${KEY}`);
  const body = payload();
  assert.equal(body.model, 'doubao-seed-audio-1-5-261128', 'Seed Audio 1.5');
  assert.deepEqual(body.content, [
    { type: 'text', text: '照着画面出声' },
    { type: 'video_url', video_url: { url: `${base}/artifact/uploaded-video` }, role: 'reference_video' },
  ], 'the prompt first, the picture as the reference video');
  assert.equal(body.audio_config, undefined, 'the speech dials are not sent for effects');
  assert.equal(body.dubbing_config, undefined, 'not a dubbing run');
  assert.equal(body.include, undefined, 'only the sound is wanted');
  assert.deepEqual(result.files.map((f) => f.path), ['assets/audio/seed-audio/sfx.wav']);
  assert.deepEqual(result.receipt.audios, [{ src: 'assets/audio/seed-audio/sfx.wav', dur: 2 }]);
  assert.equal(result.receipt.mode, 'video-sfx');
  assert.equal(result.index[0].mode, 'video-sfx');
  assert.doesNotMatch(JSON.stringify(result.receipt), /ark-test-0123456789/, 'no key in the receipt');
});

test('video-sfx: a missing video, a missing prompt and a clip that is too long are refused before anything is submitted', async () => {
  reset();
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'video-sfx', text: 'hi' }, ctx()), /--video is required in video-sfx mode/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'video-sfx', video: 'assets/video/clip.mp4', 'video-seconds': 5 }, ctx()), /--text is required in video-sfx mode/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'video-sfx', text: 'hi', video: 'assets/video/clip.mp4', 'video-seconds': 400 }, ctx()), /from 4 to 360 seconds; this one is 400 s/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'video-sfx', text: 'hi', video: 'assets/video/clip.mp4', 'video-seconds': 2 }, ctx()), /from 4 to 360 seconds; this one is 2 s/);
  await assert.rejects(ark.run('seed-audio', { out: 'x', mode: 'video-sfx', text: '汉'.repeat(10001), video: 'assets/video/clip.mp4', 'video-seconds': 5 }, ctx()), /at most 10000/);
  assert.equal(seen.length, 0, 'nothing was uploaded or submitted');
});

test('video-sfx: a public address is taken as given, and the other modes keep their own roles', () => {
  const body = buildRequestBody({ mode: 'video-sfx', text: '出声' }, { videoUrl: 'https://public.example/clip.mp4' });
  assert.deepEqual(body.content, [
    { type: 'text', text: '出声' },
    { type: 'video_url', video_url: { url: 'https://public.example/clip.mp4' }, role: 'reference_video' },
  ]);
  assert.throws(() => buildRequestBody({ mode: 'video-sfx', text: '出声' }), /--video is required in video-sfx mode/);
  /* 配音与翻配还是它们自己的样子：dubbing_video 不许混进音效这条路 */
  assert.deepEqual(buildRequestBody({ mode: 'translate', 'target-language': 'fr' }, { videoUrl: 'https://x/v' }).content, [
    { type: 'video_url', video_url: { url: 'https://x/v' }, role: 'dubbing_video' },
  ]);
  assert.deepEqual(buildRequestBody({ mode: 'dub', text: 'hi' }, { videoUrl: 'https://x/v' }).content, [
    { type: 'text', text: 'hi' },
    { type: 'video_url', video_url: { url: 'https://x/v' }, role: 'reference_video' },
  ]);
});
