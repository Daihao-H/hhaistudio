import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEED_KINDS, makeRequest, readCanvasDoc } from './canvas.ts';

/*
 * 收「种子」的那几类：名单要跟服务端的契约一起走。
 *
 * 服务端 studio/server/get.mjs 的 VERBS 里 image / sfx / music / video 都声明了 --seed，
 * 本机的引擎也真的用它（providers/local.mjs 把 seed 透传给 generateVideo）—— 画布的名单落后一步，
 * 「同一个种子给出同一段」在视频上就成了做不到的承诺。配音（tts / clon）不在契约里，传了会被参数检查挡下。
 */

const kinds = SEED_KINDS as readonly string[];

test('the kinds that take a seed are the ones the server takes', () => {
  for (const kind of ['image', 'sfx', 'music', 'video']) {
    assert.ok(kinds.includes(kind), `${kind} 收种子`);
  }
  for (const kind of ['tts', 'clon']) {
    assert.equal(kinds.includes(kind), false, `${kind} 不收种子`);
  }
  /* Seed Audio 走自己的请求（lib/seed-audio 的 seedAudioArgs），契约里没有 --seed：名单里也不该有它 */
  assert.equal(kinds.includes('seed-audio'), false, 'seed-audio 不收种子');
});

test('a clip with a seed asks for that seed, and one without asks for nothing', () => {
  const doc = readCanvasDoc({
    nodes: [{ id: 'v', x: 0, y: 0, make: 'video', prompt: 'a push', opts: { seed: 4242 } }],
  });
  const video = doc.nodes[0] as typeof doc.nodes[0] & { make: 'video' };
  assert.equal(makeRequest(video, [], 'r').args.seed, '4242', '给了种子就传出去');
  /* 没写种子就是每次随机：不传，让服务端自己定 */
  assert.equal(makeRequest({ ...video, opts: {} } as typeof video, [], 'r').args.seed, undefined);
});
