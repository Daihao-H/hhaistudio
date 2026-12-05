import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getKeyframeSelection, setKeyframeSelection } from './keyframe-selection.ts';

test('the shared keyframe selection is scoped by clip location and keeps the picked point', () => {
  setKeyframeSelection(null);
  assert.equal(getKeyframeSelection(), null);
  setKeyframeSelection({ loc: 'film.html#0.0', clipId: 'a', key: 'scale', at: 1.25 });
  assert.deepEqual(getKeyframeSelection(), { loc: 'film.html#0.0', clipId: 'a', key: 'scale', at: 1.25 });
  setKeyframeSelection({ loc: 'film.html#0.0', clipId: 'a', key: 'scale', at: 1.25 });
  assert.equal(getKeyframeSelection()?.at, 1.25);
  setKeyframeSelection({ loc: 'film.html#0.1', clipId: 'b', key: 'gainDb' });
  assert.equal(getKeyframeSelection()?.clipId, 'b');
  setKeyframeSelection(null);
  assert.equal(getKeyframeSelection(), null);
});
