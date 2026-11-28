// @ts-check
/**
 * The rules the weight scanner follows (studio/server/sfx-weights.mjs): how deep it looks, which extensions it takes, the
 * folders it leaves alone, and which family a path is a weight of. Made in a folder of its own, so no computer's own
 * weights are needed (and `F:\` is nowhere in here).
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { familyOf, scanLibrary, scanWeights } from '../studio/server/sfx-weights.mjs';

/** A folder holding the files named, each with a byte in it; the folder is the caller's to remove. @param {string[]} files */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'sfx-weights-'));
  for (const rel of files) {
    const at = join(root, rel);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, 'w');
  }
  return root;
}

/** `d1/d2/…` as deep as asked. @param {number} n */
const deep = (n) => Array.from({ length: n }, (_, i) => `d${i + 1}`).join('/');

test('scanWeights looks 8 folders deep, and no deeper', () => {
  const root = tree(['top.gguf', `${deep(8)}/eight.gguf`, `${deep(9)}/nine.gguf`]);
  try {
    const found = scanWeights(root).map((w) => w.path);
    assert.ok(found.includes('top.gguf'), 'a weight in the root itself');
    assert.ok(found.includes(`${deep(8)}/eight.gguf`), 'a weight 8 folders down');
    assert.ok(!found.some((p) => p.endsWith('nine.gguf')), 'a weight 9 folders down is out of reach');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('scanWeights takes .gguf in any case, and says where each is relative to the root, with /', () => {
  const root = tree(['Loud Set/SHOUT.GGUF', 'quiet.gguf']);
  try {
    const found = scanWeights(root);
    assert.deepEqual(found.map((w) => w.path), ['Loud Set/SHOUT.GGUF', 'quiet.gguf']);
    assert.ok(found.every((w) => w.bytes === 1));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('scanWeights leaves hidden folders, node_modules and the rest of the usual junk alone', () => {
  const root = tree(['.hidden/h.gguf', 'node_modules/n.gguf', '__pycache__/p.gguf', '.git/g.gguf', 'weights/here.gguf']);
  try {
    assert.deepEqual(scanWeights(root).map((w) => w.path), ['weights/here.gguf']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a service install (VoiceLab, IndexTTS 2) is not a folder of weights', () => {
  const root = tree([
    'BreezeTTS2_V3/python/python.exe',
    'BreezeTTS2_V3/app/server/app.py',
    'BreezeTTS2_V3/app/weights/breeze-tts-2/model.safetensors',
    'IndexTTS2.0_v4/server.py',
    'IndexTTS2.0_v4/start_server.bat',
    'IndexTTS2.0_v4/checkpoints/gpt.pth',
    'IndexTTS2.0_v4/checkpoints/s2mel.pth',
    'weights/moss-tts-nano-100m-q8_0.gguf',
  ]);
  try {
    /* both are whole services, so neither is descended into; the plain folder of weights still is */
    assert.deepEqual(scanWeights(root).map((w) => w.path), ['weights/moss-tts-nano-100m-q8_0.gguf']);
    assert.deepEqual(scanLibrary(root).map((w) => w.path), ['weights/moss-tts-nano-100m-q8_0.gguf']);
    assert.ok(scanLibrary(root).every((w) => w.family === 'moss_tts_nano'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('scanWeights of a folder that is not there is nothing, not an error', () => {
  assert.deepEqual(scanWeights(join(tmpdir(), 'sfx-weights-none-such-folder')), []);
});

test('scanLibrary takes the six kinds of model file, and nothing else', () => {
  const names = ['a.gguf', 'b.pth', 'c.ckpt', 'd.pt', 'e.safetensors', 'f.onnx'];
  const root = tree([...names, 'notes.txt', 'readme.md', 'weights.json']);
  try {
    assert.deepEqual(scanLibrary(root).map((w) => w.path), names);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('familyOf reads the family from a path, first needle to match winning', () => {
  assert.equal(familyOf('HunyuanVideo-Foley/xl/hunyuanvideo_foley_xl.pth'), 'hunyuan_foley');
  assert.equal(familyOf('ThinkSound/light/thinksound_light.ckpt'), 'thinksound');
  assert.equal(familyOf('SongGeneration/base/model.pt'), 'songgeneration');
  assert.equal(familyOf('song_generation/base/model.pt'), 'songgeneration');
  assert.equal(familyOf('SongGen/base/model.pt'), 'songgeneration');
  assert.equal(familyOf('ControlFoley-GGUF/controlfoley-large-44k-q8_0.gguf'), 'controlfoley');
  assert.equal(familyOf('ACE-Step1.5-GGUF/turbo/ace-step-1.5-turbo-q8_0.gguf'), 'ace_step');
  assert.equal(familyOf('acestep/ace_step-q8_0.gguf'), 'ace_step');
  assert.equal(familyOf('StableAudio-GGUF/stable-audio-3-small-sfx-q8_0.gguf'), 'stable_audio');
  assert.equal(familyOf('stable_audio/stable-audio-3-small-sfx-q8_0.gguf'), 'stable_audio');
  assert.equal(familyOf('Yue2-3B-GGUF/yue2-3b-q8_0.gguf'), 'yue2');
  assert.equal(familyOf('somewhere/else/model.gguf'), 'unknown');
  /* read through the folder that holds it, and in any case */
  const root = tree(['ACE-Step1.5-GGUF/turbo/Ace-Step-1.5-Turbo-Q8_0.GGUF']);
  try {
    assert.deepEqual(scanWeights(root).map((w) => [w.path, w.family]), [['ACE-Step1.5-GGUF/turbo/Ace-Step-1.5-Turbo-Q8_0.GGUF', 'ace_step']]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the family Studio offers first (MOSS-TTS-Nano) is found, under any spelling', () => {
  /* the shapes a download actually leaves on disk: the repackaged folder, and the bare file name */
  assert.equal(familyOf('moss-tts-nano-100m-q8_0.gguf'), 'moss_tts_nano');
  assert.equal(familyOf('MOSS-TTS-Nano-100M-GGUF/moss-tts-nano-100m-q8_0.gguf'), 'moss_tts_nano');
  assert.equal(familyOf('models/moss_tts_nano/x.gguf'), 'moss_tts_nano');
  assert.equal(familyOf('moss_tts/moss.gguf'), 'moss_tts_nano');
  assert.equal(familyOf('MOSS-TTS-Nano-100M-GGUF/x.gguf'), 'moss_tts_nano');
  /* its relatives are not the nano model: running v15's weights as nano would be the wrong model */
  assert.equal(familyOf('moss_tts_v15/x.gguf'), 'moss_tts_v15');
  assert.equal(familyOf('moss_tts_local/x.gguf'), 'moss_tts_local');
  /* MOSS-Image's ComfyUI weights are pictures: they must never be offered as a voice (its roots have no audio_tokenizer) */
  assert.equal(familyOf('diffusion_models/moss_image_sft_int8_convrot.safetensors'), 'moss_image');
});

test('the families that changed name are found under the name the engine actually knows', () => {
  /* the engine's loader is `cosyvoice3`, not `cosyvoice` */
  assert.equal(familyOf('CosyVoice3-GGUF/cosyvoice3-q8_0.gguf'), 'cosyvoice3');
  assert.equal(familyOf('Fun-CosyVoice3/x.gguf'), 'cosyvoice3');
  /* and `fish_audio`, not `fish_speech` */
  assert.equal(familyOf('fish_audio/x.gguf'), 'fish_audio');
  assert.equal(familyOf('Fish-Audio-S2-Pro/x.gguf'), 'fish_audio');
  assert.equal(familyOf('fish_speech/x.gguf'), 'fish_audio');
  /* voxcpm: Apache-2.0, and the numbered loader is the family */
  assert.equal(familyOf('voxcpm1-q8_0.gguf'), 'voxcpm1');
  assert.equal(familyOf('voxcpm2-q8_0.gguf'), 'voxcpm2');
  assert.equal(familyOf('VoxCPM-GGUF/x.gguf'), 'voxcpm2');
  /* the voice-conversion fallback is recognised, as the vc family it is */
  assert.equal(familyOf('tone_color_vc/x.gguf'), 'tone_color_vc');
});

test('the families that are not cleared for use are still recognised, never "unknown"', () => {
  /* knowing what a file is beats telling a person their own weights are unrecognisable */
  for (const [path, family] of [
    ['voxtral-tts-q8_0.gguf', 'voxtral_tts'],
    ['higgs_audio_tts/x.gguf', 'higgs_audio_tts'],
    ['Higgs-Audio-TTS/x.gguf', 'higgs_audio_tts'],
    ['breeze_tts/x.gguf', 'breeze_tts'],
    ['zipvoice/x.gguf', 'zipvoice'],
    ['vevo2/x.gguf', 'vevo2'],
  ]) assert.equal(familyOf(path), family, path);
  /* what nothing says is still unknown */
  assert.equal(familyOf('somebody-elses-model/x.gguf'), 'unknown');
});
