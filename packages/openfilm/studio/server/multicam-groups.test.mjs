// @ts-check
/**
 * 多机位组的存放（`.film/multicam.json`）：写进去再读回来原样、坏数据整批拒绝且不动原文件、文件缺失当没有。
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cutAt, createGroup } from '../../src/multicam.mjs';
import { MAX_ANGLES, MULTICAM_FILE, readMulticamGroups, writeMulticamGroups } from './multicam-groups.mjs';

/** 一个两机位、两个切点的组。 */
function scene() {
  const base = createGroup({
    id: 'scene-1',
    name: '两人对白',
    angles: [
      { id: 'a', name: 'A 机', src: 'assets/a.mp4', durationMs: 10_000 },
      { id: 'b', name: 'B 机', src: 'assets/b.mp4', startMs: 0, durationMs: 8_000 },
    ],
  });
  return cutAt(base, 4_000, 'b');
}

/** @returns {Promise<string>} */
async function emptyRoot() {
  return mkdtemp(join(tmpdir(), 'openfilm-multicam-'));
}

test('写进去再读回来：机位、切点与名称原样', async () => {
  const root = await emptyRoot();
  const groups = [scene()];
  const kept = await writeMulticamGroups(root, groups);
  assert.deepEqual(kept, groups);
  assert.deepEqual(await readMulticamGroups(root), groups);
  /* 文件就在 .film/multicam.json，且是带版本的 JSON */
  const text = await readFile(join(root, MULTICAM_FILE), 'utf8');
  const raw = JSON.parse(text);
  assert.equal(raw.groups.length, 1);
  assert.equal(raw.groups[0].angles.length, 2);
});

test('文件缺失或坏掉：当作没有组', async () => {
  const root = await emptyRoot();
  assert.deepEqual(await readMulticamGroups(root), [], '文件不存在');
});

test('坏数据整批拒绝（400），原文件一个字节都不变', async () => {
  const root = await emptyRoot();
  const good = await writeMulticamGroups(root, [scene()]);
  const before = await readFile(join(root, MULTICAM_FILE), 'utf8');
  const base = scene();
  const bad = [
    /** @type {unknown} */ (null),
    'not a list',
    [{}],
    [{ ...base, angles: [] }],
    [{ ...base, cuts: [{ atMs: 500, angleId: 'a' }] }],
    [{ ...base, cuts: [{ atMs: 0, angleId: 'nope' }] }],
    [{ ...base, angles: [...base.angles, { ...base.angles[0], id: 'b' }] }],
    [base, base],
    /* 超过机位上限 */
    [{
      ...base,
      angles: Array.from({ length: MAX_ANGLES + 1 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, src: `a${i}.mp4`, startMs: 0, durationMs: 1000, offsetMs: 0, offsetSource: 'none' })),
    }],
  ];
  for (const asked of bad) {
    await assert.rejects(
      () => writeMulticamGroups(root, asked),
      (e) => e instanceof Error && /** @type {{ status?: number }} */ (e).status === 400,
      JSON.stringify(asked)?.slice(0, 100),
    );
    assert.equal(await readFile(join(root, MULTICAM_FILE), 'utf8'), before, '拒绝后原文件没被改');
  }
  assert.deepEqual(await readMulticamGroups(root), good);
});
