import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const timeline = readFileSync(join(here, 'Timeline.tsx'), 'utf8');
const project = readFileSync(join(here, 'ProjectView.tsx'), 'utf8');
const zoom = readFileSync(join(here, '..', 'lib', 'screencast-zoom.ts'), 'utf8');

test('a recorded clip’s menu offers its camera move, and the write is one undo step', () => {
  /* 素材带着录制元数据时才有这一项 */
  assert.match(timeline, /const plan = block\.src \? screencastOf\(block\.src\) : null;/);
  assert.match(timeline, /id: 'strip-screencast'/);
  assert.match(timeline, /t\('timeline\.strip\.screencast'\)\.replace\('\{n\}', String\(plan\.zoom\.length\)\)/);
  /* 键按片段自己的秒算：trimFrom 是片段在素材里的起点；改过速的片段再按速度重定时 */
  assert.match(timeline, /const offsetS = \(block\.anchor\?\.trimFrom \?\? 0\) \/ 1000;/);
  assert.match(timeline, /applyZoomOps\(\{/);
  assert.match(timeline, /frame, offsetS, lengthS, speed,/);
  /* 画面尺寸取片段自己的：改过 box/size 的录屏比舞台小，按舞台算会把平移量放大 */
  assert.match(timeline, /const own = keyframeClipOf\(block\) as \{ style\?: string; box\?: unknown; size\?: unknown \} \| null;/);
  assert.match(timeline, /ownSize && ownSize\.w > 0 && ownSize\.h > 0/);
  /* 速度曲线是非线性的：换不出一条直线，这一项不给（写明为什么），不写歪 */
  assert.match(timeline, /const curve = Boolean\(block\.speedCurve\?\.length\);/);
  assert.match(timeline, /disabled: true, hint: t\('timeline\.strip\.speedOnly'\)/);
  /* 写回与关键帧面板同一条路：@keyframes 与 style 两个操作，一步撤销 */
  assert.match(zoom, /const written = writeMotion\(\{ id: clip\.id, style: clip\.style \}, keys\);/);
  assert.match(zoom, /\{ op: 'keyframes', set \},/);
  assert.match(zoom, /\{ op: 'props', edits: \[\{ clip: clip\.id, prop: 'style', value: style \}\] \},/);
  assert.match(timeline, /onEditOps\(ops as never, 'history\.stepEdit'\)/);
});

test('the timeline is told the stage, the size a full-frame clip is drawn at', () => {
  assert.match(project, /stage=\{film\.film\?\.stage \? \{ w: film\.film\.stage\.w, h: film\.film\.stage\.h \} : null\}/);
});

test('the spotlight page goes above the recording, boxed as the recording is', () => {
  /* 覆盖页按录屏文件名记着时才给这一项 */
  assert.match(timeline, /const covering = block\.src \? overlayOf\(block\.src\) : null;/);
  assert.match(timeline, /id: 'strip-spotlight'/);
  /* 只在元数据里真有聚光灯或点击时出现 */
  assert.match(timeline, /plan\.spotlight\.length \|\| plan\.clicks\.length/);
  /* 插在新的一条轨上，紧贴录屏那条的上面；时间与长度跟这段录屏一致 */
  assert.match(timeline, /\{ op: 'insert', clip: placed as never, at: placed\.at, track: \{ insert: above \} \}/);
  assert.match(timeline, /const above = \(row\?\.docIndex \?\? 0\) \+ 1;/);
  assert.match(timeline, /time: \[Number\(fromS\.toFixed\(3\)\), Number\(\(fromS \+ length\)\.toFixed\(3\)\)\]/);
  assert.match(timeline, /\.\.\.\(box \? \{ box \} : \{\}\)/);
  /* 一页 HTML 没有 speed：改过速的片段，覆盖页也会跟录屏对不上，所以这一项同样关掉并说明 */
  assert.match(timeline, /const retimed = Boolean\(block\.speedCurve\?\.length\)/);
});
