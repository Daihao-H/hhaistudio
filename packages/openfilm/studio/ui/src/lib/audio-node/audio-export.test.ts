import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXPORT_FORMATS, EXPORT_LOUDNESS, EXPORT_RATES, exportExtension, exportFileName, exportFileNames,
} from './audio-export.ts';

test('export: the four containers, two rates and two loudness targets are the ones the popover offers', () => {
  assert.deepEqual([...EXPORT_FORMATS], ['wav24', 'wav16', 'mp3', 'flac']);
  assert.deepEqual([...EXPORT_RATES], [44100, 48000]);
  assert.deepEqual([...EXPORT_LOUDNESS], [-14, -16]);
});

test('export: both WAV choices write a .wav file; the others keep their own extension', () => {
  assert.equal(exportExtension('wav24'), 'wav');
  assert.equal(exportExtension('wav16'), 'wav');
  assert.equal(exportExtension('mp3'), 'mp3');
  assert.equal(exportExtension('flac'), 'flac');
});

test('export: one clip keeps its own name, with the extension it was asked for', () => {
  assert.equal(exportFileName('narration.mp3', 0, 1, 'wav24'), 'narration.wav');
  assert.equal(exportFileName('narration', 0, 1, 'flac'), 'narration.flac');
  assert.equal(exportFileName('a.b.c.mp3', 0, 1, 'mp3'), 'a.b.c.mp3', 'only the last extension is replaced');
});

test('export: several clips are numbered from one, so two of the same name do not write over each other', () => {
  assert.equal(exportFileName('clip.wav', 0, 3, 'wav16'), 'clip_1.wav');
  assert.equal(exportFileName('clip.wav', 1, 3, 'wav16'), 'clip_2.wav');
  assert.equal(exportFileName('clip.wav', 2, 3, 'wav16'), 'clip_3.wav');
  assert.deepEqual(exportFileNames(['a.wav', 'a.wav', 'b.wav'], 'flac'), ['a_1.flac', 'a_2.flac', 'b_3.flac']);
});

test('export: a name with nothing in it still gets a file name', () => {
  assert.equal(exportFileName('.wav', 0, 1, 'wav24'), 'audio.wav');
  assert.equal(exportFileName('   ', 0, 1, 'mp3'), 'audio.mp3');
  assert.equal(exportFileName('', 1, 2, 'mp3'), 'audio_2.mp3');
});
