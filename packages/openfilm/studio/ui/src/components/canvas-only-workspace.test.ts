import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const view = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
const menu = readFileSync(new URL('./ProjectLayoutMenu.tsx', import.meta.url), 'utf8');
const audio = readFileSync(new URL('./library/audio/AudioWorkbench.tsx', import.meta.url), 'utf8');

test('top bar has one 3-in-1 pill (主界面 / 画布 / 动效), no arrow back chains', () => {
  assert.match(view, /const TOP_BAR_PAGES: readonly WorkspacePage\[\] = \['canvas'\];/);
  /* 打开工程落在它自己上次那一页；不许再写死画布（那会把时间轴整块 hidden+inert） */
  assert.match(view, /useState<WorkspacePage>\(\(\) => readWorkspacePage\(projectId\)\)/, 'a project opens on the page it was left on');
  assert.doesNotMatch(view, /const page: WorkspacePage = 'canvas';/, 'opening another project must not force it onto the canvas');
  assert.doesNotMatch(view, /next = 'canvas';\s*\n\s*if \(next === 'canvas' && CANVAS_HIDDEN\)/, 'goPage must not swallow the explicit return to edit');
  assert.doesNotMatch(view, /<WorkspacePageTabs\b/, 'duplicate canvas pill tab removed from top bar');
  assert.match(view, /data-top-space\b/);
  assert.match(view, /data-top-space-btn=\{key\}/);
  for (const seg of ['main', 'canvas', 'motion']) assert.ok(view.includes(`['${seg}',`), seg + ' segment missing');
  assert.doesNotMatch(view, /data-back-home|data-canvas-back|data-back-edit|data-motion-back/, 'no ← back chains beside the 3-in-1 pill');
  assert.doesNotMatch(view, />返回主界面</, 'the hardcoded 返回主界面 label is gone');
  assert.match(view, /showPage\(lastEditorPage\.current !== 'canvas' \? lastEditorPage\.current : 'edit'\)/);
});

test('layout menu hides cross-page structures and other pages\' presets in onlyCanvas mode', () => {
  assert.match(menu, /onlyCanvas = false/);
  assert.match(menu, /\{!onlyCanvas \? <div className=\{styles\.structures\}/);
  assert.match(menu, /presetLayouts\.filter\(\(\{ layout \}\) => !onlyCanvas \|\| layout\.page === 'canvas'\)/);
});

test('tts shelf shows local voices and local tts results instead of the sfx library', () => {
  const start = audio.indexOf("{source === 'shelf' && domain === 'tts' ? (");
  const end = audio.indexOf(") : source === 'shelf' ? (", start);
  assert.ok(start > 0 && end > start, 'tts shelf branch exists');
  const block = audio.slice(start, end);
  assert.match(block, /data-tts-shelf/);
  assert.match(block, /<MyVoices /);
  assert.match(block, /<AudioResultList domain="tts"/);
  assert.doesNotMatch(block, /<SfxLibraryPanel/);
  /* music keeps the music library scope, never accidentally switched to sfx or hardcoded music for sfx */
  assert.match(audio, /scope=\{domain === 'music' \? 'music' : 'sfx'\}/);
});
