import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const valueAt = (words: unknown, path: string): unknown => path.split('.').reduce<unknown>((node, key) =>
  node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined, words);

const keys = [
  'audioFx.title', 'audioFx.exportOnly', 'audioFx.add', 'audioFx.empty', 'audioFx.remove',
  'audioFx.up', 'audioFx.down', 'audioFx.bandAdd', 'audioFx.bandRemove',
  'audioFx.types.eq', 'audioFx.types.compressor', 'audioFx.types.gate', 'audioFx.types.limiter',
  'audioFx.bandType', 'audioFx.freq', 'audioFx.q', 'audioFx.gainDb', 'audioFx.thresholdDb',
  'audioFx.ratio', 'audioFx.attackMs', 'audioFx.releaseMs', 'audioFx.kneeDb', 'audioFx.makeupDb', 'audioFx.ceilingDb',
  'audioFx.bandTypes.highpass', 'audioFx.bandTypes.lowpass', 'audioFx.bandTypes.peaking',
  'audioFx.bandTypes.lowshelf', 'audioFx.bandTypes.highshelf',
];

test('the audio processor panel has every label in all five languages', () => {
  for (const [language, words] of Object.entries({ en, zhCN, ja, ko, es })) {
    for (const key of keys) assert.equal(typeof valueAt(words, key), 'string', `${language}: ${key}`);
    assert.match(String(valueAt(words, 'audioFx.exportOnly')), /./);
  }
});

test('the inspector offers the ordered live-preview chain and reuses parameter controls', () => {
  const inspector = source('../../components/FilmInspector.tsx');
  assert.match(inspector, /<AudioFxChain[\s\S]*?block=\{block\}[\s\S]*?commit=\{commit\}/);
  const panel = source('../../components/AudioFxChain.tsx');
  assert.match(panel, /<EffectParamControl/);
  assert.match(panel, /audioFxEdit\(/);
  assert.match(panel, /t\('audioFx\.exportOnly'\)/);
  assert.match(panel, /moveAudioFx\(/);
  assert.match(panel, /removeAudioFx\(/);
});

test('audio effects feed the live preview player on both playback paths', () => {
  const player = source('../../editor/player.ts');
  assert.match(player, /this\.audioStage\(s, source, made\)\.connect\(gain\);/);
  assert.equal((player.match(/this\.audioStage\(s, source, made\)\.connect\(gain\);/g) ?? []).length, 2);
});
