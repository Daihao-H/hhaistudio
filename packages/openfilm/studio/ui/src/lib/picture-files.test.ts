import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesPicture } from './picture-files.ts';

test('a page, its styles and code, or a clip\'s own media changes the picture; notes, scripts and other media do not', () => {
  const used = new Set(['assets/video/a.mp4']);
  assert.equal(changesPicture(['mg/title.html'], used), true);
  assert.equal(changesPicture(['shared/style.css', 'notes.md'], used), true);
  assert.equal(changesPicture(['data/points.json'], used), true);
  assert.equal(changesPicture(['assets/video/a.mp4'], used), true);
  assert.equal(changesPicture(['assets/video/b.mp4'], used), false);
  assert.equal(changesPicture(['script.md', 'tools/make_voice.py', 'render.log', 'run.sh'], used), false);
  assert.equal(changesPicture(undefined, used), true);
});

test('the desktop app saving its own project file is not a change to the picture', () => {
  const used = new Set(['assets/video/a.mp4']);
  for (const path of ['Project.hgc', 'Project.hgc-journal', 'Project.hgc-wal', 'Project.hgc-shm']) {
    assert.equal(changesPicture([path], used), false, path);
  }
  assert.equal(changesPicture(['Project.hgc', 'mg/title.html'], used), true, 'a page in the same write still counts');
});
