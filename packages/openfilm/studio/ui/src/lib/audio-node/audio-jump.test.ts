import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioClipJumpIntent, audioPageSeedAudioJumpIntent, timelineSfxJumpIntent } from './audio-jump.ts';
import type { AudioOrigin } from './audio-node-meta.ts';

test('timeline 「AI 音效」 goes to the single sfx workbench, not a popup panel', () => {
  assert.deepEqual(timelineSfxJumpIntent(), { target: 'sfx' });
});

test('audio page 「AI 音频生成」 opens the single Seed Audio workbench on text mode', () => {
  assert.deepEqual(audioPageSeedAudioJumpIntent(), { target: 'seed-audio', seedMode: 'text' });
});

test('double-clicked audio clips route by their recorded origin and prefill words', () => {
  const origin = (mode: AudioOrigin['mode'], prompt?: string): AudioOrigin => ({ mode, model: 'test', ...(prompt ? { prompt } : {}), params: {} });
  assert.deepEqual(audioClipJumpIntent(origin('tts', '你好世界')), { target: 'voice', prompt: '你好世界' });
  assert.deepEqual(audioClipJumpIntent(origin('music', '轻快钢琴')), { target: 'music', prompt: '轻快钢琴' });
  assert.deepEqual(audioClipJumpIntent(origin('dub', '[0s:2s]"重来"')), { target: 'seed-audio', seedMode: 'dub', prompt: '[0s:2s]"重来"' });
  assert.deepEqual(audioClipJumpIntent(origin('generate', '金属碰撞声')), { target: 'sfx', prompt: '金属碰撞声' });
  assert.deepEqual(audioClipJumpIntent(origin('generate', '   ')), { target: 'sfx' });
  assert.deepEqual(audioClipJumpIntent(null), { target: 'sfx' });
  assert.deepEqual(audioClipJumpIntent(undefined), { target: 'sfx' });
});
