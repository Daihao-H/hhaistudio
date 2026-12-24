import assert from 'node:assert/strict';
import test from 'node:test';
import { SFX_NEGATIVE_MAX, sfxNegativeWording } from './sfx-prompt.ts';

/* 正向描述的提示词不该被劝：这是面板那一行不出现的常态 */
test('a positive-only prompt reports nothing', () => {
  assert.deepEqual(sfxNegativeWording('雨打在铁皮屋顶上，远处偶尔有狗叫，窗框被风吹得轻响。'), []);
  assert.deepEqual(sfxNegativeWording(''), []);
  assert.deepEqual(sfxNegativeWording(undefined as unknown as string), []);
});

/* B-20 现场那句话：写了「不要音乐和人声」，出来是音乐和人声 */
test('the wording that failed in the field is reported', () => {
  const said = sfxNegativeWording('一段安静的街道环境音，不要音乐和人声。');
  assert.ok(said.includes('不要'), `expected 不要, got ${JSON.stringify(said)}`);
});

test('whole-word Chinese negations are caught, single 无 is not', () => {
  assert.ok(sfxNegativeWording('无人声').includes('无人声'));
  assert.ok(sfxNegativeWording('不要配乐').includes('不要'));
  assert.ok(sfxNegativeWording('别加鼓').includes('别加'));
  /* 「无法」「无论」不是否定旋钮，不能误伤 */
  assert.deepEqual(sfxNegativeWording('雨声无法预测地忽大忽小，无论在屋里还是屋外。'), []);
});

test('English negations are caught, case-insensitively', () => {
  const said = sfxNegativeWording('Rain on a tin roof. No Music, without vocals.');
  assert.ok(said.includes('No Music'), JSON.stringify(said));
  assert.ok(said.includes('without vocals'), JSON.stringify(said));
  assert.deepEqual(sfxNegativeWording('Rain on a tin roof, a dog barking far away.'), []);
});

test('the list is de-duplicated and capped', () => {
  const said = sfxNegativeWording('不要音乐，不要人声，不要配乐，不要鼓，不要掌声，不含歌声');
  assert.ok(said.length <= SFX_NEGATIVE_MAX, JSON.stringify(said));
  assert.equal(new Set(said).size, said.length);
  assert.equal(said.filter((one) => one === '不要').length, 1);
});
