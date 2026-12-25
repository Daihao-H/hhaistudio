/**
 * 「优化提示词」内嵌按钮契约：
 * 1. 按钮组件只有一条推理链路（api.aiPromptOptimize → 服务端固定本机 Qwen2.5-1.5B 与技能），带单步撤销；
 * 2. 画布图片/视频/音乐/音效节点面板挂对应 media，tts 台词框不挂；
 * 3. 音效生成的描述框、音乐生成的风格框、在线音乐提示词框都挂上各自的类型；
 * 4. 纯函数 promptMediaForMake 直接跑真函数断言。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { promptMediaForMake } from '../lib/prompt-kind.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('promptMediaForMake：四类生成节点各有方向，台词与 Seed Audio 不挂', () => {
  assert.equal(promptMediaForMake('image'), 'image');
  assert.equal(promptMediaForMake('video'), 'video');
  assert.equal(promptMediaForMake('music'), 'music');
  assert.equal(promptMediaForMake('sfx'), 'sfx');
  assert.equal(promptMediaForMake('tts'), null);
  assert.equal(promptMediaForMake('seed-audio'), null);
  assert.equal(promptMediaForMake('unknown'), null);
});

test('共享按钮：走 api.aiPromptOptimize 并透传 signal/projectId，错误按 promptErrorInfo(code) 本地化，可撤销', () => {
  const src = read('./PromptOptimizeButton.tsx');
  assert.match(src, /api\.aiPromptOptimize\(/);
  assert.match(src, /\{ text: ask, media,/);
  assert.match(src, /signal: ctrl\.signal/);
  assert.match(src, /promptErrorInfo\(e\)/);
  assert.match(src, /t\(info\.i18nKey\)/);
  assert.doesNotMatch(src, /studioHost\?\.promptOptimizer|optimizer\.optimize/);
  assert.match(src, /data-prompt-optimize-run=""/);
  assert.match(src, /data-prompt-optimize-undo=""/);
  assert.match(src, /onApply\(before\)/);
  assert.doesNotMatch(src, /onOpenSettings|settings\.sections\.prompt-assistant/);
});

test('画布面板：图片/视频/音乐/音效输入框上方嵌入对应类型的优化按钮，回填 useDraft.set', () => {
  const src = read('./canvas/panels.tsx');
  assert.match(src, /import \{ PromptOptimizeButton \} from '\.\.\/PromptOptimizeButton';/);
  assert.match(src, /const optimizeMedia = promptMediaForMake\(data\.make\);/);
  assert.match(src, /data-canvas-prompt-optimize=\{optimizeMedia\}/);
  assert.match(src, /media=\{optimizeMedia\}/);
  assert.match(src, /onApply=\{\(next\) => prompt\.set\(next\)\}/);
});

test('音效生成、音乐生成与在线音乐面板各自用对 media', () => {
  const sfx = read('./library/sfx/AiGeneratePanel.tsx');
  assert.match(sfx, /verb === 'sfx' \? \([\s\S]{0,400}<PromptOptimizeButton text=\{prompt\} media="sfx"[^>]*onApply=\{\(next\) => setPrompt\(next\)\} \/>/);
  assert.match(sfx, /api\.aiPromptOptimize\(\{ text: style, media: 'music'/);

  const online = read('./library/audio/OnlineMusicPanel.tsx');
  assert.match(online, /<PromptOptimizeButton text=\{prompt\} media="music"[^>]*onApply=\{setPrompt\} \/>/);
});
