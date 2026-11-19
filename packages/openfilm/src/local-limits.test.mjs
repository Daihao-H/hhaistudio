// @ts-check
/**
 * How long a local run may take: the cold figure the first time a model loads here, the hot one after; Breeze never
 * below its own 900 s; and what counts as "loaded".
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BREEZE_FLOOR, COLD_LIMIT, HOT_LIMIT, isLoaded, limitFor, limitForModel, loadedKey } from './local-limits.mjs';

test('a cold run is allowed longer than a hot one, for every verb', () => {
  for (const verb of ['tts', 'clon', 'sfx', 'music']) {
    assert.ok(COLD_LIMIT[verb] >= HOT_LIMIT[verb], `${verb}: cold ${COLD_LIMIT[verb]} >= hot ${HOT_LIMIT[verb]}`);
    assert.equal(limitFor(verb, true), COLD_LIMIT[verb]);
    assert.equal(limitFor(verb, false), HOT_LIMIT[verb]);
  }
});

test('cold music and sfx get 900 s; cold voice 600 s; hot anything 300 s', () => {
  assert.equal(limitFor('music', true), 900);
  assert.equal(limitFor('sfx', true), 900);
  assert.equal(limitFor('tts', true), 600);
  assert.equal(limitFor('clon', true), 600);
  assert.equal(limitFor('music', false), 300);
  assert.equal(limitFor('clon', false), 300);
});

test('Breeze keeps its 900 s floor even when the verb would be shorter', () => {
  assert.equal(limitForModel('tts', true, true), BREEZE_FLOOR);
  assert.equal(limitForModel('tts', false, true), BREEZE_FLOOR);
  assert.equal(limitForModel('tts', false, false), 300);
  assert.equal(limitForModel('clon', true, false), 600);
});

test('a model is known under the verb and its name; a nameless one as auto', () => {
  assert.equal(loadedKey('tts', 'index_tts2'), 'tts:index_tts2');
  assert.equal(loadedKey('sfx', ''), 'sfx:auto');
  assert.equal(loadedKey('music', '   '), 'music:auto');
});

test('only a positive time in prefs says a model has loaded here', () => {
  assert.equal(isLoaded({ 'tts:index_tts2': 1 }, 'tts:index_tts2'), true);
  assert.equal(isLoaded({}, 'tts:index_tts2'), false);
  assert.equal(isLoaded({ 'tts:index_tts2': 0 }, 'tts:index_tts2'), false);
  assert.equal(isLoaded({ 'tts:index_tts2': 'soon' }, 'tts:index_tts2'), false);
  assert.equal(isLoaded(null, 'tts:index_tts2'), false);
});
