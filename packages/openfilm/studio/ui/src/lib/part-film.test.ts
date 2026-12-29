/* `isPartFilm`: what counts as a compound clip's film, by the two names a film gives it (compound.mjs writes
   `parts/<name>/film.html`, a film inside a compound dates another `../../parts/<name>/film.html`). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPartFilm } from './part-film.ts';

test('the film of a compound clip, as the film around it names it', () => {
  assert.equal(isPartFilm('parts/compound/film.html'), true);
  assert.equal(isPartFilm('parts/compound-2/film.html'), true);
  assert.equal(isPartFilm('parts/compound/film.html#t=12.5,14'), true);
});

test('the film of a compound clip, as a film inside a compound names it', () => {
  assert.equal(isPartFilm('../../parts/compound/film.html'), true);
  assert.equal(isPartFilm('../../../parts/compound/film.html'), true);
});

test('a media file, a page of its own, or a name that only looks like one is not', () => {
  for (const src of ['assets/a.mp4', 'title.html', 'parts/compound/other.html', 'xparts/a/film.html',
    'parts/compound/deeper/film.html', 'https://example.com/parts/a/film.html', '', undefined, null]) {
    assert.equal(isPartFilm(src), false, String(src));
  }
});
