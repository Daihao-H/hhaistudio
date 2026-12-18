import test from 'node:test';
import assert from 'node:assert/strict';
import { recordedPlaceOps } from './recorded-place.ts';

const json = {
  timeline: {
    sourceWidth: 1280, sourceHeight: 720, durationMs: 6000, fps: 30,
    cursorSamples: [[0, 300, 300, 0, 0, 0]],
    zoomSegments: [{ enabled: true, startMs: 1000, endMs: 3000, focusX: 640, focusY: 360, targetZoom: 1.5 }],
    clickEvents: [[2000, 400, 300, 0]],
    focusEvents: [{ startMs: 3000, endMs: 5000 }],
  },
};

test('a recording lands as one clip, with its camera move and its marks in the same batch', () => {
  const ops = recordedPlaceOps({ src: 'assets/screen.mp4', json, overlay: 'assets/spotlight.html', stage: null, atS: 4 });
  assert.equal(ops[0].op, 'stage');
  assert.deepEqual(ops[0], { op: 'stage', w: 1280, h: 720 });
  const put = ops[1];
  assert.equal(put.op, 'insert');
  if (put.op !== 'insert') throw new Error('no insert');
  assert.equal(put.at, 4);
  assert.deepEqual(put.track, { insert: 0 });
  /* id 从文件名来，盒子里就是整幅画面 */
  assert.equal(put.clip.id, 'screen-screen');
  assert.deepEqual(put.clip.time, [0, 6]);
  assert.deepEqual(put.clip.box, { x: 0, y: 0, w: 1280, h: 720 });
  /* 镜头跟随：关键帧与 style 各一步，都指着这个 id */
  const keys = ops.find((one) => one.op === 'keyframes');
  assert.ok(keys);
  const style = ops.find((one) => one.op === 'props');
  assert.ok(style);
  if (style.op !== 'props') throw new Error('no props');
  assert.equal((style.edits[0] as { clip: string }).clip, 'screen-screen');
  /* 覆盖页在上面一条轨，盒子与录屏一致，size 跟着盒子 */
  const marks = ops.find((one) => one.op === 'insert' && one.track.insert === 1);
  assert.ok(marks);
  if (marks.op !== 'insert') throw new Error('no marks');
  assert.equal(marks.clip.src, 'assets/spotlight.html');
  assert.equal(marks.clip.id, 'screen-screen-marks');
  assert.deepEqual(marks.clip.size, { w: 1280, h: 720 });
});

test('the camera move also carries motion blur, as its own animation on the clip', () => {
  const ops = recordedPlaceOps({ src: 'assets/screen.mp4', json, overlay: null, stage: null, atS: 0 });
  const keys = ops.find((one) => one.op === 'keyframes');
  const style = ops.find((one) => one.op === 'props');
  if (keys?.op !== 'keyframes' || style?.op !== 'props') throw new Error('no motion');
  const set = keys.set as Record<string, string | null>;
  const body = set['screen-screen--blur'];
  assert.ok(body, 'blur keyframes written');
  /* 首尾都是 0：不然隐式 0% 会拿第一段的值，一开场就是糊的 */
  assert.match(body ?? '', /^0% \{ filter: blur\(0px\)/);
  assert.match(body ?? '', /100% \{ filter: blur\(0px\)/);
  /* 倍率 1.5 → 峰值 1.3px */
  assert.match(body ?? '', /filter: blur\(1\.3px\)/);
  /* style 里挂了这条动画，和镜头那两条并列 */
  const written = String((style.edits[0] as { value: string }).value);
  assert.match(written, /animation: [^;]*screen-screen--blur [\d.]+s linear both/);
  assert.match(written, /screen-screen--scale/);
  /* 录制侧关掉运动模糊：就只写镜头，不写糊 */
  const plain = recordedPlaceOps({
    src: 'assets/screen.mp4',
    json: { timeline: { ...json.timeline, motionBlurEnabled: false } },
    overlay: null, stage: null, atS: 0,
  });
  const plainKeys = plain.find((one) => one.op === 'keyframes');
  if (plainKeys?.op !== 'keyframes') throw new Error('no motion');
  assert.ok(!('screen-screen--blur' in (plainKeys.set as Record<string, unknown>)));
});

test('without metadata it still places the file, and a taken id gets a number', () => {
  const ops = recordedPlaceOps({ src: 'assets/take 1.mp4', json: null, stage: { w: 1920, h: 1080 }, atS: 0, taken: ['screen-take-1'] });
  assert.equal(ops.length, 1);
  const put = ops[0];
  if (put.op !== 'insert') throw new Error('no insert');
  assert.equal(put.clip.id, 'screen-take-1-2');
  assert.deepEqual(put.clip.time, [0, 0.05]);
  /* 舞台已经有了：不再写 stage */
  assert.ok(!ops.some((one) => one.op === 'stage'));
  /* 没有覆盖页时不会有第二条插入 */
  assert.ok(!ops.some((one) => one.op === 'insert' && one.track.insert === 1));
});
