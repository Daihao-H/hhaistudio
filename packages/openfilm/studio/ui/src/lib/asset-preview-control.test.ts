/** The source player and waveform each handle pointer presses without dismissing the preview. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const preview = read('../components/library/audio/AudioPreview.tsx');
const source = read('../components/SourcePreview.tsx');
const projectView = read('../components/ProjectView.tsx');

test('the audio preview artwork is its own control: a click on the waveform does not dismiss the preview', () => {
  /* the artwork's root div carries the whitelist attribute, next to the workbench marker it already had */
  assert.match(
    preview,
    /data-asset-preview-control="" data-source-waveform=\{item\.id\}/,
    'AudioPreview 的 artwork 根容器在白名单里，点波形区不再收回预览',
  );
});

test('the source transport and waveform share the same audition player', () => {
  assert.match(source, /data-asset-preview-control="" data-audio-player=\{player\.status\}/);
  assert.match(source, /<AudioPreview player=\{player\} renderTransport=/);
});

test('the attribute the previews carry is the one ProjectView whitelists', () => {
  assert.match(projectView, /'\[data-media-key\], \[data-library-card\], \[data-library-audio\], \[data-library-voice\], \[data-asset-preview-control\]'/);
});
