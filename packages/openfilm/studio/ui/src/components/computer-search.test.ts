/**
 * 放大镜改成「搜这台电脑」（Everything）之后，界面上该有的东西与不该有的东西。
 *
 * 用的是读源码 + 五语种键表的老办法（同 screen-record.test.ts）：这些位置是入口的契约，
 * 挪掉就会有人找不到搜索；键缺一条就会有人看见 `media.searchMachine…` 这样的原文。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zhCN } from '../i18n/zh-CN.ts';
import { en } from '../i18n/en.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { es } from '../i18n/es.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('结果列表：回到工程素材、三类 chip、加入、状态说明都在', () => {
  const src = read('./ComputerSearch.tsx');
  assert.match(src, /data-computer-search=""/);
  assert.match(src, /data-computer-search-back=""/);
  assert.match(src, /data-computer-kind=\{kind\}/);
  assert.match(src, /data-computer-add=\{hit\.path\}/);
  assert.match(src, /data-computer-note=\{note\}/);
  /* 等字停下来再问，不是每敲一个字问一次 */
  assert.match(src, /setTimeout\(\(\) => \{ void run\(\); \}, 320\)/);
  /* 先发的慢回答不许盖掉后发的 */
  assert.match(src, /mine === seq\.current/);
  /* 三类全关时说一句，不留空白 */
  assert.match(src, /'noKind'/);
  /* 没装 / 没开时的那一下：装上没开就拉起来，没装就开下载页；老程序没有 setup 就不显示 */
  assert.match(src, /data-computer-fix=\{note\}/);
  assert.match(src, /search\.setup/);
  assert.match(src, /searchMachineGetEverything/);
  assert.match(src, /searchMachineOpenEverything/);
  /* 没装的那一下是「一键下载」：按 note 分派 launch / install，而不是两颗长得一样的东西 */
  assert.match(src, /searchMachineInstallEverything/);
  assert.match(src, /which === 'notRunning' \? 'launch' : 'install'/);
});

test('素材面板：打上字多一行「在本机搜索」，Enter 进去，进去后藏面包屑', () => {
  const src = read('./MediaPool.tsx');
  assert.match(src, /data-media-machine-entry=""/);
  assert.match(src, /media\.searchMachineEntry/);
  assert.match(src, /e\.key === 'Enter' && computer && !machine && query\.trim\(\)/);
  assert.match(src, /\{machine && computer \? \(/);
  assert.match(src, /<ComputerSearch/);
  /* 还在工程素材时那段网格不多包一层，进去时整段让位给结果列表 */
  assert.match(src, /\) : \(\s*<>\s*\{marquee \? \(/);
});

test('工程视图把本机搜索交给素材面板（跟录屏桥一样的可选写法）', () => {
  const src = read('./ProjectView.tsx');
  assert.match(src, /computer=\{studioHost\?\.computerSearch \?\? null\}/);
});

test('五语种的这十几条键都在，占位符一致', () => {
  const base = Object.keys(zhCN.media as Record<string, string>).filter((key) => key.startsWith('searchMachine'));
  assert.ok(base.length >= 16, `少了几条：${base.join(',')}`);
  for (const [locale, table] of [['en', en], ['ja', ja], ['ko', ko], ['es', es]] as const) {
    const media = table.media as Record<string, string>;
    for (const key of base) {
      assert.equal(typeof media[key], 'string', `${locale} 缺 media.${key}`);
      assert.ok((media[key] ?? '').trim().length > 0, `${locale} 的 media.${key} 是空串`);
      const wantQ = (zhCN.media as Record<string, string>)[key].includes('{q}');
      assert.equal(media[key].includes('{q}'), wantQ, `${locale} 的 media.${key} 的 {q} 与中文不一致`);
      const wantName = (zhCN.media as Record<string, string>)[key].includes('{name}');
      assert.equal(media[key].includes('{name}'), wantName, `${locale} 的 media.${key} 的 {name} 与中文不一致`);
    }
  }
});

test('结果里没有第四类：面板不出现「其他」这一类', () => {
  const src = read('./ComputerSearch.tsx');
  assert.equal(/data-computer-kind="(doc|other|file)"/.test(src), false);
  assert.match(src, /SEARCH_KINDS\.map/);
});
