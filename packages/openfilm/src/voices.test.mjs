import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deleteVoice, listVoices, newVoiceId, readVoice, saveVoice, voiceFolder, VOICE_ID } from './voices.mjs';

/**
 * This file's own temp root. The audio test files each have one, so a folder another file is making is never in the
 * way of the folder this file is looking at.
 */
const FILE_ROOT = mkdtempSync(join(tmpdir(), 'hhai-audio-voices-'));
after(() => { rmSync(FILE_ROOT, { recursive: true, force: true }); });

/** A voices folder of its own, so the test never touches the person's. */
async function withRoot(fn) {
  const dir = mkdtempSync(join(FILE_ROOT, 'voices-'));
  const before = process.env.OPENFILM_VOICES;
  process.env.OPENFILM_VOICES = join(dir, 'voices');
  try { return await fn(join(dir, 'voices')); } finally {
    if (before === undefined) delete process.env.OPENFILM_VOICES; else process.env.OPENFILM_VOICES = before;
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A file that stands in for a normalized sample. */
function sample(dir, name = 'in.wav') {
  mkdirSync(dir, { recursive: true });
  const at = join(dir, name);
  writeFileSync(at, 'RIFF....WAVE');
  return at;
}

/** A real wav, so the picture can really be drawn out of it. */
function realWav(dir, name = 'real.wav') {
  mkdirSync(dir, { recursive: true });
  const at = join(dir, name);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ac', '1', '-ar', '44100', at]);
  return at;
}

/* ffmpeg draws the picture: without it there is none, and that is not a failure */
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a voice id may not walk out of the voices folder', async () => {
  await withRoot(() => {
    assert.equal(VOICE_ID.test('v-abc_123'), true);
    for (const bad of ['../evil', 'a/b', '..', '', 'a b', 'x'.repeat(80)]) {
      assert.throws(() => voiceFolder(bad), /编号不合法|不在音色目录/, `id ${JSON.stringify(bad)} should be refused`);
    }
  });
});

test('a voice is kept: the sample, what it is, and its picture', async () => {
  await withRoot(async (root) => {
    const work = mkdtempSync(join(FILE_ROOT, 'work-'));
    try {
      const reference = hasFfmpeg ? realWav(work) : sample(work);
      const voice = await saveVoice({
        name: '我的音色',
        reference,
        duration: 12.5,
        sampleRate: 44100,
        channels: 2,
        engine: 'audiocpp',
        model: 'index-tts-2',
        params: { temperature: 0.7 },
      });
      assert.ok(voice.id);
      assert.equal(voice.name, '我的音色');
      assert.equal(voice.duration, 12.5);
      assert.equal(voice.engine, 'audiocpp');
      assert.equal(voice.model, 'index-tts-2');
      assert.deepEqual(voice.params, { temperature: 0.7 });
      assert.ok(existsSync(join(root, voice.id, 'reference.wav')));
      /* the picture is drawn by ffmpeg: with ffmpeg there is one on the disk, without it there is none */
      assert.equal(existsSync(join(root, voice.id, 'waveform.png')), hasFfmpeg);
      assert.equal(Boolean(voice.waveform), hasFfmpeg);
      const meta = JSON.parse(readFileSync(join(root, voice.id, 'meta.json'), 'utf8'));
      assert.equal(meta.name, '我的音色');
      assert.equal(meta.source, 'local-clone');
      assert.ok(meta.createdAt);
    } finally { rmSync(work, { recursive: true, force: true }); }
  });
});

test('a voice keeps what its sample says, for the engines that need it', async () => {
  await withRoot(async (root) => {
    const work = mkdtempSync(join(FILE_ROOT, 'work-'));
    try {
      const reference = sample(work);
      const said = await saveVoice({ name: '说话的', reference, refText: '这是样本里说的那句话。' });
      assert.equal(said.refText, '这是样本里说的那句话。');
      const meta = JSON.parse(readFileSync(join(root, said.id, 'meta.json'), 'utf8'));
      assert.equal(meta.refText, '这是样本里说的那句话。');
      assert.equal(readVoice(said.id)?.refText, '这是样本里说的那句话。');

      /* 没有就是没有：不替人编一句 */
      const quiet = await saveVoice({ name: '安静的', reference });
      assert.equal(quiet.refText, '');
      assert.equal(JSON.parse(readFileSync(join(root, quiet.id, 'meta.json'), 'utf8')).refText, undefined);
    } finally { rmSync(work, { recursive: true, force: true }); }
  });
});

test('the voices are listed, newest first', async () => {
  await withRoot(async () => {
    const work = mkdtempSync(join(FILE_ROOT, 'work-'));
    try {
      const reference = sample(work);
      const first = await saveVoice({ name: '第一个', reference, createdAt: '2026-01-01T00:00:00.000Z' });
      const second = await saveVoice({ name: '第二个', reference, createdAt: '2026-06-01T00:00:00.000Z' });
      const voices = listVoices();
      assert.equal(voices.length, 2);
      assert.deepEqual(voices.map((v) => v.id), [second.id, first.id]);
    } finally { rmSync(work, { recursive: true, force: true }); }
  });
});

test('deleting a voice deletes that folder and nothing else', async () => {
  await withRoot(async (root) => {
    const work = mkdtempSync(join(FILE_ROOT, 'work-'));
    try {
      const reference = sample(work);
      const one = await saveVoice({ name: '一个', reference });
      const two = await saveVoice({ name: '两个', reference });
      /* something of the person's that lives beside the voices folder */
      const neighbour = join(root, '..', 'projects');
      mkdirSync(neighbour, { recursive: true });
      writeFileSync(join(neighbour, 'keep.txt'), 'not yours to delete');
      assert.equal(deleteVoice(one.id), true);
      assert.equal(existsSync(join(root, one.id)), false);
      assert.equal(existsSync(join(root, two.id)), true);
      assert.equal(existsSync(join(neighbour, 'keep.txt')), true);
    } finally { rmSync(work, { recursive: true, force: true }); }
  });
});

test('deleting a voice that is not there says so instead of failing', async () => {
  await withRoot(() => {
    assert.equal(deleteVoice('v-never-existed'), false);
    assert.equal(readVoice('v-never-existed'), null);
  });
});

test('a new id is its own, and never the one that is already there', async () => {
  await withRoot(() => {
    const first = newVoiceId();
    const second = newVoiceId();
    assert.notEqual(first, second);
    assert.ok(VOICE_ID.test(first));
  });
});
