import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* 字幕默认填进时间轴（2026-12-18）：识别完一个片段的声音之后，字幕自己成为字幕轨上的一句一句，不必再去素材库
   点一次「新建字幕」。这里钉住这件事发生在转写成功之后、走的是同一条生成字幕的路，且是一个撤销步骤。 */

const view = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');

test('a finished transcription fills the captions into the timeline', () => {
  const at = view.indexOf('const r = await subs.transcribe([block.src], ctrl.signal, taskId);');
  assert.ok(at > 0, 'the disc\'s subtitle sector still transcribes one clip');
  const after = view.slice(at, at + 900);
  assert.match(after, /captionsFromSpeech\(null\)/, 'the words become captions on the timeline');
  assert.match(after, /captionsFilled/, 'and it says so');
  assert.match(after, /r\.ok && !ctrl\.signal\.aborted/, 'only when the transcription went through');
});

test('the captions made from speech are the one path the library\'s New captions uses', () => {
  assert.equal(view.match(/await captionsFromSpeech\(null\)/g)?.length, 2, 'both entries fill the timeline the same way');
  assert.match(view, /const captionsFromSpeech = React\.useCallback/, 'one maker, not a second one');
});

test('every language has the words for it', () => {
  for (const locale of ['zh-CN', 'en', 'ja', 'ko', 'es']) {
    const text = readFileSync(new URL(`../i18n/${locale}.ts`, import.meta.url), 'utf8');
    assert.match(text, /captionsFilled: /, `${locale} says it in its own words`);
  }
});
