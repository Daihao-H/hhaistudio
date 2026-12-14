/**
 * 素材预览的自有控件（SPEC: 空白处点击才收回预览）: ProjectView 在 window 上用捕获阶段的 pointerdown 收回
 * 素材预览，白名单（`data-asset-preview-control` 等）里的元素自管自己的按下。音频预览的三处纯 div 根容器 —
 * 波形预览（AudioPreview）、迷你播放条（AudioList 的 MiniPlayer）、封面（AudioList 的 AudioArtwork）—
 * 都不在浏览器语义的白名单里，必须自己挂上这个属性，否则点波形 / 播放条空白处会把预览整个关掉。
 *
 * There is no browser here: what is drawn is read as it is written.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const preview = read('../components/library/audio/AudioPreview.tsx');
const list = read('../components/library/AudioList.tsx');
const projectView = read('../components/ProjectView.tsx');

test('the audio preview artwork is its own control: a click on the waveform does not dismiss the preview', () => {
  /* the artwork's root div carries the whitelist attribute, next to the workbench marker it already had */
  assert.match(
    preview,
    /data-asset-preview-control="" data-workbench-audio-preview=\{item\.id\}/,
    'AudioPreview 的 artwork 根容器在白名单里，点波形区不再收回预览',
  );
});

test('the mini player bar and the artwork cover are their own controls too', () => {
  /* AudioList 的 MiniPlayer（播放条）与 AudioArtwork（voice / music / sound 的预览封面）根容器 */
  assert.match(list, /data-asset-preview-control="" data-audio-player=\{player\.status\}/);
  assert.match(list, /data-asset-preview-control="" data-library-audio-cover=\{kind\}/);
});

test('the attribute the previews carry is the one ProjectView whitelists', () => {
  assert.match(projectView, /'\[data-media-key\], \[data-library-card\], \[data-library-audio\], \[data-library-voice\], \[data-asset-preview-control\]'/);
});
