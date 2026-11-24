// 混音链持久化：空/坏文件当空链、往返、结构错误 400、越界回落并报告。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIX_FILE, parseMixChain, readMixChain, readMixChainReport, writeMixChain } from './mix-chain.mjs';

const chain = {
  tracks: [{
    id: 't1', gainDb: -6, pan: -0.4, mute: false, solo: false,
    eq: [{ type: 'peaking', freq: 120, q: 0.9, gainDb: 3 }, { type: 'highpass', freq: 60, q: 0.707, gainDb: 0 }],
    compressor: { thresholdDb: -18, ratio: 4, attackMs: 10, releaseMs: 250, kneeDb: 6, makeupDb: 2 },
    gate: null,
    limiter: { ceilingDb: -1, releaseMs: 60 },
    sends: [{ busId: 'music', levelDb: -9, preFader: false }],
    gainAutomation: [{ atMs: 0, value: -12 }, { atMs: 2000, value: -3 }],
    panAutomation: [],
  }],
  buses: [{ id: 'music', gainDb: 2, pan: 0, mute: false, solo: false, eq: [], compressor: null, gate: null, limiter: null, sends: [], gainAutomation: [], panAutomation: [] }],
  master: { id: 'master', gainDb: -1, pan: 0, mute: false, solo: false, eq: [], compressor: null, gate: null, limiter: { ceilingDb: -1, releaseMs: 60 }, gainAutomation: [], panAutomation: [] },
  duration: 12.5,
};

test('空目录读成空链，master 总在', async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-mix-'));
  const report = await readMixChainReport(root);
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.chain.tracks, []);
  assert.deepEqual(report.chain.buses, []);
  assert.equal(report.chain.master.id, 'master');
  assert.equal(report.chain.master.gainDb, 0);
});

test('写入后读回一致（EQ、压缩、发送、自动化都在）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-mix-'));
  const saved = await writeMixChain(root, { chain });
  assert.deepEqual(saved.problems, []);
  assert.equal(saved.chain.tracks[0].eq.length, 2);
  assert.equal(saved.chain.tracks[0].sends[0].busId, 'music');
  assert.equal(saved.chain.tracks[0].gainAutomation.length, 2);
  const back = await readMixChain(root);
  assert.deepEqual(back, saved.chain);
  const text = await readFile(join(root, MIX_FILE), 'utf8');
  assert.match(text, /"busId": "music"/);
  assert.equal(back.duration, 12.5);
});

test('结构错误：非对象、tracks 不是数组、id 重复、发送指向不存在的总线都 400', async () => {
  for (const bad of [
    null,
    { tracks: {} },
    { tracks: [{ id: 'a' }, { id: 'a' }] },
    { tracks: [{ id: 'a', sends: [{ busId: 'nope' }] }], buses: [] },
    { buses: [{ id: 'b' }, { id: 'b' }] },
  ]) {
    await assert.rejects(() => Promise.resolve().then(() => parseMixChain(bad)), (e) => e.status === 400, JSON.stringify(bad));
  }
  const root = await mkdtemp(join(tmpdir(), 'of-mix-'));
  await assert.rejects(() => writeMixChain(root, { tracks: 'no' }), (e) => e.status === 400);
});

test('越界数值回落并报告，混音仍能打开', () => {
  const { chain: kept, problems } = parseMixChain({
    tracks: [{ id: 't1', gainDb: 999, pan: 4, eq: [{ type: 'peaking', freq: 1000, q: 1, gainDb: 99 }] }],
  });
  assert.equal(kept.tracks[0].gainDb, 0);
  assert.equal(kept.tracks[0].pan, 0);
  assert.equal(kept.tracks[0].eq[0].gainDb, 0);
  assert.ok(problems.length >= 3);
  assert.ok(problems.every((p) => typeof p.path === 'string' && typeof p.text === 'string'));
});

test('坏掉的 JSON 当空链，不阻塞工程', async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-mix-'));
  await mkdir(join(root, '.film'), { recursive: true });
  await writeFile(join(root, MIX_FILE), '{ not json', 'utf8');
  const report = await readMixChainReport(root);
  assert.deepEqual(report.chain.tracks, []);
  assert.deepEqual(report.problems, []);
});

test('结构正确但内容有问题的文件：读成链 + 问题，而不是 400', async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-mix-'));
  await mkdir(join(root, '.film'), { recursive: true });
  await writeFile(join(root, MIX_FILE), JSON.stringify({ tracks: [{ id: 't1', gainDb: 500 }] }), 'utf8');
  const report = await readMixChainReport(root);
  assert.equal(report.chain.tracks[0].id, 't1');
  assert.equal(report.chain.tracks[0].gainDb, 0);
  assert.equal(report.problems.length, 1);
});
