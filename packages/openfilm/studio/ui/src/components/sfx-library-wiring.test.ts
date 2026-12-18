/**
 * 音效库接线用的三个组件：画得出来、画对。
 *
 * 组件本身没法在 node 里直接 import（它们用了 `@/i18n` 这种别名），
 * 所以按仓库既有的做法（`inspector-fields.test.ts` 那样）起一个 Vite，
 * 用 `ssrLoadModule` 按应用里的方式加载，再静态渲染成 HTML 检查。
 *
 * 断言一律**与语言无关**：渲染出来的词条取决于构建时是中文表还是英文表，
 * 所以这里只查结构（按钮、选项、角色）与用户可见的关键信息（素材名、百分比）。
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));

let server: ViteDevServer | undefined;
async function load(path: string): Promise<Record<string, any>> {
  server ??= await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    // This suite only loads SSR modules. Do not crawl the browser entry while the fixture shuts down.
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: 'custom',
    logLevel: 'error',
  });
  return server.ssrLoadModule(path);
}
after(async () => { await server?.close(); });

/** 去掉标签，只留人看得见的字 */
const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, ' ');
const countOf = (markup: string, needle: RegExp): number => (markup.match(needle) ?? []).length;

test('the filter bar draws the views, the sort, and the way to open the rest', async () => {
  const { SfxFilterBar } = await load('/src/components/library/sfx/SfxFilterBar.tsx');
  const { EMPTY_LIBRARY_FILTER } = await load('/src/components/library/sfx/lib/libraryFilter.ts');
  const markup = renderToStaticMarkup(React.createElement(SfxFilterBar, {
    filter: EMPTY_LIBRARY_FILTER,
    onFilterChange: () => {},
    sortKey: 'name',
    onSortChange: () => {},
    folders: [{ path: 'kit', name: 'kit' }],
    tags: [{ tag: 'rain', count: 3 }],
  }));
  /* 五个视角：当前那个是按下的（aria-pressed="true"），其余四个是松的 */
  assert.equal(countOf(markup, /aria-pressed="true"/g), 1);
  assert.equal(countOf(markup, /aria-pressed="false"/g), 4);
  /* 排序下拉在，八个排序键 */
  assert.match(markup, /<select[^>]*>/);
  assert.equal(countOf(markup, /<option/g), 8);
  /* 「更多筛选」是收起的入口 */
  assert.match(markup, /aria-expanded="false"/);
});

test('the filter bar draws every dimension when the rest is opened', async () => {
  const { SfxFilterBar } = await load('/src/components/library/sfx/SfxFilterBar.tsx');
  const { EMPTY_LIBRARY_FILTER } = await load('/src/components/library/sfx/lib/libraryFilter.ts');
  const markup = renderToStaticMarkup(React.createElement(SfxFilterBar, {
    filter: EMPTY_LIBRARY_FILTER,
    onFilterChange: () => {},
    sortKey: 'name',
    onSortChange: () => {},
    folders: [{ path: 'kit', name: 'kit' }],
    tags: [{ tag: 'rain', count: 3 }],
    defaultOpen: true,
  }));
  /* 时长五档 + 采样率三档 + 声道两档 */
  assert.match(markup, /aria-expanded="true"/);
  assert.equal(countOf(markup, /type="number"/g), 4, '响度上下限 + 峰值位置上下限');
  /* 十七个色桶 */
  assert.equal(countOf(markup, /style="background:/g), 17);
  /* 标签 chip 在 */
  assert.match(markup, /rain/);
  /* 目录下拉在 */
  assert.equal(countOf(markup, /<select/g), 2, '排序 + 目录');
});

test('the search box says where a boolean expression went wrong', async () => {
  const { SfxSearchSuggest } = await load('/src/components/library/sfx/SfxSearchSuggest.tsx');
  const markup = renderToStaticMarkup(React.createElement(SfxSearchSuggest, {
    value: 'rain AND',
    onChange: () => {},
    error: { kind: 'danglingOperator', at: 8, word: 'and' },
  }));
  assert.match(markup, /role="alert"/);
  const text = textOf(markup);
  assert.match(text, /and/, '说的就是那个操作符');
  assert.match(text, /9/, '字符从 1 数起（第 9 个字符）');
});

test('the similar panel lists the sounds next to the one asked about', async () => {
  const { SfxSimilarPanel, toAsset } = await load('/src/components/library/sfx/SfxSimilarPanel.tsx');
  const base = {
    id: 'a', name: 'rain-a', path: 'D:/lib/rain-a.wav', kind: 'audio' as const,
    duration: 2, meta: null, createdAt: '',
  };
  const other = {
    id: 'b', name: 'rain-b', path: 'D:/lib/rain-b.wav', kind: 'audio' as const,
    duration: 2, meta: null, createdAt: '',
  };
  const markup = renderToStaticMarkup(React.createElement(SfxSimilarPanel, {
    asset: base,
    assets: [base, other],
    tags: { a: ['rain'], b: ['rain'] },
  }));
  assert.match(markup, /rain-b/, '相似的那条在');
  assert.match(markup, /62/, '按标签与时长估出来的相近度');
  assert.match(markup, /<p/, '没有指纹时会说明这是估算');
  /* 服务端的素材形状能窄化成模型层的素材 */
  assert.equal(toAsset({
    id: 'c', name: 'c', path: 'D:/lib/c.wav', folder: 'kit', kind: 'audio',
    duration: 1, size: 10, tags: [], ext: 'wav',
  }).id, 'c');
});
