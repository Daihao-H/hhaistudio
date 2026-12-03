// @ts-check
/**
 * 参考稿（样本里说的那句话）的两条路：音色自己的记录，或者引擎自己的耳朵（src/voice-clone-ref.mjs）。
 *
 * Breeze TTS 2 克隆要样本 **和** 样本里的话，所以这一段是换音色能不能成的关键：
 * 自己的记录优先（不跑任何东西），没有才去转写，转写过的不再转第二次。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeRefTextFinder, voiceIdOfSample } from './voice-clone-ref.mjs';

test('a sample of the voice library belongs to that voice; any other file does not', () => {
  const root = join(tmpdir(), 'voices-ref');
  assert.equal(voiceIdOfSample(join(root, 'v-abc', 'reference.wav'), root), 'v-abc');
  /* 别处的文件：不是本机音色库里的音色 */
  assert.equal(voiceIdOfSample(join(tmpdir(), 'somewhere', 'clip.wav'), root), null);
  /* 音色文件夹里，但不是那个样本文件 */
  assert.equal(voiceIdOfSample(join(root, 'v-abc', 'other.wav'), root), null);
  /* 再往下一层：不是音色的样本 */
  assert.equal(voiceIdOfSample(join(root, 'v-abc', 'deeper', 'reference.wav'), root), null);
  /* 目录可以是一个函数（测试与运行时的路径可能不一样） */
  assert.equal(voiceIdOfSample(join(root, 'v-abc', 'reference.wav'), () => root), 'v-abc');
});

test('the voice’s own record is used first: nothing is transcribed', async () => {
  let heard = 0;
  const finder = makeRefTextFinder({
    root: '/voices',
    readVoice: (id) => (id === 'v-abc' ? { refText: '这是样本里说的那句话。' } : null),
    transcribe: async () => { heard += 1; return '不该用到的话'; },
  });
  const said = await finder('/voices/v-abc/reference.wav');
  assert.equal(said, '这是样本里说的那句话。');
  assert.equal(heard, 0, '自己的记录有话，就不用去转写');
});

test('a voice without a record is transcribed — and only once', async () => {
  let heard = 0;
  const finder = makeRefTextFinder({
    root: '/voices',
    readVoice: () => ({ refText: '' }),
    transcribe: async () => { heard += 1; return '转写出来的话。'; },
  });
  const first = await finder('/voices/v-abc/reference.wav');
  const second = await finder('/voices/v-abc/reference.wav');
  assert.equal(first, '转写出来的话。');
  assert.equal(second, '转写出来的话。');
  assert.equal(heard, 1, '同一个音色问两次，只转写一次');
});

test('a sample that cannot be transcribed has no words, and says so by saying nothing', async () => {
  const finder = makeRefTextFinder({
    root: '/voices',
    readVoice: () => null,
    transcribe: async () => { throw new Error('the engine did not hear it'); },
  });
  assert.equal(await finder('/voices/v-abc/reference.wav'), '');

  /* 没有转写的人（没有引擎）也一样：空串，不是错 */
  const none = makeRefTextFinder({ root: '/voices', readVoice: () => null });
  assert.equal(await none('/voices/v-abc/reference.wav'), '');
});

test('what a transcript says is kept, and a very long one is cut', async () => {
  const finder = makeRefTextFinder({
    root: '/voices',
    readVoice: () => null,
    transcribe: async () => 'x'.repeat(2000),
  });
  const said = await finder('/voices/v-abc/reference.wav');
  assert.equal(said.length, 600);
});

test('the finder works on a real folder too', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vh-ref-'));
  try {
    const finder = makeRefTextFinder({
      root,
      readVoice: () => ({ refText: '样本里的话。' }),
      transcribe: async () => '不该用到',
    });
    assert.equal(await finder(join(root, 'v-1', 'reference.wav')), '样本里的话。');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
