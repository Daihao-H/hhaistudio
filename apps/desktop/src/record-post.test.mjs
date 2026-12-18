import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DENOISE_CHAIN, escapeDrawText, filterPath, postArgs, probeHasAudio, probeHasAudioText, videoHeight, videoHeightText, watermarkFilter } from './record-post.mjs';

test('两个开关都关：不跑 ffmpeg（返回 null，不是空 argv）', () => {
  assert.equal(postArgs({ input: 'in.mp4', output: 'out.mp4' }), null);
  assert.equal(postArgs({ input: 'in.mp4', output: 'out.mp4', denoise: false, watermark: null, audio: true }), null);
});

test('只降噪：视频流不重编码（copy），音频走降噪链并转 aac', () => {
  const args = postArgs({ input: 'raw.mp4', output: 'raw.post.mp4', denoise: true, audio: true });
  assert.ok(args);
  assert.deepEqual(args.slice(0, 6), ['-y', '-hide_banner', '-loglevel', 'error', '-i', 'raw.mp4']);
  assert.equal(args[args.indexOf('-c:v') + 1], 'copy');
  assert.equal(args[args.indexOf('-af') + 1], DENOISE_CHAIN);
  assert.equal(args[args.indexOf('-c:a') + 1], 'aac');
  assert.equal(args.at(-1), 'raw.post.mp4');
});

test('只有水印：视频重编码一次，音频原样 copy', () => {
  const args = postArgs({
    input: 'raw.mp4', output: 'raw.post.mp4', audio: true,
    watermark: { text: 'HHAIStudio', fontFile: 'C:\\Windows\\Fonts\\msyh.ttc', height: 1080 },
  });
  assert.ok(args);
  assert.equal(args[args.indexOf('-c:v') + 1], 'libx264');
  assert.ok(String(args[args.indexOf('-vf') + 1]).startsWith('drawtext='));
  assert.equal(args[args.indexOf('-c:a') + 1], 'copy');
  assert.ok(!args.includes('-af'));
});

test('没有声音的录制不带 -af：不让过滤器指向不存在的流', () => {
  const args = postArgs({ input: 'silent.mp4', output: 'silent.post.mp4', denoise: true, audio: false });
  assert.ok(args);
  assert.ok(!args.includes('-af'), 'no -af without an audio stream');
  assert.equal(args[args.indexOf('-an')], '-an');
});

test('水印文字与路径都按 filtergraph 的规矩转义', () => {
  assert.equal(escapeDrawText("a:b'c\\d%"), "a\\:b\\'c\\\\d\\%");
  assert.equal(filterPath('C:\\Windows\\Fonts\\msyh.ttc'), "'C\\:/Windows/Fonts/msyh.ttc'");
  const filter = watermarkFilter({ text: 'A:B', fontFile: 'C:\\Windows\\Fonts\\msyh.ttc', height: 1080 });
  assert.ok(filter.includes("text='A\\:B'"), filter);
  assert.ok(filter.includes("fontfile='C\\:/Windows/Fonts/msyh.ttc'"), filter);
  assert.ok(filter.includes('fontsize=34'), filter);
  /* 4K 字号翻倍，小画面不缩到看不见 */
  assert.ok(watermarkFilter({ text: 'x', fontFile: 'f.ttc', height: 2160 }).includes('fontsize=68'));
  assert.ok(watermarkFilter({ text: 'x', fontFile: 'f.ttc', height: 240 }).includes('fontsize=14'));
});

test('ffprobe 的答案：有 audio 流才算有声音，读不懂当没有', () => {
  assert.equal(probeHasAudio({ streams: [{ codec_type: 'video' }, { codec_type: 'audio' }] }), true);
  assert.equal(probeHasAudio({ streams: [{ codec_type: 'video' }] }), false);
  assert.equal(probeHasAudio(null), false);
  assert.equal(probeHasAudioText('{"streams":[{"codec_type":"audio"}]}'), true);
  assert.equal(probeHasAudioText('not json'), false);
  assert.equal(probeHasAudioText(''), false);
});

test('ffprobe 的答案：画面高度拿来定水印字号，读不到给 null', () => {
  assert.equal(videoHeight({ streams: [{ codec_type: 'video', height: 1440 }] }), 1440);
  assert.equal(videoHeight({ streams: [{ codec_type: 'audio' }] }), null);
  assert.equal(videoHeight(null), null);
  assert.equal(videoHeightText('{"streams":[{"codec_type":"video","height":1080}]}'), 1080);
  assert.equal(videoHeightText('nope'), null);
});
