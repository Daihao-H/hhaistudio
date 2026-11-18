/**
 * 只保留中文的构建（HHAI_LOCALE_ONLY=1）下，导出的默认平台与草稿软件必须是中文那一支。
 *
 * 这个开关是模块加载时读一次的（i18n/locale-only.ts），所以开关要在 import 之前设上 —— 静态 import 会被提升，
 * 只能动态 import。单独一个文件跑，免得这个全局变量漏给别的测试（node --test 每个文件一个进程）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

(globalThis as Record<string, unknown>).__HHAI_LOCALE_ONLY__ = true;

const i18n = await import('../i18n/index.ts');
const spec = await import('./export-spec.ts');
const links = await import('./product-links.ts');

test('只保留中文的构建：界面语言恒为简体中文', () => {
  assert.equal(i18n.LOCALE_ONLY, true, '开关没打开，下面的断言就不是在测中文-only 构建');
  assert.deepEqual(i18n.LANGUAGES.map((l) => l.code), ['zh-CN'], '语言表只剩简体中文');
  for (const tag of ['en-US', 'ja-JP', 'ko-KR', 'es-MX', 'zh-Hant-TW']) {
    assert.equal(i18n.languageFor([tag]), 'zh-CN', `${tag} 也落到简体中文`);
  }
});

test('只保留中文的构建：导出的默认平台是哔哩哔哩，草稿软件是剪映', () => {
  /* 与 ExportCenter 同一取法：语言来自 useLanguage()，中文-only 下它恒为 zh-CN */
  const language = i18n.languageFor(['en-US']);
  assert.equal(spec.defaultPlatformFor(language), 'bilibili', '导出渠道护栏：默认平台必须落 bilibili');
  assert.equal(spec.knownDraftAppFor(language), 'jianying', 'known 必须恒 jianying');
});

test('只保留中文的构建：本机只装了 CapCut 仍导 CapCut 草稿（四级回落链不许简化）', () => {
  const known = spec.knownDraftAppFor(i18n.languageFor(['en-US']));
  assert.equal(known, 'jianying');
  /* 只装了 CapCut：落到 capcut —— 把回落链简化成 known 就会在这里挂 */
  assert.equal(spec.draftAppFor(known, { jianying: false, capcut: true }), 'capcut');
  /* 两个都装了 / 只装了剪映 / 都没装 → 说本语言叫的那个 */
  assert.equal(spec.draftAppFor(known, { jianying: true, capcut: true }), 'jianying');
  assert.equal(spec.draftAppFor(known, { jianying: true, capcut: false }), 'jianying');
  assert.equal(spec.draftAppFor(known, { jianying: false, capcut: false }), 'jianying');
});

/* 创作者渠道来自品牌配置（默认没有），所以这里另给一份：护栏测的是过滤表达式本身，不是配置 */
const FAKE_CHANNELS = [
  { id: 'rednote', href: 'https://example.com/rednote' },
  { id: 'bilibili', href: 'https://example.com/bilibili' },
  { id: 'douyin', href: 'https://example.com/douyin' },
  { id: 'instagram', href: 'https://example.com/instagram' },
  { id: 'youtube', href: 'https://example.com/youtube' },
];

test('只保留中文的构建：创作者渠道五个全在（小红书/B站/抖音/IG/YT）', () => {
  const ids = links.creatorChannels(i18n.languageFor(['en-US']), FAKE_CHANNELS).map((c) => c.id);
  assert.deepEqual(ids, ['rednote', 'bilibili', 'douyin', 'instagram', 'youtube'], '过滤表达式被删掉/改错就会少渠道');
});

/*
 * 另一侧：多语言构建（同源码，HHAI_LOCALE_ONLY=0）必须仍走非中文那一支。
 * 只测纯函数的英文臂 —— 同一个进程里 i18n 的开关已经是 true（模块只读一次），不能靠它。
 */
test('多语言构建的英文那一支仍在：YouTube 与 CapCut', () => {
  assert.equal(spec.defaultPlatformFor('en'), 'youtube');
  assert.equal(spec.knownDraftAppFor('en'), 'capcut');
  assert.equal(spec.draftAppFor('capcut', { jianying: true, capcut: false }), 'jianying', '只装了剪映就落剪映');
  const ids = links.creatorChannels('en', FAKE_CHANNELS).map((c) => c.id);
  assert.deepEqual(ids, ['instagram', 'youtube'], '英文下只留两个国际渠道');
});
