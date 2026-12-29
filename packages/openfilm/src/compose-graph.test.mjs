import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStyle, layerGeom, encodeComposed } from './compose-graph.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';

const { ffmpeg, ffprobe } = ffmpegPrograms();

function solid(file, color, size = '320x180', rate = 10, seconds = 2) {
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${size}:r=${rate}:d=${seconds}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
}

/** 某一帧某个矩形内的平均 RGB。 */
function rgb(file, seconds, crop = '8:8:156:86') {
  const raw = execFileSync(ffmpeg, ['-v', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1',
    '-vf', `crop=${crop},format=rgb24`, '-f', 'rawvideo', '-']);
  const out = [0, 0, 0];
  for (let i = 0; i < raw.length; i += 3) for (let k = 0; k < 3; k++) out[k] += raw[i + k];
  return out.map((v) => Math.round(v / (raw.length / 3)));
}

const format = { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-pix_fmt', 'yuv420p'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p' };
const stage = { w: 320, h: 180 };
const size = { w: 320, h: 180 };

test('composeStyle: inset / opacity / mix-blend-mode, and everything else is page work', () => {
  assert.deepEqual(composeStyle(''), { inset: [0, 0, 0, 0], opacity: 1, blend: 'normal', effects: [] });
  assert.deepEqual(composeStyle('opacity: 0.5'), { inset: [0, 0, 0, 0], opacity: 0.5, blend: 'normal', effects: [] });
  assert.deepEqual(composeStyle('mix-blend-mode: screen'), { inset: [0, 0, 0, 0], opacity: 1, blend: 'screen', effects: [] });
  assert.deepEqual(composeStyle('clip-path: inset(10%)'), { inset: [10, 10, 10, 10], opacity: 1, blend: 'normal', effects: [] });
  assert.deepEqual(composeStyle('filter: blur(4px)'), { inset: [0, 0, 0, 0], opacity: 1, blend: 'normal', effects: [{ kind: 'blur', v: 4 }] }, 'blur maps to gblur');
  assert.equal(composeStyle('filter: drop-shadow(2px 2px 4px #000)'), null, 'a shadow has no filter-graph equivalent yet');
  assert.equal(composeStyle('mix-blend-mode: hue'), null, 'hue has no FFmpeg counterpart');
});

test('layerGeom: box letterboxing and outside canvas stay transparent', () => {
  const vf = layerGeom({ x: 160, y: 90, w: 160, h: 90 }, [0, 0, 0, 0], stage, size);
  assert.match(vf, /format=rgba/);
  assert.match(vf, /color=black@0/, 'the letterbox and canvas padding must be transparent, not black');
  assert.equal(layerGeom({ x: -10, y: 0, w: 320, h: 180 }, [0, 0, 0, 0], stage, size), null, 'a box off canvas is rejected');
});

test('encodeComposed: blue base + red box on top, red wins where the box is, blue elsewhere', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-compose-'));
  try {
    solid(join(dir, 'blue.mp4'), '0x0000c0');
    solid(join(dir, 'red.mp4'), '0xc00000', '160x90');
    const vf = layerGeom({ x: 160, y: 90, w: 160, h: 90 }, [0, 0, 0, 0], stage, size);
    const plan = [{
      a: 0, b: 20, size,
      layers: [
        { path: join(dir, 'blue.mp4'), offset: 0, speed: 1, vf: layerGeom({ x: 0, y: 0, w: 320, h: 180 }, [0, 0, 0, 0], stage, size), frames: 20 },
        { path: join(dir, 'red.mp4'), offset: 0, speed: 1, vf, frames: 20 },
      ],
    }];
    const out = join(dir, 'out.mp4');
    await encodeComposed(plan, { a: 0, b: 10 }, out, 10, format);
    const frames = Number(execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', out]).toString().trim());
    assert.equal(frames, 10);
    const corner = rgb(out, 0.9, '8:8:8:8');
    const box = rgb(out, 0.9, '8:8:230:140');
    assert.ok(corner[2] > 150 && corner[0] < 60, `top-left stays blue: ${corner}`);
    assert.ok(box[0] > 150 && box[2] < 60, `inside the box is red: ${box}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('encodeComposed: blend=multiply darkens instead of covering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-compose-blend-'));
  try {
    solid(join(dir, 'grey.mp4'), '0x808080');
    solid(join(dir, 'grey2.mp4'), '0x808080');
    const plan = [{
      a: 0, b: 10, size,
      layers: [
        { path: join(dir, 'grey.mp4'), offset: 0, speed: 1, vf: layerGeom({ x: 0, y: 0, w: 320, h: 180 }, [0, 0, 0, 0], stage, size), frames: 10 },
        { path: join(dir, 'grey2.mp4'), offset: 0, speed: 1, vf: layerGeom({ x: 0, y: 0, w: 320, h: 180 }, [0, 0, 0, 0], stage, size), blend: 'multiply', frames: 10 },
      ],
    }];
    const out = join(dir, 'out.mp4');
    await encodeComposed(plan, { a: 0, b: 5 }, out, 10, format);
    const mid = rgb(out, 0.3);
    assert.ok(mid[0] < 90 && mid[0] > 30, `multiply of 128×128 lands near 64: ${mid}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});



test('encodeComposed: alpha ramp fades the layer over black (P4)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-compose-alpha-'));
  try {
    solid(join(dir, 'white.mp4'), 'white');
    const plan = [{
      a: 0, b: 10, size,
      layers: [{ path: join(dir, 'white.mp4'), offset: 0, speed: 1, vf: layerGeom({ x: 0, y: 0, w: 320, h: 180 }, [0, 0, 0, 0], stage, size), frames: 10, alpha: { from: 0, to: 1 } }],
    }];
    const out = join(dir, 'out.mp4');
    await encodeComposed(plan, { a: 0, b: 10 }, out, 10, format);
    const first = rgb(out, 0, '8:8:156:86');
    const last = rgb(out, 0.9, '8:8:156:86');
    assert.ok(first[0] < 60, `alpha starts at 0: ${first}`);
    assert.ok(last[0] > 200, `alpha ends at 1: ${last}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('encodeComposed: filter effects reach the filter graph (P4)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-compose-fx-'));
  try {
    solid(join(dir, 'white.mp4'), 'white');
    const plan = [{
      a: 0, b: 10, size,
      layers: [{ path: join(dir, 'white.mp4'), offset: 0, speed: 1, vf: layerGeom({ x: 0, y: 0, w: 320, h: 180 }, [0, 0, 0, 0], stage, size), frames: 10, effects: [{ kind: 'brightness', v: 0.5 }] }],
    }];
    const out = join(dir, 'out.mp4');
    await encodeComposed(plan, { a: 0, b: 5 }, out, 10, format);
    const mid = rgb(out, 0.3, '8:8:156:86');
    assert.ok(mid[0] < 160 && mid[0] > 80, `brightness -0.5 halves white: ${mid}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

