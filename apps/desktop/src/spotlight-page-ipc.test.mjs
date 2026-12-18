/**
 * 录屏的覆盖页：主进程把聚光灯与点击写成 spotlight.html，跟 screen.mp4 放在一起，并把路径交给页面。
 * 这里读源码断言三件事（跑不起 Electron 的部分），再用真模块生成一次，确认页面上确实有洞和波纹。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spotlightPageHtml } from 'hhai-studio/spotlight-page';

const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');

test('the spotlight page is written beside the recording, from the metadata the page already merges', () => {
  assert.match(main, /import \{ spotlightPageHtml \} from 'hhai-studio\/spotlight-page';/);
  assert.match(main, /const page = spotlightPageHtml\(body\);/);
  assert.match(main, /overlayPath = join\(dirname\(path\), 'spotlight\.html'\);/);
  assert.match(main, /writeFileSync\(overlayPath, page, 'utf8'\);/);
  assert.match(main, /return \{ path, json, overlayPath \};/);
  /* 写不成不能把元数据一起丢掉：失败只记一行日志，照常交回 json */
  assert.match(main, /record: spotlight page not written/);
});

test('the page it writes draws a hole and a ripple at the times the recording names', () => {
  const json = {
    timeline: {
      sourceWidth: 1920, sourceHeight: 1080, durationMs: 8000, fps: 30,
      cursorSamples: [[0, 200, 200, 0, 0, 0], [4000, 1200, 700, 0, 0, 0]],
      zoomSegments: [], clickEvents: [[1000, 900, 500, 0]],
      focusEvents: [{ startMs: 2000, endMs: 5000 }],
    },
  };
  const html = spotlightPageHtml(json);
  assert.ok(html);
  assert.match(html, /window\.film = \{/);
  assert.match(html, /destination-out/);
  assert.match(html, /"fromMs":2000/);
  assert.match(html, /"atMs":1000/);
});
