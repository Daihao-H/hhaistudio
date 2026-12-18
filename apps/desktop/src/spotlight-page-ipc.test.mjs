/**
 * 录屏的覆盖页：主进程把画框、光标、聚光灯与点击写成一页 HTML，跟 screen.mp4 放在一起，并把路径交给页面。
 * 这里读源码断言三件事（跑不起 Electron 的部分），再用真模块生成一次，确认页面上确实有洞、波纹和光标。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { screenOverlayHtml } from 'hhai-studio/screencast-overlay';

const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');

test('the overlay page is written beside the recording, from the metadata the page already merges', () => {
  assert.match(main, /import \{ screenOverlayHtml \} from 'hhai-studio\/screencast-overlay';/);
  assert.match(main, /const page = screenOverlayHtml\(body\);/);
  assert.match(main, /overlayPath = join\(dirname\(path\), 'screencast\.html'\);/);
  assert.match(main, /writeFileSync\(overlayPath, page, 'utf8'\);/);
  assert.match(main, /return \{ path, json, overlayPath \};/);
  /* 写不成不能把元数据一起丢掉：失败只记一行日志，照常交回 json */
  assert.match(main, /record: screencast overlay not written/);
});

test('the page it writes draws a frame hole, a ripple at the times the recording names, and a cursor', () => {
  const json = {
    timeline: {
      sourceWidth: 1920, sourceHeight: 1080, durationMs: 8000, fps: 30,
      cursorSamples: [[0, 200, 200, 0, 0, 0], [4000, 1200, 700, 0, 0, 0]],
      zoomSegments: [], clickEvents: [[1000, 900, 500, 0]],
      focusEvents: [{ startMs: 2000, endMs: 5000 }],
      autoFrame: true, paddingRatio: 0.092, cornerRadius: 18, shadowIntensity: 0.72, cursorScale: 1.35,
    },
  };
  const html = screenOverlayHtml(json);
  assert.ok(html);
  assert.match(html, /window\.film = \{/);
  assert.match(html, /destination-out/);
  assert.match(html, /"fromMs":2000/);
  assert.match(html, /"atMs":1000/);
  /* 画框的内边距与光标轨迹都进了这一页：镜头推近时它自己按同一份缩放段摆位 */
  assert.match(html, /"pad":0\.092/);
  assert.match(html, /"cursor":\[\{"ms":0/);
  assert.match(html, /"base":0\.816/);
});

test('a recording with nothing to draw gets no page', () => {
  const json = {
    timeline: {
      sourceWidth: 800, sourceHeight: 600, durationMs: 4000, fps: 30,
      cursorSamples: [], zoomSegments: [], clickEvents: [], focusEvents: [], autoFrame: false,
    },
  };
  assert.equal(screenOverlayHtml(json), null);
});
