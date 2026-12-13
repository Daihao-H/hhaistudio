/**
 * 时长/数量/种子/输出名的单一真源：每条决定都要能在一个 node 进程里验，不用浏览器、不用服务端。
 * 最后一条逐字读服务端 get.mjs，把「五处不一致」里最容易悄悄漂移的一处钉死。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  clampMusicSeconds, deriveMusicSeeds, isAceMusic, MUSIC_COUNT_CHOICES, MUSIC_COUNT_DEFAULT,
  MUSIC_DURATION_DEFAULT, MUSIC_DURATION_MAX, MUSIC_DURATION_MIN, musicOutName,
  resolveMusicDuration,
} from './music-duration.ts';

const read = (/** @type {string} */ url) => readFileSync(new URL(url, import.meta.url), 'utf8');

test('auto 档一个时长字段都不发（ACE 和 ace_step 都是真自动）', () => {
  assert.deepEqual(resolveMusicDuration({ mode: 'auto', maxSeconds: null }, 'ace_music'), {});
  assert.deepEqual(resolveMusicDuration({ mode: 'auto', maxSeconds: 90 }, 'ace-step-1.5-turbo'), {});
  assert.deepEqual(resolveMusicDuration({ mode: 'limit', maxSeconds: null }, 'ace_music'), {}, '没填数就按自动档');
});

test('手动档：ACE 收上限 maxSeconds（不收目标 seconds），ace_step 反过来', () => {
  const ace = resolveMusicDuration({ mode: 'limit', maxSeconds: 90 }, 'ace_music');
  assert.deepEqual(ace, { maxSeconds: 90 });
  assert.equal('seconds' in ace, false, 'duration 是目标，不是上限：绝不能发给 ACE');
  const aceFromDropdown = resolveMusicDuration({ mode: 'limit', maxSeconds: 90 }, 'ace-music-v1-flash');
  assert.deepEqual(aceFromDropdown, { maxSeconds: 90 }, '下拉里的 id 也得认出来');
  const step = resolveMusicDuration({ mode: 'limit', maxSeconds: 90 }, 'ace-step-1.5-turbo');
  assert.deepEqual(step, { seconds: 90 });
  assert.equal('maxSeconds' in step, false);
});

test('isAceMusic 不把 ACE-Step 当成 ACE Music', () => {
  assert.equal(isAceMusic('ace_music'), true);
  assert.equal(isAceMusic('ace-music-v1-flash'), true);
  assert.equal(isAceMusic('ace-step-1.5-turbo'), false);
  assert.equal(isAceMusic('yue2'), false);
});

test('种子按 base, base+1, … 派生；没填就随机并且每次不同', () => {
  assert.deepEqual(deriveMusicSeeds(42, 4), [42, 43, 44, 45]);
  assert.deepEqual(deriveMusicSeeds(0, 1), [0]);
  assert.deepEqual(deriveMusicSeeds(-1, 2).length, 2, '负种子换成随机的，交给引擎也不会失效');
  const a = deriveMusicSeeds(null, 2);
  const b = deriveMusicSeeds(null, 2);
  assert.equal(a.length, 2);
  assert.notDeepEqual(a, b, '没填种子要随机，不能两次都是同一对');
  assert.equal(a[1], a[0] + 1, '同一批里仍是相邻种子');
});

test('输出名带秒、序号与随机段；固定时间两次也不同', () => {
  const now = new Date(2026, 11, 13, 15, 30, 45).valueOf();
  const a = musicOutName('music', 0, now);
  const b = musicOutName('music', 0, now);
  assert.match(a, /^music-\d{8}-\d{6}-1-[0-9a-f]{4}$/);
  assert.notEqual(a, b, '同一分钟同一秒也必须不同名，不然会互相覆盖');
  assert.match(musicOutName('music', 1, now), /-2-[0-9a-f]{4}$/);
  assert.match(musicOutName('sfx', 3, now), /^sfx-.*-4-/);
});

test('手动档的边界收敛：夹到 3–300，坏值落到默认值', () => {
  assert.equal(clampMusicSeconds(999), MUSIC_DURATION_MAX);
  assert.equal(clampMusicSeconds(0), MUSIC_DURATION_MIN);
  assert.equal(clampMusicSeconds(Number.NaN), MUSIC_DURATION_DEFAULT);
  assert.equal(MUSIC_DURATION_MIN, 3);
  assert.equal(MUSIC_DURATION_MAX, 300);
  assert.deepEqual([...MUSIC_COUNT_CHOICES], [1, 2, 4]);
  assert.equal(MUSIC_COUNT_DEFAULT, 2);
});

test('服务端 get.mjs 的 music sec 边界与这里的常量一致（逐字比对）', () => {
  const source = read('../../../../server/get.mjs');
  const verb = source.slice(source.indexOf('music:'), source.indexOf('music:') + 1200);
  assert.match(verb, /sec:\s*\{\s*value:\s*'seconds',\s*min:\s*3,\s*max:\s*300\s*\}/,
    'get.mjs 的 sec 范围要与 MUSIC_DURATION_MIN/MAX 相同，否则面板填的数会被 checkArgs 拒掉');
});

test('五处时长边界不再各写各的：面板 / 工作台 / canvas / SeedAudio / 服务端都引用同一常量', () => {
  const panel = read('../../components/library/sfx/AiGeneratePanel.tsx');
  assert.match(panel, /music: \{ min: MUSIC_DURATION_MIN, max: MUSIC_DURATION_MAX, start: MUSIC_DURATION_DEFAULT \}/);
  assert.match(panel, /resolveMusicDuration\(\{ mode: durationMode/);
  assert.match(panel, /deriveMusicSeeds\(base, count\)/);
  assert.match(panel, /musicOutName\('music', i, at\)/);

  const workbench = read('../../components/library/audio/AudioWorkbench.tsx');
  assert.match(workbench, /music: \{ min: MUSIC_DURATION_MIN, max: MUSIC_DURATION_MAX, start: MUSIC_DURATION_DEFAULT \}/);
  assert.match(workbench, /aceModeOff\(one\.id\)/, 'ACE 不支持的三个模式必须置灰，不能静默失效');

  const canvas = read('../canvas.ts');
  assert.match(canvas, /music: \{ min: MUSIC_DURATION_MIN, max: MUSIC_DURATION_MAX, default: MUSIC_DURATION_DEFAULT \}/);

  const seed = read('./seed-audio-api.ts');
  assert.match(seed, /music: \[MUSIC_DURATION_MIN, MUSIC_DURATION_MAX\]/);

  const provider = read('./audio-gen-provider.ts');
  assert.match(provider, /MUSIC_MIN_SEC = MUSIC_DURATION_MIN/);
  assert.match(provider, /MUSIC_MAX_SEC = MUSIC_DURATION_MAX/);
});
