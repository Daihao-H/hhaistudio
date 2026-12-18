/**
 * The waveform's pointer grammar, read as it is written (there is no browser here):
 * the right button boxes a part, the left one seeks and scrubs, a still left click auditions.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const preview = read('./AudioPreview.tsx');
const en = read('../../../i18n/en.ts');
const es = read('../../../i18n/es.ts');
const ja = read('../../../i18n/ja.ts');
const ko = read('../../../i18n/ko.ts');
const zh = read('../../../i18n/zh-CN.ts');

test('the right button starts the box on the waveform, without seeking', () => {
  /* the whole right-button branch is just the band: no seek happens on the press */
  assert.match(
    preview,
    /if \(event\.button === 2\) \{\s*band\.current = \{ pointerId: event\.pointerId, fromPx: event\.clientX, fromMs: msAt\(event\.clientX\), moved: false, kind: 'box' \};\s*\} else if/,
    '右键 pointerdown 只建 band（kind: box），不 seek',
  );
  /* the box dims the sound and pauses once it moves */
  assert.match(
    preview,
    /if \(pressed\.kind === 'box'\) \{\s*setBoxing\(true\);\s*if \(player\.playing\) player\.pause\(\);\s*\}/,
    '框选移动后才 setBoxing(true) 并 pause',
  );
  /* the growing box keeps submitting its in/out */
  assert.match(
    preview,
    /if \(pressed\.kind === 'box'\) \{\s*const picked = partFromBox\(pressed\.fromMs, msAt\(event\.clientX\), lengthMs\);/,
    '框选中用 partFromBox 持续提交 in/out',
  );
  /* no system menu over the waveform, least of all while the box is dragged */
  assert.match(
    preview,
    /onContextMenu=\{\(event\) => \{\s*\/\* the right button belongs to the box selection: no system menu over the waveform \*\/\s*event\.preventDefault\(\);\s*\}\}/,
    'track 上 onContextMenu preventDefault',
  );
});

test('the left button seeks on the press and scrubs while it drags', () => {
  /* the left press seeks right away and bands as a scrub */
  assert.match(
    preview,
    /\} else if \(event\.button === 0\) \{\s*const ms = msAt\(event\.clientX\);\s*seekTo\(ms\);\s*band\.current = \{ pointerId: event\.pointerId, fromPx: event\.clientX, fromMs: ms, moved: false, kind: 'scrub' \};/,
    '左键 pointerdown seek 并建 scrub band',
  );
  /* the scrub drag only moves the playhead: no boxing, no pause, the sound keeps its own state */
  assert.match(
    preview,
    /\} else \{\s*\/\* the left drag scrubs: the playhead follows the pointer and the sound keeps its own state \*\/\s*seekTo\(msAt\(event\.clientX\)\);\s*\}/,
    '左键拖拽刷选只 seekTo，不框选、不 pause',
  );
});

test('only a still left click auditions; a scrub release keeps whatever was playing', () => {
  assert.match(
    preview,
    /if \(pressed\.kind === 'scrub' && !pressed\.moved\) auditionAt\(msAt\(event\.clientX\)\);/,
    'pointerup 仅在左键未移动时 auditionAt，刷选松开不改播放状态',
  );
});

test('the in/out handles and the preview-control whitelist keep their old wiring', () => {
  /* the handles stay left-drag and stop the propagation so the track never sees them */
  assert.match(preview, /data-audio-clip-handle="in"\s+onPointerDown=\{\(event\) => \{ event\.stopPropagation\(\); grabbing\.current = 'in'/);
  assert.match(preview, /data-audio-clip-handle="out"\s+onPointerDown=\{\(event\) => \{ event\.stopPropagation\(\); grabbing\.current = 'out'/);
  /* the markers other code and tests read */
  assert.match(preview, /data-asset-preview-control="" data-source-waveform=\{item\.id\}/);
  assert.match(preview, /data-audio-clip-track=""/);
  assert.match(preview, /data-audio-clip-boxing=\{boxing \? '' : undefined\}/);
  assert.match(preview, /data-audio-clip-part=""/);
  assert.match(preview, /data-audio-clip-range=""/);
  assert.match(preview, /data-audio-clip-drag=""/);
});

test('the preview draws the dense media-pane waveform, while the list rows keep their thin bars', () => {
  /* the same canvas component the source viewer's sound uses, on the same dark-blue ground */
  assert.match(preview, /<DenseWaveform peaks=\{peaks\} \/>/);
  assert.match(preview, /bg-\[#1a2744\]/);
  assert.doesNotMatch(preview, /<AudioPeakWave/);
  /* its peaks come from the same endpoint and normalization as the media pane */
  assert.match(preview, /loadWavePeaks\(item\.peaksUrl\)/);
  assert.match(preview, /normalizeWavePeaks\(rawPeaks\)/);
  /* the pointer grammar and the selection/playhead markers stay on top of it */
  assert.match(preview, /data-audio-clip-part=""/);
  assert.match(preview, /style=\{\{ left: `\$\{played \* 100\}%` \}\}/);
});

test('every language states the new grammar in the preview hint', () => {
  /* the workbench preview's own hint, apart from the dialog's hint it used to share */
  assert.match(en, /previewHint: 'Click anywhere on the waveform to audition from there; drag with the right button/);
  assert.match(zh, /previewHint: '单击波形任意位置从此处试听；按住右键拖拽框选片段/);
  assert.match(ja, /previewHint: '波形の任意の位置をクリックすると、その位置から試聴できます。右ボタン/);
  assert.match(ko, /previewHint: '파형의 아무 위치나 클릭하면 그 지점부터 미리 들을 수 있습니다\. 마우스 오른쪽 버튼/);
  assert.match(es, /previewHint: 'Haz clic en cualquier punto de la onda para escucharlo desde ahí; arrastra con el botón derecho/);
});
