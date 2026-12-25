import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  audioClipJumpIntent, audioPageSeedAudioJumpIntent, contextVideoForAudioClip, dubScriptFromSegments,
  timelineSfxJumpIntent, workbenchPrefillTarget,
} from './audio-jump.ts';
import { originOf } from './seed-audio-request.ts';
import { emptyForms } from './seed-audio-panel-store.ts';
import { audioMetaAttrs, parseAudioMeta } from './audio-node-meta.ts';
import { audioMetaFor, withAudioMetaOps } from './audio-gen-place.ts';
import { workbenchAudioOrigin, seedAudioOriginOf, rememberAudioOrigin, recallAudioOrigin } from './audio-origin.ts';
import { applySeedAudioInitial, emptySeedAudioForm, seedAudioReady } from '../seed-audio.ts';
import type { Op } from '../../api.ts';

test('timeline 「AI 音效」 goes to the single sfx workbench, not a popup panel', () => {
  assert.deepEqual(timelineSfxJumpIntent(), { target: 'sfx' });
});

test('audio page 「AI 音频生成」 opens the single Seed Audio workbench on text mode', () => {
  assert.deepEqual(audioPageSeedAudioJumpIntent(), { target: 'seed-audio', seedMode: 'text' });
});

test('real originOf() records from the legacy panel round-trip through data-audio and prefill the right target', () => {
  const forms = emptyForms();
  forms.generate.prompt = '金属碰撞声';
  forms.tts.text = '你好世界';
  forms.tts.voiceId = 'voice-7';
  forms.dub.voiceId = 'voice-9';
  forms.dub.segments = [{ text: '重来一次', start: 0, end: 2.5 }, { text: '第二句', start: 2.7, end: 5.65 }];
  forms.music = { ...forms.music, genre: '轻快钢琴', mood: '温暖', bpm: 96, key: 'C major', structure: ['intro', 'chorus'] };

  /* write as clip ops, read back through the clip attribute parser — exactly what the timeline hands double-click */
  const roundTrip = (mode: Parameters<typeof originOf>[0]) => {
    const origin = originOf(mode, forms, 'doubao-seed-audio-1-5');
    const ops = withAudioMetaOps([{ op: 'insert', clip: { src: 'a.wav', attrs: { 'data-link': 'L1' } } } as unknown as Op], audioMetaFor('audio-test', origin));
    const clip = (ops[0] as Extract<Op, { op: 'insert' }>).clip!;
    assert.equal(clip.attrs?.['data-link'], 'L1');
    const meta = parseAudioMeta(clip.attrs);
    assert.ok(meta?.origin, 'origin survives data-audio serialization');
    return meta.origin!;
  };

  assert.deepEqual(audioClipJumpIntent(roundTrip('generate')), { target: 'sfx', prompt: '金属碰撞声' });
  assert.deepEqual(audioClipJumpIntent(roundTrip('tts')), { target: 'voice', prompt: '你好世界', voiceId: 'voice-7' });

  const music = audioClipJumpIntent(roundTrip('music'));
  assert.equal(music.target, 'music');
  assert.equal(music.prompt, '轻快钢琴, 温暖, C major, 96 BPM, intro / chorus');
  assert.deepEqual(workbenchPrefillTarget('music'), { modeId: 'generate', viaPanel: true });
  assert.deepEqual(workbenchPrefillTarget('tts'), { modeId: 'speak', viaPanel: false });

  /* legacy dub has NO top-level prompt: script comes from params.segments and context video makes the form submittable */
  const legacyDub = roundTrip('dub');
  assert.equal(legacyDub.prompt, undefined, 'proves the legacy fixture really has no prompt');
  const dubJump = audioClipJumpIntent(legacyDub, { videoPath: 'video/timeline-cut.mp4' });
  assert.deepEqual(dubJump, {
    target: 'seed-audio', seedMode: 'dub', prompt: '[0s:2.5s]“重来一次” [2.7s:5.65s]“第二句”', video: 'video/timeline-cut.mp4',
  });
  const applied = applySeedAudioInitial(emptySeedAudioForm(), { mode: 'dub', text: dubJump.prompt, video: dubJump.video, n: 1 });
  assert.equal(seedAudioReady('dub', applied.form, 'D:/film', true), true, 'dub prefill with context video passes seedAudioReady');

  assert.deepEqual(audioClipJumpIntent(null), { target: 'sfx' });
  assert.deepEqual(audioClipJumpIntent(undefined), { target: 'sfx' });
});

test('dub without any timeline video is honest about missing video rather than inventing one', () => {
  const forms = emptyForms();
  forms.dub.segments = [{ text: '只剩台词', start: 1, end: 3 }];
  const jump = audioClipJumpIntent(originOf('dub', forms, 'm'));
  assert.equal(jump.video, undefined);
  assert.equal(dubScriptFromSegments([{ text: 'ok' }]), 'ok');
  assert.equal(applySeedAudioInitial(emptySeedAudioForm(), { mode: 'dub', text: jump.prompt, n: 2 }).form.text, '[1s:3s]“只剩台词”');
  assert.equal(seedAudioReady('dub', { ...emptySeedAudioForm(), text: '只剩台词' }, 'D:/film', true), false);
});

test('new workbench and SeedAudioPanel origins round-trip back to their own fields and tabs', () => {
  const musicOrigin = workbenchAudioOrigin({ verb: 'music', model: 'ace_step', prompt: 'lofi, chill', body: { style: 'lofi, chill' } });
  assert.deepEqual(audioClipJumpIntent(musicOrigin), { target: 'music', prompt: 'lofi, chill' });

  const sfxOrigin = workbenchAudioOrigin({ verb: 'sfx', model: 'sfx-model', prompt: 'rain', body: { prompt: 'rain' } });
  assert.deepEqual(audioClipJumpIntent(sfxOrigin), { target: 'sfx', prompt: 'rain' });

  const seedForm = { ...emptySeedAudioForm(), text: '[0s:2s]“你好” @音频1', video: 'video/a.mp4', refAudio: ['assets/v1.wav'], speechRate: '5' };
  const seedJump = audioClipJumpIntent(seedAudioOriginOf('dub', seedForm));
  assert.deepEqual(seedJump, { target: 'seed-audio', seedMode: 'dub', prompt: seedForm.text, video: 'video/a.mp4', refAudio: ['assets/v1.wav'] });

  const trForm = { ...emptySeedAudioForm(), videoUrl: 'https://cdn.example.com/a.mp4', targetLanguage: 'en' };
  const trJump = audioClipJumpIntent(seedAudioOriginOf('translate', trForm));
  assert.deepEqual(trJump, { target: 'seed-audio', seedMode: 'translate', videoUrl: 'https://cdn.example.com/a.mp4', targetLanguage: 'en' });
  const trApplied = applySeedAudioInitial(emptySeedAudioForm(), { mode: 'translate', videoUrl: trJump.videoUrl, targetLanguage: trJump.targetLanguage, n: 3 });
  assert.equal(seedAudioReady('translate', trApplied.form, 'D:/film', true), true);

  rememberAudioOrigin('assets/audio/music-123.wav', musicOrigin);
  assert.equal(recallAudioOrigin('saved/generated/music-123.wav'), musicOrigin);
});

test('contextVideoForAudioClip prefers the video overlapping the audio clip and strips #t= trim fragments', () => {
  const tracks = [
    { blocks: [{ id: 'v1', kind: 'video', src: 'video/first.mp4#t=0,5', startMs: 0, endMs: 1000 }, { id: 'v2', kind: 'video', src: 'video/overlap.mp4#t=1,6', startMs: 2000, endMs: 6000 }] },
    { blocks: [{ id: 'a1', clipId: 'clip-a', kind: 'sfx', startMs: 2500, endMs: 4000 }] },
  ];
  assert.equal(contextVideoForAudioClip(tracks, 'clip-a'), 'video/overlap.mp4');
  assert.equal(contextVideoForAudioClip(tracks, 'missing'), 'video/first.mp4');
  assert.equal(contextVideoForAudioClip([], 'clip-a'), undefined);
});
