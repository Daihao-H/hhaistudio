import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_CATEGORIES, BUILTIN_WORKFLOWS, aiStorageKeys, workflowById, workflowsFor } from './ai-workflows.ts';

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
  for (const kind of ['krea2', 'apps', 'image-upscale', 'video-upscale'] as const) {
    assert.ok(BUILTIN_WORKFLOWS.some((one) => one.category === kind), `a card in ${kind}`);
  }
});

test('the cards are listed by the media they make, and found by id', () => {
  const images = workflowsFor('image').map((one) => one.id);
  assert.ok(images.includes('kook-krea2-real-fantasy') && images.includes('image-upscale'));
  assert.ok(!images.includes('sulphur3_h3_video'));
  assert.deepEqual(workflowsFor('audio'), [], 'no audio card yet');
  assert.equal(workflowById('sulphur3_h3_video')?.media, 'video');
  assert.equal(workflowById('nope'), undefined);
  const mine = [{ ...BUILTIN_WORKFLOWS[0], id: 'custom:ab12cd34', custom: true }];
  assert.equal(workflowsFor('image', mine).length, 1);
  assert.equal(workflowById('custom:ab12cd34', mine)?.custom, true);
});

test('what the AI page remembers of a project: four keys, one project each, nothing else', () => {
  assert.deepEqual(aiStorageKeys('p1'), {
    open: 'openfilm.ai.open:p1',
    tab: 'openfilm.ai.tab:p1',
    workflow: 'openfilm.ai.workflow:p1',
    previewSplit: 'openfilm.ai.previewSplit:p1',
  });
  assert.notEqual(aiStorageKeys('p1').open, aiStorageKeys('p2').open);
});
