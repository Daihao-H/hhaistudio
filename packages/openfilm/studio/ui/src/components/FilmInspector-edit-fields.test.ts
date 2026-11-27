/** The two new override fields as the inspector writes them: same next-Overrides path, same undo step. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextOverrides, normalizeAnim, type OverrideAnim } from '../lib/film-overrides.ts';

const target = { at: 'img.hero' };

test('an image source is written at the selector, replaced, and cleared through the undo path', () => {
  const first = nextOverrides(undefined, target, { src: 'assets/hero.png' });
  assert.deepEqual(first, [{ at: target.at, src: 'assets/hero.png' }]);

  const replaced = nextOverrides(first!, target, { src: 'https://example.com/hero.png' });
  assert.deepEqual(replaced, [{ at: target.at, src: 'https://example.com/hero.png' }]);

  assert.equal(nextOverrides(replaced!, target, { src: null }), null);
});

test('animation keys serialize to the fixed channel shape and sort by time', () => {
  const anim: OverrideAnim = {
    opacity: { keys: [[1, 0.4], [0, 0]], easing: 'easeInOut' },
    translate: { keys: [[2, [10, 20, 0]], [0, [0, 0, 0]]] },
  };
  assert.deepEqual(nextOverrides(undefined, target, { anim }), [{
    at: target.at,
    anim: {
      opacity: { keys: [[0, 0], [1, 0.4]], easing: 'easeInOut' },
      translate: { keys: [[0, [0, 0, 0]], [2, [10, 20, 0]]] },
    },
  }]);
});

test('clearing animation leaves text and style overrides alone', () => {
  const base = nextOverrides(undefined, target, {
    text: 'hello',
    style: { color: 'red' },
    anim: { rotate: { keys: [[0, 15], [1, 30]] } },
  });
  assert.deepEqual(nextOverrides(base!, target, { anim: null }), [
    { at: target.at, text: 'hello', style: { color: 'red' } },
  ]);
});

test('normalizeAnim drops unknown channels, bad keys and unknown easings', () => {
  assert.equal(normalizeAnim({ opacity: { keys: [] } }), undefined);
  /* film-doc takes two to sixty-four keys: a single key is held by the panel, never written */
  assert.equal(normalizeAnim({ opacity: { keys: [[0, 0.5]] } }), undefined);
  assert.deepEqual(
    normalizeAnim({
      opacity: { keys: [[1, 0.5], [0, 0]], easing: 'weird' },
      bogus: { keys: [[0, 1], [1, 2]] },
    } as unknown as OverrideAnim),
    { opacity: { keys: [[0, 0], [1, 0.5]] } },
  );
});
