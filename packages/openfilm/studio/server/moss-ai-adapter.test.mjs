import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mossAiEngineAdapter } from './server.mjs';
import { createEngine } from './ai/engine.mjs';
import { splitTelaStream, telaStageForLine } from './tela.mjs';
import { kernelsForCard, parseComputeCap } from './moss.mjs';

test('kernelsForCard forces exact on compute cap < 8 so sm_75 never calls comfy_kitchen fp16_conv3d', () => {
  assert.equal(parseComputeCap('7.5\r\n'), 7.5);
  assert.equal(parseComputeCap('N/A'), null);
  assert.equal(kernelsForCard('', 7.5), 'exact');
  assert.equal(kernelsForCard('fast', 7.5), 'exact');
  assert.equal(kernelsForCard('fast', 8.9), 'fast');
  assert.equal(kernelsForCard('fast', 12.0), 'fast');
  assert.equal(kernelsForCard('exact', 8.9), 'exact');
  assert.equal(kernelsForCard('', null), 'fast');
});

test('server.mjs moss adapter wires every engine entry including image and video upscale', () => {
  const m = mossAiEngineAdapter();
  for (const key of ['generateImage', 'generateVideo', 'upscaleImage', 'upscaleVideo', 'mossFound', 'mossReadyNow', 'videoReadyNow', 'mossRun']) {
    assert.equal(typeof m[key], 'function', `moss adapter missing ${key}`);
  }
});

test('createEngine with mossAiEngineAdapter() reaches image-upscale and video-upscale handlers instead of 400', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'moss-upscale-wire-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const srcImg = join(dir, 'src.png');
  const srcVid = join(dir, 'src.mp4');
  await writeFile(srcImg, Buffer.from('fake'));
  await writeFile(srcVid, Buffer.from('fake'));

  const calls = { img: 0, vid: 0 };
  const settled = [];
  const base = mossAiEngineAdapter();
  const engine = createEngine({
    ai: { settle: async (_taskId, payload) => { settled.push(payload); } },
    moss: {
      ...base,
      mossFound: () => true,
      async upscaleImage(req) { calls.img += 1; assert.equal(req.scale, 2); return { bytes: Buffer.from('up-img'), scale: 2 }; },
      async upscaleVideo(req) { calls.vid += 1; return { bytes: Buffer.from('up-vid'), scale: 2 }; },
    },
    project: async () => ({ path: dir, name: 'p', id: 'p1' }),
  });

  await engine.submit({ task: { taskId: 'u1', projectId: 'p1', channel: 'local-comfyui', workflowId: 'image-upscale' }, inputs: { scale: 2 }, refs: [srcImg], seed: 1, index: 0 });
  assert.equal(calls.img, 1);
  assert.equal(settled.length, 1, 'image upscale must reach settle with produced bytes');

  await engine.submit({ task: { taskId: 'u2', projectId: 'p1', channel: 'local-comfyui', workflowId: 'video-upscale' }, inputs: { scale: 2 }, refs: [srcVid], seed: 1, index: 0 });
  assert.equal(calls.vid, 1);
  assert.equal(settled.length, 2, 'video upscale must reach settle with produced bytes');
});

test('telaStageForLine maps all six stage lines and ignores unrelated lines', () => {
  assert.equal(telaStageForLine('model checkpoint=foo.safetensors').pct, 4);
  assert.equal(telaStageForLine('text_weights loaded').pct, 8);
  assert.equal(telaStageForLine('xx released text_encoder done').pct, 22);
  assert.equal(telaStageForLine('schedule euler 8 steps').pct, 30);
  assert.equal(telaStageForLine('decode video_vae begin').pct, 94);
  assert.equal(telaStageForLine('stages done').pct, 99);
  assert.deepEqual(telaStageForLine('3/8 [10:00<25:00, 2.5s/it]'), { pct: null, stage: null });
});

test('splitTelaStream flushes carriage-return progress bars immediately and survives CRLF split across chunks', () => {
  let held = '';
  const seen = [];
  const feed = (chunk) => {
    const out = splitTelaStream(held, chunk);
    held = out.rest;
    seen.push(...out.lines.map((s) => s.trim()).filter(Boolean));
  };
  feed('schedule steps\r1/8 [00:10]');
  assert.deepEqual(seen, ['schedule steps'], 'before CR arrives the current partial line stays buffered');
  feed('\r2/8 [00:20]\r\n');
  assert.deepEqual(seen, ['schedule steps', '1/8 [00:10]', '2/8 [00:20]'], '\\r alone must flush progress without waiting for \\n');
  feed('stages ');
  assert.deepEqual(seen.length, 3, 'partial line without newline stays buffered');
  feed('finished\n');
  assert.equal(seen.at(-1), 'stages finished');
});
