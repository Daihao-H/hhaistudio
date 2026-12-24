// The export's mouth on the graphic scene (M5): a scene that does not fit the document refuses the export before
// anything is exported, and the refusal says which clip, which property, how big it is, what the document takes and
// what to do about it — so the person can go and change it and export again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml, readFilmFile } from '../../src/film-doc.mjs';
import { GRAPHIC_SCENE_ATTR, GRAPHIC_SCENE_LIMITS } from '../../src/graphic-scene.mjs';
import { createExports, ExportError, sceneAttrsFor } from './exports.mjs';

/** A scene's text: one layer per picture, and the order they are painted in. */
const scene = (pictures, paint) => JSON.stringify({
  version: 2,
  modelVersion: 1,
  layers: pictures.map((picture) => ({ id: picture.at, picture })),
  ...(paint ? { paint } : {}),
});

/** A project with a film of one track and the page it plays. */
const projectWith = (clips) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-scene-'));
  writeFileSync(join(root, 'page.html'), '<!doctype html><body style="margin:0"></body>');
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  return root;
};

const project = (root) => ({ id: 'scene', name: 'Scene', path: root });
/** The exports of a project with no subtitles: they fail at once, and nothing is drawn. */
const queue = () => createExports({ captions: async () => ({ cues: [], style: {} }) });
/** What an export that is refused says. @param {() => unknown} ask */
const refusedBy = (ask) => {
  try { ask(); } catch (e) { return e; }
  return null;
};

/** A page clip carrying a scene that fits the document. */
const fits = (id = 'title') => ({
  id, src: 'page.html', time: [0, 1],
  attrs: { [GRAPHIC_SCENE_ATTR]: scene([{ at: '#a', style: { color: '#fff' } }], [{ layer: 0 }]) },
});
/** A page clip carrying a scene whose style value is one character too long. */
const tooLong = (id = 'title') => ({
  id, src: 'page.html', time: [0, 1],
  attrs: { [GRAPHIC_SCENE_ATTR]: scene([{ at: '#a', style: { maskImage: 'x'.repeat(GRAPHIC_SCENE_LIMITS.styleValue + 1) } }], [{ layer: 0 }]) },
});
/** A page clip carrying a scene that does not say in which order it is painted. */
const noPaint = (id = 'title') => ({
  id, src: 'page.html', time: [0, 1],
  attrs: { [GRAPHIC_SCENE_ATTR]: scene([{ at: '#a', style: { color: '#fff' } }]) },
});

/** An export asked for starts at once (`start` runs the queue), so it is already running when the call returns;
    what matters here is that the scene check did not refuse it. @param {string} status */
const started = (status) => ['waiting', 'running'].includes(status);

test('a film without a graphic scene is exported as it was: the new check does not block it', async () => {
  const root = projectWith([{ id: 'title', src: 'page.html', time: [0, 1] }]);
  const exports = queue();
  try {
    const job = exports.start(project(root), { kind: 'subtitles' }, { folder: root });
    assert.ok(started(job.status), `the export is queued or already started: ${job.status}`);
    assert.equal(exports.list('scene').length, 1, 'the export is queued');
  } finally {
    await exports.stopAll();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a film whose graphic scene fits the document is exported as it was: the new check does not block it', async () => {
  const root = projectWith([fits()]);
  const exports = queue();
  try {
    const job = exports.start(project(root), { kind: 'subtitles' }, { folder: root });
    assert.ok(started(job.status), `the export is queued or already started: ${job.status}`);
    assert.equal(exports.list('scene').length, 1, 'the export is queued');
  } finally {
    await exports.stopAll();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a scene that does not fit the document refuses the export, and says which clip, what, how big and what to do', () => {
  const root = projectWith([tooLong()]);
  const exports = queue();
  try {
    /* the gate refuses such a scene, so the film does not read at all: the export's check is not dead code — it
       reads the file's own clips, and it names the clip the gate could not */
    assert.equal(readFilmFile(readFileSync(join(root, 'film.html'), 'utf8')).value, null, 'the film does not read');
    const error = refusedBy(() => exports.start(project(root), { kind: 'subtitles' }, { folder: root }));
    assert.ok(error instanceof ExportError, `the export is refused: ${error}`);
    assert.match(error.message, /clip "title"/, 'the clip is named');
    assert.match(error.message, /film\.html:\d+/, 'the place in the file is named');
    assert.match(error.message, /data-graphic-scene/, 'the gate\'s own line is said');
    assert.match(error.message, /layers\[0\]/, 'the layer is named');
    assert.match(error.message, /maskImage/, 'the property is named');
    assert.match(error.message, /16385 characters/, 'how big it is');
    assert.match(error.message, /16384 characters/, 'what the document takes');
    assert.match(error.message, /shorten/, 'what to do about it');
    assert.deepEqual(exports.list('scene'), [], 'nothing was queued: the export is refused, not warned about');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a scene that does not say in which order it is painted refuses the export as well', () => {
  const root = projectWith([noPaint()]);
  const exports = queue();
  try {
    const error = refusedBy(() => exports.start(project(root), { kind: 'subtitles' }, { folder: root }));
    assert.ok(error instanceof ExportError, `the export is refused: ${error}`);
    assert.match(error.message, /clip "title"/);
    assert.match(error.message, /paint/);
    assert.deepEqual(exports.list('scene'), [], 'nothing was queued');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('several exports asked at once are refused as well: none of them is queued', () => {
  const root = projectWith([tooLong()]);
  const exports = queue();
  try {
    const error = refusedBy(() => exports.startAll(project(root), { jobs: [{ kind: 'subtitles' }, { kind: 'poster', at: 0.1 }] }));
    assert.ok(error instanceof ExportError, `the exports are refused: ${error}`);
    assert.match(error.message, /clip "title"/);
    assert.match(error.message, /maskImage/);
    assert.deepEqual(exports.list('scene'), [], 'none of them was queued');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a film that cannot be read is not a new way to fail: the export says what is wrong with it', async () => {
  const root = projectWith([fits()]);
  const exports = queue();
  try {
    /* a film that reads as nothing: the export's own path says so, and the new check keeps quiet */
    writeFileSync(join(root, 'film.html'), '<!doctype html><html><body><p>not a film</p></body></html>');
    const job = exports.start(project(root), { kind: 'subtitles' }, { folder: root });
    assert.ok(started(job.status), `the new check did not refuse it: ${job.status}`);
  } finally {
    await exports.stopAll();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a list the export builds itself gets the scene\'s order re-pointed at it', () => {
  /* the export gives a clip lists of its own (a fade put first, a fade left out): the scene's `keep` items count in
     the list the document holds, so they are re-pointed at the list the clip is given — never at another entry */
  const picture = { at: '#a', style: { color: '#fff' } };
  const kept = { at: '#hand', text: 'made by hand' };
  const paintOf = (attrs) => JSON.parse(attrs[GRAPHIC_SCENE_ATTR]).paint;
  /* the document: the clip's own entry, then the entry the scene keeps */
  const clip = {
    id: 'title', overrides: [{ fade: [0.2, 0.2] }, kept],
    attrs: { [GRAPHIC_SCENE_ATTR]: scene([picture], [{ layer: 0 }, { keep: 1 }]) },
  };
  /* the same list with a fade of its own in front: nothing moves */
  assert.deepEqual(paintOf(sceneAttrsFor(clip, [{ fade: [0.5, 0] }, kept])), [{ layer: 0 }, { keep: 1 }]);
  /* the fade left out (the head and tail of a source film): the kept entry is the first */
  assert.deepEqual(paintOf(sceneAttrsFor(clip, [kept])), [{ layer: 0 }, { keep: 0 }]);
  /* a document without a fade, given one: the kept entry moves by one */
  const noFade = {
    id: 'title', overrides: [kept],
    attrs: { [GRAPHIC_SCENE_ATTR]: scene([picture], [{ layer: 0 }, { keep: 0 }]) },
  };
  assert.deepEqual(paintOf(sceneAttrsFor(noFade, [{ fade: [0, 0] }, kept])), [{ layer: 0 }, { keep: 1 }]);
  /* the clip's own entry paints nothing: a list that has none needs no place for it */
  const withOwn = { ...clip, attrs: { [GRAPHIC_SCENE_ATTR]: scene([picture], [{ layer: 0 }, { keep: 0 }, { keep: 1 }]) } };
  assert.deepEqual(paintOf(sceneAttrsFor(withOwn, [kept])), [{ layer: 0 }, { keep: 0 }]);
  /* an entry the new list does not hold stops the export: another entry is not painted in its place */
  assert.throws(() => sceneAttrsFor(clip, [{ fade: [0, 0] }]), ExportError);
});
