// @ts-check
/**
 * The parts of the Mozart AI provider that decide what is asked, without a network or an account: which model a run
 * uses, what a song is asked for with, and whether it sings. `node --test` runs it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickModel, songPrompt, takeName, vocalKind } from './mozartai.mjs';

const LIST = [{ id: 'hans-2-cover' }, { id: 'hans-2' }];

test('the model asked for is used while the service offers it', () => {
  assert.equal(pickModel(LIST, 'hans-2'), 'hans-2');
  assert.equal(pickModel(LIST, 'hans-2-cover'), 'hans-2-cover');
});

test('a model the service does not offer falls back to its first', () => {
  assert.equal(pickModel(LIST, 'mozart-inpaint-1'), 'hans-2-cover');
  assert.equal(pickModel(LIST, undefined), 'hans-2-cover');
});

test('no models at all falls back to Hans 2.0', () => {
  assert.equal(pickModel([], undefined), 'hans-2');
  assert.equal(pickModel([], 'anything'), 'hans-2');
});

test('the style is part of the prompt', () => {
  assert.equal(songPrompt('a calm piano piece', ''), 'a calm piano piece');
  assert.equal(songPrompt('a calm piano piece', 'jazz'), 'a calm piano piece (jazz)');
});

test('both takes of a request get a name of their own', () => {
  assert.equal(takeName('intro', 0), 'intro');
  assert.equal(takeName('intro', 1), 'intro_2');
  assert.equal(takeName('intro', 2), 'intro_3');
  /* a name that came with an extension is kept as the first take and numbered after that */
  assert.equal(takeName('intro.mp3', 0), 'intro.mp3');
  assert.equal(takeName('intro.mp3', 1), 'intro_2');
});

test('a song asks for words, none, or neither', () => {
  assert.equal(vocalKind('', false), 'written');
  assert.equal(vocalKind('la la', false), 'sung');
  assert.equal(vocalKind('', true), 'instrumental');
});

test('words and instrumental together are refused', () => {
  assert.throws(() => vocalKind('la la', true), /cannot both be given/);
});
