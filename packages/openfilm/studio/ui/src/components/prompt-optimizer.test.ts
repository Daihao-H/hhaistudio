/**
 * 提示词优化助手的入口契约（读源码 + 键表，同 computer-search.test.ts 的老办法）：
 * 命令面板里只有一条命令进去、对话框只有一处挂、本机模型的四条通道都在、两种语言的键一致。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zhCN } from '../i18n/zh-CN.ts';
import { en } from '../i18n/en.ts';
import { guessKind, PROMPT_KIND_CHIPS } from '../lib/prompt-kind.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('对话框：输入、优化、结果、复制、安装进度都在，问的是本机模型', () => {
  const src = read('./PromptOptimizer.tsx');
  assert.match(src, /data-prompt-optimizer[\s>]/);
  assert.match(src, /data-prompt-input/);
  assert.match(src, /data-prompt-run/);
  assert.match(src, /data-prompt-output/);
  assert.match(src, /data-prompt-copy/);
  assert.match(src, /data-prompt-install/);
  assert.match(src, /optimizer\.optimize\(ask/);
  assert.match(src, /optimizer\.optimize\(ask, tone \? t\(`promptOptimizer\.tone_\$\{tone\}`\) : '', actualKind\)/);
  assert.match(src, /data-prompt-kinds/);
  assert.match(src, /PROMPT_KIND_CHIPS\.map/);
  assert.match(src, /optimizer\.install\(\)/);
  /* 装的过程中跟进度：800 ms 问一次主进程 */
  assert.match(src, /window\.setInterval\(\(\) => \{[\s\S]*?\}, 800\)/);
  /* 没有本机模型时说清「没有」，不装作能用 */
  assert.match(src, /promptOptimizer\.noHost/);
});

test('按生成类型自动判断：音乐/音效/图片/视频各走各的维度，拿不准就交给模型', () => {
  assert.deepEqual([...PROMPT_KIND_CHIPS], ['auto', 'music', 'sfx', 'image', 'video']);
  assert.equal(guessKind('写一首伤感的慢歌，72 BPM'), 'music');
  assert.equal(guessKind('a slow synth-pop song with piano'), 'music');
  assert.equal(guessKind('厚重木门合上落锁的音效'), 'sfx');
  assert.equal(guessKind('a wooden door closing foley'), 'sfx');
  assert.equal(guessKind('雨夜旧书店橱窗，暖黄灯光'), 'image');
  assert.equal(guessKind('a photo of a rainy street'), 'image');
  assert.equal(guessKind('低机位缓慢推近街角，运镜'), 'video');
  assert.equal(guessKind('a slow camera push-in shot'), 'video');
  assert.equal(guessKind('随便写点什么'), 'auto');
  /* 音效的「雨声」不能被音乐/图片的「雨夜」抢走 */
  assert.equal(guessKind('雨声和远处的雷声'), 'sfx');
});

test('入口只有命令面板那条命令，工程视图只挂一处', () => {
  const view = read('./ProjectView.tsx');
  assert.match(view, /id: 'prompt-optimize'/);
  assert.match(view, /run: \(\) => setPromptOpen\(true\)/);
  assert.match(view, /<PromptOptimizer open=\{promptOpen\}/);
  assert.match(view, /optimizer=\{studioHost\?\.promptOptimizer \?\? null\}/);
  /* 顶栏没有第二颗按钮：入口是面板里的命令 */
  assert.equal(/data-prompt-optimizer-trigger/.test(view), false);
});

test('两种语言的键一致，{model} 占位符在两边都有', () => {
  const zh = zhCN.promptOptimizer as Record<string, string>;
  const english = en.promptOptimizer as Record<string, string>;
  const keys = Object.keys(english);
  assert.ok(keys.length >= 20, `少了几条：${keys.join(',')}`);
  for (const key of keys) {
    assert.equal(typeof zh[key], 'string', `zh-CN 缺 promptOptimizer.${key}`);
    assert.ok((zh[key] ?? '').trim().length > 0, `zh-CN 的 promptOptimizer.${key} 是空串`);
    assert.equal(zh[key].includes('{model}'), english[key].includes('{model}'), `promptOptimizer.${key} 的 {model} 不一致`);
  }
});
