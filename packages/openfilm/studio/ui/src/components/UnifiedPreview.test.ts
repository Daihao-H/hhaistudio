import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const project = read('./ProjectView.tsx');
const source = read('./SourcePreview.tsx');
const drawer = read('./library/LibraryDrawer.tsx');

test('the source monitor owns audition and the drawer owns one audio engine', () => {
  assert.equal(drawer.match(/usePlayer</g)?.length, 1);
  assert.doesNotMatch(drawer, /<MiniPlayer|<AudioArtwork|<AudioPreview /);
  assert.match(project, /<SourcePreview key=\{previewTarget.id\} audition=\{audition\}/);
  assert.match(source, /<AudioPreview player=\{player\} renderTransport=/);
  assert.equal(source.match(/<AudioPreview /g)?.length, 1);
});

test('project playback, canvas, stage fullscreen and hiding the drawer dismiss audition', () => {
  assert.ok(project.includes('if (playing || canvasOpen) dismissLibraryPreview.current()'));
  assert.ok(project.includes('if (fullscreen) dismissLibraryPreview.current()'));
  assert.ok(drawer.includes('if (!isShown) closePreview()'));
  assert.ok(drawer.includes('workbenchPlayer.close()'));
  assert.doesNotMatch(project, /peer-\[:not\(:empty\)\]:hidden/);
});
