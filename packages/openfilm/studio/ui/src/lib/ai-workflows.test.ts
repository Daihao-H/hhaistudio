import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_CATEGORIES, BUILTIN_WORKFLOWS, aiStorageKeys, workflowById, workflowsFor } from './ai-workflows.ts';

/**
 * What this test holds down:
 *  - the built-in cards are whole: one id each, a known category, known platforms, and the parameters a run starts from;
 *  - the catalog C08 asks for is there: Krea2 / Moss / Qwen2.1 / MiniMax H3 / 图像超分 / 视频超分 / 功能应用 /
 *    闭源 APIKEY — each category with a card of its own;
 *  - what a card says about the engine is what the local engine takes (providers/local.mjs);
 *  - no card keeps a key of any platform, and no card names a workflow file that does not ship yet;
 *  - the cards are listed by the media they make, and found by their id.
 */

test('the built-in cards are whole: one id each, a known category, platforms, and the parameters a run starts from', () => {
  assert.ok(BUILTIN_WORKFLOWS.length >= 3, 'Krea2, H3 and the upscales are there');
  const ids = BUILTIN_WORKFLOWS.map((one) => one.id);
  assert.deepEqual([...new Set(ids)], ids, 'no id twice');
  for (const one of BUILTIN_WORKFLOWS) {
    assert.ok(one.id && one.name && one.summary, `${one.id} says what it is`);
    assert.ok(AI_CATEGORIES.includes(one.category as (typeof AI_CATEGORIES)[number]), `${one.id} is in a known category (${one.category})`);
    assert.ok(['image', 'video', 'audio'].includes(one.media), `${one.id} makes a known kind of media`);
    assert.ok(one.platforms.length > 0, `${one.id} runs somewhere`);
    assert.ok(one.platforms.every((p) => ['local-comfyui', 'comfyui-mirror', 'runninghub-cn', 'runninghub-global'].includes(p)), `${one.id} runs on known platforms`);
    assert.equal(typeof one.defaults, 'object', `${one.id} has defaults`);
    assert.ok(!Array.isArray(one.defaults), `${one.id} has defaults as an object`);
    assert.ok(!one.custom, `${one.id} is built in`);
    assert.ok(!one.workflowFile, `${one.id} names no workflow file until the JSON ships with the app`);
    /* no key of any platform is ever kept in a card */
    assert.equal(JSON.stringify(one).toLowerCase().includes('apikey'), false, `${one.id} keeps no key`);
  }
  for (const kind of AI_CATEGORIES) {
    assert.ok(BUILTIN_WORKFLOWS.some((one) => one.category === kind), `a card in ${kind}`);
  }
});

test('the catalog C08 asks for is there, card by card', () => {
  const wanted = [
    'kook-krea2-real-fantasy',
    'moss_image_int8',
    'qwen2_1_image',
    'sulphur3_h3_video',
    'h3_fl2va_int8',
    'h3_fl2va_gguf',
    'image-upscale',
    'video-upscale',
    'closed-api-image',
    'closed-api-video',
  ];
  for (const id of wanted) {
    const card = workflowById(id);
    assert.ok(card, `${id} is a card of its own`);
    assert.ok(card.summary.length > 0, `${id} says what it does`);
    assert.ok(card.format === 'ui' || card.format === 'api', `${id} says which form of workflow it is`);
  }
  /* the ones that run on the ComfyUI beside Studio say what it needs */
  for (const id of ['moss_image_int8', 'sulphur3_h3_video', 'h3_fl2va_int8', 'h3_fl2va_gguf']) {
    assert.equal(workflowById(id)?.requires?.comfyui, '0.46+', `${id} says which ComfyUI it needs`);
  }
  /* the video ones start from what the local engine takes (providers/local.mjs) */
  for (const id of ['sulphur3_h3_video', 'h3_fl2va_int8', 'h3_fl2va_gguf']) {
    const card = workflowById(id);
    assert.equal(card?.media, 'video');
    assert.equal(card?.defaults.ratio, '16:9', `${id} starts from a ratio the engine takes`);
    assert.equal(card?.defaults.seconds, 5, `${id} starts from five seconds`);
    assert.equal(card?.defaults.size, '480p', `${id} starts from a size the engine takes`);
    assert.equal(card?.featureApp, true, `${id} is a card of its own`);
  }
  /* the closed ones say where the key is, and keep none */
  for (const id of ['closed-api-image', 'closed-api-video']) {
    const card = workflowById(id);
    assert.equal(card?.category, 'api-key');
    assert.ok(!card?.platforms.includes('local-comfyui'), `${id} is not a local one: it is a closed API`);
    assert.match(card?.summary ?? '', /服务/, `${id} says where the key is`);
  }
});

test('the cards are listed by the media they make, and found by id', () => {
  const images = workflowsFor('image').map((one) => one.id);
  assert.ok(images.includes('kook-krea2-real-fantasy') && images.includes('image-upscale'));
  assert.ok(images.includes('moss_image_int8') && images.includes('qwen2_1_image'), 'Moss and Qwen2.1 are image cards');
  assert.ok(!images.includes('sulphur3_h3_video'));
  const videos = workflowsFor('video').map((one) => one.id);
  assert.ok(videos.includes('sulphur3_h3_video') && videos.includes('h3_fl2va_int8') && videos.includes('video-upscale'));
  assert.deepEqual(workflowsFor('audio'), [], 'no audio card yet');
  assert.equal(workflowById('sulphur3_h3_video')?.media, 'video');
  assert.equal(workflowById('nope'), undefined);
  const mine = [{ ...BUILTIN_WORKFLOWS[0], id: 'custom:ab12cd34', custom: true }];
  assert.equal(workflowsFor('image', mine).length, 1);
  assert.equal(workflowById('custom:ab12cd34', mine)?.custom, true);
});

test('what the AI page remembers of a project: three keys, one project each, nothing else', () => {
  assert.deepEqual(aiStorageKeys('p1'), {
    tab: 'openfilm.ai.tab:p1',
    workflow: 'openfilm.ai.workflow:p1',
    previewSplit: 'openfilm.ai.previewSplit:p1',
  });
  assert.notEqual(aiStorageKeys('p1').tab, aiStorageKeys('p2').tab);
  /* whether the page is open is the workspace page's business now, not a key of this table */
  assert.equal('open' in aiStorageKeys('p1'), false);
});
