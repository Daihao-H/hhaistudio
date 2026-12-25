import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * 反推提示词落地契约：与文本优化链路分离（视觉模型读图，本机 1.5B 纯文本不动），画布有清晰的入口与串联。
 */
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('反推组件与 API：调独立视觉反推接口，不调用文本优化接口或本机 IPC', () => {
  const comp = read('./ReversePromptButton.tsx');
  const apiSrc = read('../api.ts');
  assert.match(apiSrc, /aiPromptReverse:\s*\(body:\s*\{[^}]*refs:\s*string\[\]/);
  assert.match(apiSrc, /'ai\/prompt\/reverse'/);
  assert.match(comp, /api\.aiPromptReverse\(/);
  assert.doesNotMatch(comp, /aiPromptOptimize|promptOptimizer\.optimize|studioHost/);
});

test('画布图片节点两处入口：文件节点工具栏反推后可一键生成新节点；图片生成节点可反推参考图填入 prompt', () => {
  const panels = read('./canvas/panels.tsx');
  assert.match(panels, /data-reverse-trigger/);
  assert.match(panels, /data-reverse-to-make/);
  assert.match(panels, /board\.spawn\(id, 'image', \{ prompt: reverse\.result \}\)/, '拿去生图：spawn 带反推 prompt 的新图片节点');
  assert.match(panels, /file\.kind === 'image' \? \([\s\S]{0,400}<ReverseImageAction/);
  assert.match(panels, /optimizeMedia === 'image' \? \(\s*<ReversePromptButton/);
  assert.match(panels, /<ReversePromptButton[\s\S]{0,240}onApply=\{\(next\) => prompt\.set\(next\)\}/);
});

test('反推相关五语文案齐全，noVision 不再指向已删除的设置页', () => {
  for (const lang of ['zh-CN', 'en', 'es', 'ja', 'ko']) {
    const src = read(`../i18n/${lang}.ts`);
    for (const key of ['reversePrompt', 'reversePromptHint', 'reversePromptNeedImage', 'reverseToMake']) {
      assert.ok(src.includes(`${key}:`), `${lang} 缺 ${key}`);
    }
    const i = src.indexOf('noVision:');
    const line = src.slice(i, src.indexOf('\n', i));
    assert.ok(!line.includes('Prompt assistant') && !line.includes('提示词助手'), `${lang} noVision 还指向已删设置页`);
  }
});
