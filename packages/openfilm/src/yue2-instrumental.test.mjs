// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import { PLANNING_LYRICS, instrumentalScore, instrumentalStyle } from './yue2-instrumental.mjs';

test('the style says instrumental and refuses singing, once', () => {
  const said = instrumentalStyle('轻快的电子氛围，干净的鼓点');
  assert.match(said, /^Instrumental, /);
  assert.match(said, /no vocals/);
  assert.match(said, /no singing/);
  assert.match(said, /no choir/);
  assert.match(said, /no spoken words/);
  /* 再说一次不会长出第二份 */
  assert.equal(instrumentalStyle(said), said);
  /* 已经以 instrumental 开头的也不重复前缀 */
  assert.match(instrumentalStyle('Instrumental, solo piano, no vocals, no singing, no choir, no spoken words.'), /^Instrumental, solo piano/);
});

test('the vocal melody moves into Ins and the vocal part becomes rests', () => {
  const planned = [
    'X:1', 'T:', 'M:4/4', 'L:1/16', 'Q:1/4=96',
    'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"',
    'V: Ins clef=treble name="Ins Melody" snm="Inst."',
    'K:Dm', '% verse',
    'V: Vocal', '"Dm7"d4a2d2"C"a2g2a4|"Bbmaj7"z16|',
    'V: Ins', 'Z|d2d2z2d2z2d2z2d2|',
    '',
  ].join('\n');
  const { abc, movedBars } = instrumentalScore(planned);
  /** @param {string} voice */
  const lineOf = (voice) => {
    const lines = abc.split('\n');
    const at = lines.findIndex((line) => line === `V: ${voice}`);
    return lines.slice(at + 1).find((line) => line.trim()) ?? '';
  };
  const vocalLine = lineOf('Vocal');
  const insLine = lineOf('Ins');
  /* 和弦留在原处，音符全变成等长休止 */
  assert.match(vocalLine, /"Dm7"z4z2z2"C"z2z2z4/);
  /* 去掉引号里的和弦名之后，Vocal 这一行不再有音高 */
  assert.doesNotMatch(vocalLine.replace(/"(?:[^"\\]|\\.)*"/g, ''), /[A-Ga-g]/);
  /* 原来全休止的 Ins 小节接过了旋律；自己已有主题的小节不动 */
  assert.match(insLine, /d4a2d2a2g2a4/);
  assert.match(insLine, /d2d2z2d2z2d2z2d2/);
  assert.equal(movedBars, 1);
});

test('an empty plan is refused instead of sending the engine a blank score', () => {
  assert.throws(() => instrumentalScore(''), /没有给出谱面/);
});

test('the planning lyrics are only section tags, never words to sing', () => {
  assert.match(PLANNING_LYRICS, /\[Intro\]/);
  assert.match(PLANNING_LYRICS, /\[Chorus\]/);
  assert.doesNotMatch(PLANNING_LYRICS, /[\u4e00-\u9fff]/);
});
