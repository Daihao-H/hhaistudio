// @ts-check
/**
 * The engines that speak and clone voices on this computer (src/local-engines.mjs): the kinds they make, whether they
 * can run here now, and the sentence that says why they cannot. IndexTTS 2's own service is faked here (it is a
 * service of its own, with its own Python), so that what Studio does with it can be shown without it.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

/* this computer's own weights are not needed here: the weights folder is an empty one of the test's own */
const weights = mkdtempSync(join(tmpdir(), 'local-engines-weights-'));
process.env.HHAI_SFX_WEIGHTS = weights;
const scratch = mkdtempSync(join(tmpdir(), 'local-engines-'));
/* v04 权重链尾追加 prefs 的模型根目录：也指到测试自己的空权重目录，绝不读到本机真实的模型根目录 */
process.env.OPENFILM_HOME = scratch;
writeFileSync(join(scratch, 'prefs.json'), JSON.stringify({ modelRoot: weights, modelFolders: [] }));
/* the service is nowhere until the test starts one */
process.env.HHAI_INDEXTTS_URL = 'http://127.0.0.1:9';

const { forgetHealth, pickModel, speak, voiceModels } = await import('./local-engines.mjs');

/** A plain 16 kHz mono WAV of `seconds`, with a sound in it. @param {number} seconds */
function wav(seconds) {
  const rate = 16000;
  const samples = Math.round(rate * seconds);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + samples * 2, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(samples * 2, 40);
  const body = Buffer.alloc(samples * 2);
  for (let at = 0; at < samples; at++) body.writeInt16LE(Math.round(Math.sin(at / 20) * 12000), at * 2);
  return Buffer.concat([head, body]);
}

const sample = join(scratch, 'sample.wav');
writeFileSync(sample, wav(4));

/** The fake service: it says it is there, it takes the words, and it gives the file back. */
const spoken = wav(2);
let service;
/** @type {string} */
let base = '';
/** @type {{ path: string, fields: Record<string, string> }[]} */
const calls = [];

/* F2：本机的 F:\HHMXK\TTS\IndexTTS2.0_v4 是 IndexTTS2 的 Python 应用目录，不是 audio.cpp 的权重包。
   它被扫成 index_tts2 家族，但缺引擎要的 w2v-bert-2.0/config.json 等文件。夹具复刻这份布局，外加一个完整的
   MOSS-TTS-Nano（随包内置的那个），以及一个只用来回答「引擎在」的假引擎（它不认识 --list-loaders，返回 null）。
   造就放在两个 hook 之前：`after` 要清理它们，而 `before` 失败时 `after` 会立刻跑 —— 放在后面就是
   「Cannot access before initialization」，真错会被它盖住。 */
const fakeEngine = mkdtempSync(join(tmpdir(), 'local-engines-engine-'));
const fakeExe = join(fakeEngine, process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli');
/* A stand-in that exits 0 and knows no flags. `true` is /bin/true on Linux but /usr/bin/true on macOS —
   there is no /bin/true there, and copying it failed the whole file with ENOENT. */
const standIn = ['/bin/true', '/usr/bin/true'].find((each) => existsSync(each)) ?? '/usr/bin/true';
copyFileSync(process.platform === 'win32'
  ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'hostname.exe')
  : standIn, fakeExe);

const f2Root = mkdtempSync(join(tmpdir(), 'local-engines-f2-'));
mkdirSync(join(f2Root, 'TTS', 'IndexTTS2.0_v4', 'checkpoints'), { recursive: true });
writeFileSync(join(f2Root, 'TTS', 'IndexTTS2.0_v4', 'checkpoints', 'gpt.pth'), 'pth bytes');
writeFileSync(join(f2Root, 'TTS', 'IndexTTS2.0_v4', 'checkpoints', 's2mel.pth'), 'pth bytes');
mkdirSync(join(f2Root, 'moss-tts-nano-100m'), { recursive: true });
writeFileSync(join(f2Root, 'moss-tts-nano-100m', 'moss-tts-nano-100m-q8_0.gguf'), 'gguf bytes');

before(async () => {
  service = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/api/v1/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', model_loaded: true }));
      return;
    }
    if (url.pathname === '/api/v1/tts') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        calls.push({ path: url.pathname, fields: body });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ file: 'made.wav', elapsed: 1.5 })}\n\n`);
        res.end();
      });
      return;
    }
    if (url.pathname.startsWith('/api/v1/audio/')) {
      res.writeHead(200, { 'content-type': 'audio/wav' });
      res.end(spoken);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((done) => service.listen(0, '127.0.0.1', () => done(undefined)));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (service.address()).port}`;
  process.env.HHAI_INDEXTTS_URL = base;
  forgetHealth();
});

after(() => {
  service?.close();
  rmSync(scratch, { recursive: true, force: true });
  rmSync(weights, { recursive: true, force: true });
  /* Made further down, after these hooks are registered. A failing `before` runs this cleanup at once, before
     that code has run, so they are declared `let` above and are undefined then — not `const`, whose temporal
     dead zone would make reading them a ReferenceError that hides the real failure. */
  if (f2Root) rmSync(f2Root, { recursive: true, force: true });
  if (fakeEngine) rmSync(fakeEngine, { recursive: true, force: true });
});

test('a service that is not there is said as a missing runtime, with what to do about it', async () => {
  process.env.HHAI_INDEXTTS_URL = 'http://127.0.0.1:9';
  forgetHealth();
  await assert.rejects(pickModel('tts', 'indextts2'), (/** @type {any} */ e) => {
    assert.equal(e.code, 'runtime-missing');
    assert.match(e.message, /IndexTTS 2/);
    assert.match(e.action, /HHAI_INDEXTTS_URL/);
    return true;
  });
});

test('the models of each kind are said as they are here now', async () => {
  process.env.HHAI_INDEXTTS_URL = base;
  forgetHealth();
  const models = await voiceModels();
  assert.ok(models.length >= 2, 'the service and the engine\'s families');
  const service = models.find((m) => m.id === 'indextts2');
  assert.equal(service?.available, true, 'the service is up');
  assert.deepEqual(service?.kinds.sort(), ['clon', 'tts']);
  const engine = models.find((m) => m.id === 'index_tts2');
  assert.equal(engine?.available, false, 'no voice weights on this computer');
  assert.ok(['weights-missing', 'engine-missing'].includes(String(engine?.code)), 'why it cannot');
  assert.ok(engine?.reason, 'said in words');
});

test('speech made by the service lands as a file, and it says which engine made it', async () => {
  process.env.HHAI_INDEXTTS_URL = base;
  forgetHealth();
  const out = join(scratch, 'speech.wav');
  const made = await speak({ model: 'indextts2', text: '你好，世界。', out, voice: sample });
  assert.equal(made.engine, 'indextts2');
  assert.equal(made.model, 'indextts2');
  assert.ok(existsSync(out), 'the file is there');
  assert.equal(made.bytes, spoken.length);
  assert.equal(made.seconds, 2);
  assert.ok(calls.at(-1)?.fields.includes('你好，世界。'), 'the words were sent');
});

test('words that are not there are refused in one line, with what to do about it', async () => {
  await assert.rejects(speak({ model: 'indextts2', text: '  ', out: join(scratch, 'nothing.wav'), voice: sample }), (/** @type {any} */ e) => {
    assert.equal(e.code, 'bad-request');
    assert.match(e.action, /那句话/);
    return true;
  });
  assert.equal(existsSync(join(scratch, 'nothing.wav')), false, 'nothing half-made is left behind');
});

test('ffmpeg is what reads a sample into a plain recording (the tests need it)', () => {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); }
  catch { assert.fail('ffmpeg is not on the PATH: the local services cannot work without it'); }
});

/* F2 的夹具建在两个 hook 之前，见上。 */
/** 用这份本机布局跑一段：引擎在，服务不在（和第一次用配音的机器一样）。 */
async function withF2Root(/** @type {() => Promise<void>} */ run) {
  process.env.HHAI_SFX_WEIGHTS = f2Root;
  process.env.HHAI_AUDIOCPP_DIR = fakeEngine;
  const url = process.env.HHAI_INDEXTTS_URL;
  process.env.HHAI_INDEXTTS_URL = 'http://127.0.0.1:9';
  forgetHealth();
  try { await run(); }
  finally {
    process.env.HHAI_SFX_WEIGHTS = weights;
    delete process.env.HHAI_AUDIOCPP_DIR;
    process.env.HHAI_INDEXTTS_URL = url;
    forgetHealth();
  }
}

test('F2: 没有显式选模型时，不完整的 IndexTTS2 不会被默认选中', async () => {
  await withF2Root(async () => {
    for (const kind of /** @type {const} */ (['tts', 'clon'])) {
      const picked = await pickModel(kind);
      assert.equal(picked.id, 'moss_tts_nano', `${kind}: 默认落在完整的那一个上`);
    }
  });
});

test('F2: 显式选中不完整的 IndexTTS2 时，开跑前就说清缺哪个文件', async () => {
  await withF2Root(async () => {
    await assert.rejects(pickModel('tts', 'index_tts2'), (/** @type {any} */ e) => {
      assert.equal(e.code, 'weights-missing');
      assert.match(e.message, /w2v-bert-2\.0\/config\.json/, '说清缺的是哪个文件');
      assert.ok(e.action, '以及接下来做什么');
      return true;
    });
    /* 朗读也一样：在引擎开跑之前就停下，不留半个文件 */
    const out = join(scratch, 'f2-speech.wav');
    await assert.rejects(speak({ model: 'index_tts2', text: '你好，世界。', out, voice: sample }), (/** @type {any} */ e) => {
      assert.equal(e.code, 'weights-missing');
      assert.match(e.message, /w2v-bert-2\.0\/config\.json/);
      return true;
    });
    assert.equal(existsSync(out), false, '引擎没有开跑，也没有留下文件');
  });
});

test('F2: 显式选中内置的 MOSS-TTS-Nano 仍然可用', async () => {
  await withF2Root(async () => {
    const picked = await pickModel('tts', 'moss_tts_nano');
    assert.equal(picked.id, 'moss_tts_nano');
    assert.equal((await pickModel('clon', 'moss_tts_nano')).id, 'moss_tts_nano');
  });
});
