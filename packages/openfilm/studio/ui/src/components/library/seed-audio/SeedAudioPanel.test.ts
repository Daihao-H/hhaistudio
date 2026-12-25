import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../../../i18n/en.ts';
import { es } from '../../../i18n/es.ts';
import { ja } from '../../../i18n/ja.ts';
import { ko } from '../../../i18n/ko.ts';
import { zhCN } from '../../../i18n/zh-CN.ts';

const panel = readFileSync(new URL('./SeedAudioPanel.tsx', import.meta.url), 'utf8');
const drawer = readFileSync(new URL('../LibraryDrawer.tsx', import.meta.url), 'utf8');
const view = readFileSync(new URL('../../ProjectView.tsx', import.meta.url), 'utf8');
const canvasPanels = readFileSync(new URL('../../canvas/panels.tsx', import.meta.url), 'utf8');

test('the Seed Audio workbench moves from the assets drawer to the canvas seed-audio node', () => {
  /* the drawer's categories no longer carry it */
  assert.doesNotMatch(drawer, /'voice', 'seed-audio'/);
  /* AI page 撤下后，画布的 seed-audio make 节点面板承接同一面板 */
  assert.match(canvasPanels, /<SeedAudioPanel/);
  assert.match(canvasPanels, /make === 'seed-audio'/);
});

test('SeedAudio accepts timeline clips and places generated audio at the original cut', () => {
  assert.match(panel, /timelineSources/);
  assert.match(panel, /seedAudioPlacement\(source\)/);
  assert.match(panel, /chooseTimelineSource/);
  assert.match(drawer, /seedAudioSources/);
  assert.match(drawer, /placement/);
  assert.match(view, /const seedAudioSources = React\.useMemo/);
  assert.match(view, /file\.placement\?\.atMs/);
  assert.match(view, /file\.placement\?\.track/);
  assert.match(view, /file\.placement\?\.sourceClipId/);
  assert.match(view, /fromTrack: sourceTrack/);
  assert.match(view, /return addMedia\(/);
});

test('generation defaults to automatic backfill and keeps a bounded result history', () => {
  assert.match(panel, /localStorage\.getItem\('openfilm\.seedAudio\.autoBackfill'\) !== '0'/);
  assert.match(panel, /if \(autoBackfill\)/);
  assert.match(panel, /await insert\(made\.audios\[0\]\.path, made\.audios\[0\]\.dur, made\.source, true, runOrigin\)/);
  assert.match(panel, /setHistory\(\(prev\) => \[made, \.\.\.prev\]\.slice\(0, 12\)\)/);
  assert.match(panel, /disabled=\{result\.backfilledPaths\.includes\(one\.path\) \|\| inserting\.has\(one\.path\)\}/);
  assert.match(panel, /markBackfilled\(result\.id, one\.path\)/);
  assert.match(panel, /insertSeedAudioOnce/);
  assert.match(panel, /seedAudioReady/);
  assert.match(panel, /seedAudioRunSource/);
});

test('all five languages name the workbench source, history and automatic backfill states', () => {
  for (const [lang, words] of Object.entries({ en, es, ja, ko, zhCN })) {
    const seed = (words as { seedAudio: Record<string, unknown> }).seedAudio;
    for (const key of ['source', 'fromTimeline', 'timelineSource', 'timelineSourceNone', 'timelineSourceHint',
      'history', 'resultEmpty', 'backfilled', 'backfillFailed', 'sourceClip', 'autoBackfill', 'autoBackfillHint']) {
      assert.ok(String(seed[key]).trim(), `${lang}: seedAudio.${key}`);
    }
  }
});
