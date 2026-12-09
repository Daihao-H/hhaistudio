import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * 这个测试钉住设置 → 提示词助手那一节的**组件侧**接线（方案一 C25）：
 *
 * 仓库的 UI 测试是**读源码做断言**，不是渲染（没有渲染设施）。所以这里钉的是「组件确实按那条规则接线」，
 * 而不是「点一下会发生什么」——交互时序由 studio/ui/src/lib/prompt-assistant-slot.test.ts 里那份纯函数钉住，
 * 服务端那一半由 studio/server/ai/prompt.test.mjs 钉住（它 import 的就是同一份纯函数）。
 *
 * 它钉住三件事，都是曾经出过真缺陷的地方：
 *  - 两栏**共用一份草稿**（提交任一栏都带着另一栏当前的内容），不是各写各的、也不是「另一栏已存的值」；
 *  - 显示判据认**裸 id 与 JSON 两种形态**：存成 JSON 之后这一组仍然要显示，下拉里显示服务 id 而不是原始 JSON 串；
 *  - 存进去的是**那份草稿**算出来的值（不是别的什么），超长就不存并说清楚为什么。
 */

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const section = read('./PromptAssistantSection.tsx');

/** 源码里有这么一段（段落的空白与换行不算）。 */
const has = (what: string, message: string) => assert.ok(section.includes(what), `${message} — ${what}`);
/** 源码里**没有**这么一段。 */
const hasNot = (what: string, message: string) => assert.ok(!section.includes(what), `${message} — 不该有 ${what}`);

test('两栏共用一份草稿：提交任一栏都带着另一栏当前的内容', () => {
  /* 草稿是 state + ref 各一份，提交那一刻读的是 ref */
  has('const comfyRef = React.useRef<ComfyDraft>', '草稿要有一份 ref（提交那一刻读它，不会丢掉还没重渲染的字）');
  has('const setDraft = (next: ComfyDraft) => { comfyRef.current = next; setComfy(next); };', '改草稿时 ref 与 state 一起改');
  /* 两栏的提交走的是同一个函数（不是各自带一个值） */
  has('onCommit={commitField}', '两栏失焦都走同一个提交函数');
  /* 提交时读的是草稿，不是「另一栏已存的值」 */
  has('const draft = comfyRef.current;', '提交时读的是草稿');
  has('commitComfy(draft);', '存的是那份草稿');
  hasNot('saveComfy(', '旧的那个「送另一栏已存的值」的写法不许还在');
});

test('两栏改的是同一份草稿的一个键', () => {
  has("onEdit={(text) => setDraft(withComfyField(comfyRef.current, 'baseUrl', text))}", '地址那栏改的是草稿的 baseUrl');
  has("onEdit={(text) => setDraft(withComfyField(comfyRef.current, 'modelId', text))}", '模型名那栏改的是草稿的 modelId');
});

test('存成 JSON 之后这一组仍然显示，下拉里显示服务 id 而不是原始 JSON 串', () => {
  has('{isComfySlot(config.optimize) ? (', '这一组的显示判据是 isComfySlot（裸 id 与 JSON 都认）');
  hasNot("config.optimize.startsWith('comfyui-qwen')", '旧的那个 startsWith 判据（对 JSON 是 false）不许还在');
  has('value={slotProvider(config.optimize)}', '下拉显示的是服务 id');
  has('options={options(language, slotProvider(config.optimize))}', '下拉的选项也按服务 id 算');
});

test('存不进去的东西不存：超长就说清楚为什么', () => {
  has('const problem = comfySlotProblem(draft);', '存之前先问能不能存');
  has("setError(t('ai.assistant.comfyTooLong'));", '存不了就说为什么');
  has('const next = assistantPatch(config, \'optimize\', comfySlotValue(draft));', '存进去的值是那份草稿算出来的');
});
