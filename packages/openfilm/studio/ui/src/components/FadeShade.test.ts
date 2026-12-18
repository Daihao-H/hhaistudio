/**
 * A fade is drawn on the clip itself, not only in the film.
 *
 * The preview already fades the picture (src/timeline.mjs `fadeAt`), but the timeline showed a faded clip exactly
 * like a hard one: the two ends looked the same until the film was played. Each faded end now carries a shade —
 * a wedge that reaches as far as the fade does, on the clip's own edges, under the handles.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const timeline = readFileSync(new URL('./Timeline.tsx', import.meta.url), 'utf8');

test('each faded end of a clip is shaded as far as the fade reaches', () => {
  /* one shade, both edges, drawn inside the clip so a long fade cannot paint over its neighbours */
  assert.match(timeline, /data-fade-shade=""/, 'the shade is a mark of its own');
  assert.match(timeline, /data-fade-shade-edge="in"/);
  assert.match(timeline, /data-fade-shade-edge="out"/);
  assert.match(timeline, /width: Math\.max\(1, Math\.round\(fade\[0\] \* pxPerMs\)\)/, 'the in edge is as wide as its fade');
  assert.match(timeline, /width: Math\.max\(1, Math\.round\(fade\[1\] \* pxPerMs\)\)/, 'the out edge is as wide as its fade');
  /* a clip with no fade is not shaded at all */
  assert.match(timeline, /fade\[0\] > 0 \? \(/);
  assert.match(timeline, /fade\[1\] > 0 \? \(/);
});

test('the shade never eats a press: the handles and the clip keep their own gestures', () => {
  assert.match(timeline, /className="pointer-events-none absolute inset-0 z-\[4\]/, 'the shade is inert');
});
