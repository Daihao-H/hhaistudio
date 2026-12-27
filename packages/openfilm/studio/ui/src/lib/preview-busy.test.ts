/**
 * P0-1 — 生成中让出像素（lib/preview-prefs 的 `setGenerationBusy`）：出图/出歌/转写时预览画一半，
 * 生成结束像素还回来；手选过的档位照旧优先。
 *
 * 单独一份文件：这份状态在模块里是全局的，跟「预算降级」那份测试混在同一进程里会互相看到对方的人选标记。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, String(value)); },
  removeItem: (key: string) => { store.delete(key); },
  clear: () => { store.clear(); },
  key: (index: number) => [...store.keys()][index] ?? null,
  get length() { return store.size; },
} as Storage;

const { readPreviewResolution, setGenerationBusy, setPreviewDegraded, writePreviewResolution } = await import('./preview-prefs.ts');

test('idle: the whole picture', () => {
  setPreviewDegraded(false);
  setGenerationBusy(false);
  assert.equal(readPreviewResolution(), 1);
});

test('a generation running draws at half, and stopping it gives the pixels back', () => {
  setGenerationBusy(true);
  assert.equal(readPreviewResolution(), 0.5, 'busy: half, the same as a tight budget');
  setGenerationBusy(false);
  assert.equal(readPreviewResolution(), 1, 'idle again: the whole picture');
});

test('a tight budget and a running generation do not stack into a quarter', () => {
  setPreviewDegraded(true);
  setGenerationBusy(true);
  assert.equal(readPreviewResolution(), 0.5);
  setPreviewDegraded(false);
  setGenerationBusy(false);
});

test('a level picked by hand wins over a running generation too, and over the budget', () => {
  assert.equal(writePreviewResolution(0.25), 0.25);
  setGenerationBusy(true);
  assert.equal(readPreviewResolution(), 0.25);
  setPreviewDegraded(true);
  assert.equal(readPreviewResolution(), 0.25);
  setGenerationBusy(false);
  setPreviewDegraded(false);
});
