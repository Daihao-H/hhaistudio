/**
 * The AI page's own logic: the layout it starts from, what a task event and a reconnect leave behind, what a run
 * is made from, and the seeds a batch is derived from (方案二 §1.3 D-V1, §2.3, §2.6).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_MIN_CATALOG,
  AI_MIN_INPUT,
  DEFAULT_AI_WORKSPACE,
  aiAssistantError,
  aiCatalogFrom,
  aiCategoriesFor,
  aiCardOfTask,
  aiEventReduce,
  aiInputsFor,
  aiMediaOfMake,
  aiParamDefault,
  aiParamsFor,
  aiParamsOf,
  aiPrefsRead,
  aiPrefsWrite,
  aiSeedOf,
  aiSeedsOf,
  aiTasksFrom,
  aiTaskEnded,
  aiTabId,
} from './ai-page.ts';
import { BUILTIN_WORKFLOWS, aiStorageKeys } from './ai-workflows.ts';
import type { AITask, CanvasMade, FolderEvent } from '../api.ts';

const task = (over: Partial<AITask> = {}): AITask => ({
  taskId: 't1', state: 'running', channel: 'local-comfyui', workflowId: 'w', projectId: 'p',
  progress: null, stage: null, at: 1000, ...over,
});

const made = (over: Partial<CanvasMade> = {}): CanvasMade => ({ path: 'assets/image/a.png', make: 'image', at: 1, ...over });

test('the page starts from the canvas’s shape: the film is not here, the preview takes the room', () => {
  assert.equal(DEFAULT_AI_WORKSPACE.timeline, false);
  assert.equal(DEFAULT_AI_WORKSPACE.inspector, false);
  assert.equal(DEFAULT_AI_WORKSPACE.chat, false);
  assert.equal(DEFAULT_AI_WORKSPACE.library, false);
  /* the preview takes what the input and the catalog do not */
  assert.ok(DEFAULT_AI_WORKSPACE.inputSplit + DEFAULT_AI_WORKSPACE.catalogSplit < 1);
  assert.ok(AI_MIN_CATALOG > 0 && AI_MIN_INPUT > 0);
});

test('a task event replaces the task it is about and leaves the others alone', () => {
  const first = task({ taskId: 'a', state: 'queued' });
  const second = task({ taskId: 'b', state: 'running' });
  const after = aiEventReduce({ tasks: [first, second], results: [] }, { type: 'ai-task', task: task({ taskId: 'a', state: 'done' }) });
  assert.equal(after.tasks.length, 2);
  assert.equal(after.tasks.find((one) => one.taskId === 'a')?.state, 'done');
  assert.equal(after.tasks.find((one) => one.taskId === 'b')?.state, 'running');
});

test('a task that is new is put in front, and an event that is not the AI page’s changes nothing', () => {
  const after = aiEventReduce({ tasks: [], results: [] }, { type: 'ai-task', task: task({ taskId: 'new' }) });
  assert.equal(after.tasks[0]?.taskId, 'new');
  const untouched = aiEventReduce(after, { type: 'history' });
  assert.equal(untouched, after);
});

test('a result is told once: the same file noted twice is still one result', () => {
  const once = aiEventReduce({ tasks: [], results: [] }, { type: 'ai-made', made, taskId: 't1' });
  assert.equal(once.results.length, 1);
  const twice = aiEventReduce(once, { type: 'ai-made', made, taskId: 't1' });
  assert.equal(twice.results.length, 1);
  assert.equal(twice, once);
});

test('after a reconnect the server’s own answer wins', () => {
  const before = [task({ taskId: 'a', state: 'running' }), task({ taskId: 'b', state: 'running' })];
  const after = aiTasksFrom([task({ taskId: 'a', state: 'done' })], before);
  assert.equal(after.length, 2);
  assert.equal(after.find((one) => one.taskId === 'a')?.state, 'done');
});

test('a task the server no longer knows is marked as having timed out, and one that is over is left as it is', () => {
  const before = [task({ taskId: 'a', state: 'running' }), task({ taskId: 'b', state: 'failed' })];
  const after = aiTasksFrom([], before);
  assert.equal(after.find((one) => one.taskId === 'a')?.state, 'timeout');
  assert.equal(after.find((one) => one.taskId === 'b')?.state, 'failed');
  assert.equal(aiTaskEnded({ state: 'timeout' }), true);
  assert.equal(aiTaskEnded({ state: 'running' }), false);
});

test('the catalog keeps the built-in cards even when the server has none of its own yet', () => {
  const fromNothing = aiCatalogFrom(null, 'image');
  assert.ok(fromNothing.length >= 1);
  assert.ok(fromNothing.some((one) => one.id === 'kook-krea2-real-fantasy'));
  const imported = aiCatalogFrom([{ ...BUILTIN_WORKFLOWS[0]!, id: 'custom:abcd1234', name: 'Mine', media: 'image', category: 'krea2', summary: '', defaults: {}, platforms: ['local-comfyui'], custom: true }], 'image');
  assert.equal(imported.length, fromNothing.length + 1);
  assert.ok(imported.some((one) => one.id === 'custom:abcd1234'));
});

test('a card the server also has is not listed twice', () => {
  const imported = aiCatalogFrom([BUILTIN_WORKFLOWS[0]!], 'image');
  assert.equal(imported.filter((one) => one.id === BUILTIN_WORKFLOWS[0]!.id).length, 1);
});

test('the categories of a tab are the ones its cards are in, in order', () => {
  const categories = aiCategoriesFor('video', BUILTIN_WORKFLOWS);
  assert.ok(categories.length >= 1);
  assert.ok(!categories.includes('krea2'));
});

test('each tab asks for the parameters it needs: a video wants a length, a picture does not', () => {
  const picture = aiParamsFor('image').map((one) => one.key);
  const video = aiParamsFor('video').map((one) => one.key);
  const sound = aiParamsFor('audio').map((one) => one.key);
  assert.ok(picture.includes('size'));
  assert.ok(!picture.includes('seconds'));
  assert.ok(video.includes('seconds'));
  assert.ok(video.includes('ratio'));
  assert.ok(sound.includes('seconds'));
  assert.ok(!sound.includes('ratio'));
});

test('a card’s own defaults fill the parameters the page does not set', () => {
  const card = BUILTIN_WORKFLOWS.find((one) => one.media === 'video')!;
  const params = aiParamsOf(card, 'video');
  assert.equal(params.size, card.defaults.size);
  assert.equal(aiParamDefault({ key: 'x', kind: 'select', labelKey: 'ai.input.size', options: ['a', 'b'] }), 'a');
  assert.equal(aiParamDefault({ key: 'x', kind: 'number', labelKey: 'ai.input.batch', min: 2 }), 2);
});

test('a run is made from the prompt, the parameters and what the card says that the page did not', () => {
  const card = BUILTIN_WORKFLOWS.find((one) => one.category === 'image-upscale')!;
  const inputs = aiInputsFor(card, { batch: 2, seed: 7 }, 'a cat');
  assert.equal(inputs.prompt, 'a cat');
  assert.equal(inputs.batch, 2);
  assert.equal(inputs.seed, 7);
  /* the card's own default fills in only what the page did not */
  assert.equal(inputs.scale, card.defaults.scale);
  assert.notEqual(card.defaults.scale, undefined);
});

test('the seeds of a batch are derived the way the server derives them', () => {
  const batch = { size: 3, seed: 100, seedStep: 2 };
  assert.equal(aiSeedOf(batch, 0), 100);
  assert.equal(aiSeedOf(batch, 1), 106);
  assert.deepEqual(aiSeedsOf(batch), [100, 106, 112]);
});

test('a made thing belongs to the tab of its kind, and a voice is a sound', () => {
  assert.equal(aiMediaOfMake('image'), 'image');
  assert.equal(aiMediaOfMake('video'), 'video');
  assert.equal(aiMediaOfMake('sfx'), 'audio');
  assert.equal(aiMediaOfMake('music'), 'audio');
  assert.equal(aiMediaOfMake('tts'), 'audio');
});

test('the prompt assistant that is not connected yet is told apart from one that failed', () => {
  assert.equal(aiAssistantError({ status: 404 }), 'not-connected');
  assert.equal(aiAssistantError({ status: 501 }), 'not-connected');
  assert.equal(aiAssistantError({ status: 500 }), 'failed');
  assert.equal(aiAssistantError(new Error('offline')), 'failed');
});

test('the tab’s own id is one per browser tab, and it is remembered', () => {
  const first = aiTabId();
  assert.ok(first.length > 0);
  assert.equal(aiTabId(), first);
});

test('what the page was left like is read back and written down', () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => { kept.set(key, value); },
  };
  aiPrefsWrite('p1', { media: 'video', workflowId: 'kook-krea2-real-fantasy', inputSplit: 0.4 }, storage);
  const read = aiPrefsRead('p1', storage);
  assert.equal(read.media, 'video');
  assert.equal(read.workflowId, 'kook-krea2-real-fantasy');
  assert.ok(Math.abs(read.inputSplit - 0.4) < 0.01);
  /* the split is kept as the preview's share, as the table says */
  assert.equal(Number(kept.get(aiStorageKeys('p1').previewSplit)), 0.6);
  /* a project that was never left here starts from the default */
  const fresh = aiPrefsRead('p2', storage);
  assert.equal(fresh.media, 'image');
  assert.equal(fresh.workflowId, null);
  assert.equal(fresh.inputSplit, DEFAULT_AI_WORKSPACE.inputSplit);
  /* the 3D tab is remembered too, and the values earlier versions wrote are still read */
  aiPrefsWrite('p3', { media: '3d' }, storage);
  assert.equal(aiPrefsRead('p3', storage).media, '3d');
  aiPrefsWrite('p4', { media: 'audio' }, storage);
  assert.equal(aiPrefsRead('p4', storage).media, 'audio');
  kept.set(aiStorageKeys('p5').tab, 'not-a-tab');
  assert.equal(aiPrefsRead('p5', storage).media, 'image');
});

test('a task says which card it was made from, and the page finds that card in its own list', () => {
  const catalog = [{ id: 'kook-krea2-real-fantasy', media: 'image', category: 'krea2', summary: 's', defaults: { prompt: '' }, platforms: ['local-comfyui'], custom: false }];
  assert.equal(aiCardOfTask({ workflowId: 'kook-krea2-real-fantasy' }, catalog)?.id, 'kook-krea2-real-fantasy');
  /* a card the page does not have (an imported one that was deleted) is not made up */
  assert.equal(aiCardOfTask({ workflowId: 'custom:abcd1234' }, catalog), null);
});
