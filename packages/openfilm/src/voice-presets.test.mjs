// @ts-check
/**
 * 工程级的声音转化预设（src/voice-presets.mjs）：做法 + 参数存成配方，坏文件不把功能打挂。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PRESET_FILE, presetParams, readPresets, removePreset, savePreset } from './voice-presets.mjs';

const makeProject = () => {
  const root = mkdtempSync(join(tmpdir(), 'vp-project-'));
  mkdirSync(join(root, '.film'), { recursive: true });
  return root;
};

test('没有文件就没有预设；坏文件也不把功能打挂', () => {
  const root = makeProject();
  try {
    assert.deepEqual(readPresets(root), []);
    /* 不是 JSON */
    writeFileSync(join(root, '.film', 'voice-presets.json'), '{ 这不是 JSON');
    assert.deepEqual(readPresets(root), []);
    /* items 不是数组 */
    writeFileSync(join(root, '.film', 'voice-presets.json'), JSON.stringify({ version: 1, items: 'nope' }));
    assert.deepEqual(readPresets(root), []);
    /* items 是数组，里面写的都不认识 */
    writeFileSync(join(root, '.film', 'voice-presets.json'), JSON.stringify({ version: 1, items: [{ id: 'x' }, 'nope', 7, null] }));
    assert.deepEqual(readPresets(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('存一条预设：落在工程的 .film 里，读回来还是它', () => {
  const root = makeProject();
  try {
    const saved = savePreset(root, { name: '低沉一点', ability: 'pitch', params: { semitones: -3 } });
    assert.match(saved.id, /^[A-Za-z0-9_-]{1,40}$/);
    assert.equal(saved.name, '低沉一点');
    assert.equal(saved.ability, 'pitch');
    assert.deepEqual(saved.params, { semitones: -3 });
    /* 跟着工程走：自己的文件夹里 */
    assert.equal(existsSync(join(root, PRESET_FILE)), true);
    const raw = JSON.parse(readFileSync(join(root, PRESET_FILE), 'utf8'));
    assert.equal(raw.version, 1);
    assert.equal(raw.items.length, 1);
    assert.deepEqual(readPresets(root), [saved]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('参数的口径是 readAsk 那一套：超范围的存不进去', () => {
  assert.deepEqual(presetParams('pitch', { semitones: 3.456 }), { semitones: 3.46 });
  assert.deepEqual(presetParams('loudness', { targetDb: -20 }), { targetDb: -20 });
  assert.deepEqual(presetParams('denoise', { denoiseDb: 12 }), { denoiseDb: 12 });
  assert.deepEqual(presetParams('isolate', {}), {});
  assert.throws(() => presetParams('pitch', { semitones: 13 }), (e) => e?.code === 'bad-request');
  assert.throws(() => presetParams('pitch', { semitones: -13 }), (e) => e?.code === 'bad-request');
  assert.throws(() => presetParams('loudness', { targetDb: 6 }), (e) => e?.code === 'bad-request');
  assert.throws(() => presetParams('denoise', { denoiseDb: 9 }), (e) => e?.code === 'bad-request');
  assert.throws(() => presetParams('sing', {}), (e) => e?.code === 'bad-request');
});

test('台词不是配方：换音色的预设里没有台词', () => {
  const root = makeProject();
  try {
    const saved = savePreset(root, {
      name: '用我的音色', ability: 'voice', params: { voiceId: 'v-1', emotion: '（轻声）', text: '这句不该被存下来' },
    });
    assert.deepEqual(saved.params, { voiceId: 'v-1', emotion: '（轻声）' });
    assert.equal('text' in saved.params, false);
    /* 存好的文件里也没有 */
    const raw = readFileSync(join(root, PRESET_FILE), 'utf8');
    assert.equal(raw.includes('这句不该被存下来'), false);
    /* 没有音色就是没有 */
    assert.throws(() => savePreset(root, { name: '没有音色', ability: 'voice', params: {} }), (e) => e?.code === 'bad-request');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('换音色的预设能存三种目标：样本、一句描述、Breeze 预设', () => {
  assert.deepEqual(presetParams('voice', { voiceId: 'v-1' }), { voiceId: 'v-1' });
  assert.deepEqual(presetParams('voice', { instruction: '年轻女性，温柔' }), { instruction: '年轻女性，温柔' });
  assert.deepEqual(presetParams('voice', { presetId: 'abc' }), { presetId: 'abc' });
  /* 描述太长存不进去（它有自己的一条上限） */
  assert.throws(() => presetParams('voice', { instruction: 'x'.repeat(401) }), (e) => e?.code === 'bad-request');
  /* 一个都没有 */
  assert.throws(() => presetParams('voice', {}), (e) => e?.code === 'bad-request');
});

test('描述式音色的预设：存下来、读回来还是它（台词仍然不入配方）', () => {
  const root = makeProject();
  try {
    const saved = savePreset(root, {
      name: '温柔女声', ability: 'voice',
      params: { instruction: '年轻女性，温柔，适合广告片', emotion: '语速放慢', text: '这句不该被存下来' },
    });
    assert.deepEqual(saved.params, { instruction: '年轻女性，温柔，适合广告片', emotion: '语速放慢' });
    assert.equal('text' in saved.params, false);
    assert.deepEqual(readPresets(root), [saved]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('名字与做法不合法时，当场说要做什么', () => {
  const root = makeProject();
  try {
    assert.throws(() => savePreset(root, { name: '', ability: 'pitch', params: {} }), (e) => e?.code === 'bad-request');
    assert.throws(() => savePreset(root, { name: 'x'.repeat(41), ability: 'pitch', params: {} }), (e) => e?.code === 'bad-request');
    assert.throws(() => savePreset(root, { name: '好的', ability: 'sing', params: {} }), (e) => e?.code === 'bad-request');
    assert.deepEqual(readPresets(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('读回来的东西当别人写的：能力名不在五档里、参数超范围的，都当没有', () => {
  const root = makeProject();
  try {
    writeFileSync(join(root, PRESET_FILE), JSON.stringify({
      version: 1,
      items: [
        { id: 'ok', name: '好的', ability: 'pitch', params: { semitones: 2 } },
        { id: 'bad-ability', name: '坏的做法', ability: 'sing', params: {} },
        { id: 'bad-param', name: '坏的参数', ability: 'pitch', params: { semitones: 99 } },
        { id: 'bad id', name: '坏的 id', ability: 'pitch', params: { semitones: 1 } },
        { id: 'long-name', name: 'x'.repeat(41), ability: 'pitch', params: { semitones: 1 } },
      ],
    }));
    const read = readPresets(root);
    assert.equal(read.length, 1);
    assert.equal(read[0].id, 'ok');
    assert.deepEqual(read[0].params, { semitones: 2 });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('删掉一条；没有这条就是没有', () => {
  const root = makeProject();
  try {
    const one = savePreset(root, { name: '第一条', ability: 'loudness', params: { targetDb: -20 } });
    savePreset(root, { name: '第二条', ability: 'denoise', params: { denoiseDb: 12 } });
    assert.equal(readPresets(root).length, 2);
    assert.equal(removePreset(root, 'vp-nope'), false);
    assert.equal(removePreset(root, one.id), true);
    const left = readPresets(root);
    assert.equal(left.length, 1);
    assert.equal(left[0].name, '第二条');
    assert.equal(removePreset(root, one.id), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('同一个 id 再存一次，就是改那一条', () => {
  const root = makeProject();
  try {
    const one = savePreset(root, { name: '第一条', ability: 'pitch', params: { semitones: 2 } });
    const again = savePreset(root, { id: one.id, name: '改过的', ability: 'pitch', params: { semitones: 4 } });
    assert.equal(again.id, one.id);
    const read = readPresets(root);
    assert.equal(read.length, 1);
    assert.equal(read[0].name, '改过的');
    assert.deepEqual(read[0].params, { semitones: 4 });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
