import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMFY_ID, EMPTY_COMFY, SLOT_MAX, comfyDraftOf, comfySlotProblem, comfySlotValue, isComfySlot,
  sameComfyDraft, slotProvider, withComfyField, type ComfyDraft,
} from './prompt-assistant-slot.ts';

/**
 * 这个测试钉住设置 → 提示词助手里「ComfyUI (Qwen H3)」那一档的两栏（地址、模型名）：
 *  - 两栏共用一份草稿：提交任何一栏都带着另一栏**当前**的内容（这是「填了两栏却一个字都没存进去」的根）；
 *  - 填了的东西真的存得进去：存成服务端认得的 JSON（provider / baseUrl / modelId 三个键，值都是字符串）；
 *  - 存成 JSON 之后这一组**仍然显示**（`isComfySlot` 两种形态都认），下拉里显示的是服务 id 而不是原始 JSON 串；
 *  - 只填一栏也照存，填的那一栏不丢；
 *  - 超过 prefs 的 200 字上限就不存（存进去会被截断成半截 JSON，服务端读不出来），由界面说为什么。
 *
 * 「服务端真的读得出这一段」由 studio/server/ai/prompt.test.mjs 钉住 —— 那一份测试 import 的就是这个模块。
 */

/** 一次「填一栏」：与组件里 onChange 走的是同一个函数。 */
const fill = (draft: ComfyDraft, field: 'baseUrl' | 'modelId', text: string) => withComfyField(draft, field, text);

test('two fields share one draft: committing either one carries what the other one says now', () => {
  /* 先填地址（还没提交），再填模型名 —— 提交模型名那一栏时，地址必须是输入框里正写着的那个 */
  let draft = { ...EMPTY_COMFY };
  draft = fill(draft, 'baseUrl', 'http://127.0.0.1:8188/v1');
  draft = fill(draft, 'modelId', 'Qwen3-8B');
  assert.deepEqual(draft, { baseUrl: 'http://127.0.0.1:8188/v1', modelId: 'Qwen3-8B' });

  /* 提交模型名那一栏：存进去的要有地址 —— 旧的实现送的是「地址那一栏已存的值」（空），于是退回裸 id */
  const stored = comfySlotValue(draft);
  const parsed = JSON.parse(stored) as Record<string, unknown>;
  assert.deepEqual(parsed, { provider: COMFY_ID, baseUrl: 'http://127.0.0.1:8188/v1', modelId: 'Qwen3-8B' });
  assert.notEqual(stored, COMFY_ID, 'both fields filled: it is JSON, not the bare id');
});

test('the stored string is the shape the server reads (provider / baseUrl / modelId, all strings)', () => {
  const stored = comfySlotValue({ baseUrl: '  http://127.0.0.1:8188/v1  ', modelId: ' Qwen3-8B ' });
  const parsed = JSON.parse(stored) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsed), ['provider', 'baseUrl', 'modelId']);
  for (const value of Object.values(parsed)) assert.equal(typeof value, 'string');
  assert.equal(parsed.provider, COMFY_ID);
  assert.equal(parsed.baseUrl, 'http://127.0.0.1:8188/v1', 'trimmed');
  assert.equal(parsed.modelId, 'Qwen3-8B', 'trimmed');
  /* reading it back gives the same two fields */
  assert.deepEqual(comfyDraftOf(stored), { baseUrl: 'http://127.0.0.1:8188/v1', modelId: 'Qwen3-8B' });
});

test('once it is stored as JSON the group still shows, and the select shows the service id', () => {
  const stored = comfySlotValue({ baseUrl: 'http://127.0.0.1:8188/v1', modelId: 'Qwen3-8B' });
  /* the old display test was `startsWith('comfyui-qwen')`, which is false for JSON: the group vanished */
  assert.equal(stored.startsWith(COMFY_ID), false);
  assert.equal(isComfySlot(stored), true, 'JSON form still counts as this backend');
  assert.equal(slotProvider(stored), COMFY_ID, 'the select shows the id, not the raw JSON');
  /* and the bare id is still this backend */
  assert.equal(isComfySlot(COMFY_ID), true);
  assert.equal(slotProvider(COMFY_ID), COMFY_ID);
  /* something else is not */
  assert.equal(isComfySlot('ollama'), false);
  assert.equal(isComfySlot('{"provider":"ollama","modelId":"qwen3"}'), false);
  assert.equal(isComfySlot(''), false);
  assert.equal(isComfySlot('{not json'), false);
});

test('one field filled is kept: it is stored, and the server is left to say what is missing', () => {
  const onlyAddress = comfySlotValue({ baseUrl: 'http://127.0.0.1:8188/v1', modelId: '' });
  assert.deepEqual(JSON.parse(onlyAddress), { provider: COMFY_ID, baseUrl: 'http://127.0.0.1:8188/v1' });
  assert.equal(isComfySlot(onlyAddress), true);
  const onlyModel = comfySlotValue({ baseUrl: '', modelId: 'Qwen3-8B' });
  assert.deepEqual(JSON.parse(onlyModel), { provider: COMFY_ID, modelId: 'Qwen3-8B' });
  /* nothing filled at all: just the id (the server says it needs both) */
  assert.equal(comfySlotValue(EMPTY_COMFY), COMFY_ID);
  assert.equal(comfySlotProblem(EMPTY_COMFY), null);
});

test('a value prefs would cut in half is not stored: it says why instead', () => {
  const long = comfySlotValue({ baseUrl: `http://127.0.0.1:8188/v1/${'x'.repeat(SLOT_MAX)}`, modelId: 'Qwen3-8B' });
  assert.ok(long.length > SLOT_MAX);
  assert.equal(comfySlotProblem({ baseUrl: `http://127.0.0.1:8188/v1/${'x'.repeat(SLOT_MAX)}`, modelId: 'Qwen3-8B' }), 'too-long');
  /* an ordinary one is fine */
  assert.equal(comfySlotProblem({ baseUrl: 'http://127.0.0.1:8188/v1', modelId: 'Qwen3-8B' }), null);
});

test('a draft is compared by what it says, so an untouched field is not saved twice', () => {
  const saved = comfyDraftOf(comfySlotValue({ baseUrl: 'http://127.0.0.1:8188/v1', modelId: 'Qwen3-8B' }));
  assert.equal(sameComfyDraft(saved, { baseUrl: ' http://127.0.0.1:8188/v1 ', modelId: 'Qwen3-8B ' }), true);
  assert.equal(sameComfyDraft(saved, { baseUrl: 'http://127.0.0.1:8189/v1', modelId: 'Qwen3-8B' }), false);
  assert.equal(sameComfyDraft(saved, { baseUrl: 'http://127.0.0.1:8188/v1', modelId: '' }), false);
});

test('a broken or foreign slot reads as nothing, never as a half-filled draft', () => {
  assert.deepEqual(comfyDraftOf('{nope'), EMPTY_COMFY);
  assert.deepEqual(comfyDraftOf('ollama'), EMPTY_COMFY);
  assert.deepEqual(comfyDraftOf(''), EMPTY_COMFY);
  assert.deepEqual(comfyDraftOf('{"provider":"comfyui-qwen","baseUrl":7}'), EMPTY_COMFY);
  assert.equal(slotProvider('{"baseUrl":"http://x"}'), '', 'JSON without a provider names no service');
});
