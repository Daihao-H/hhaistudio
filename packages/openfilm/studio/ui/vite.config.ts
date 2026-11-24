import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/* Studio's editor: built once into dist/ and served by Studio's own server (studio/server/server.mjs) */

/*
 * 只保留中文的构建开关：默认只打包简体中文，src/i18n/index.ts 里只走中文的分支，其余四个词包被常量折叠剔除。
 * HHAI_LOCALE_ONLY=0（或桌面端 release.mjs 的 --all-languages）才是多语言构建 —— 源码词包一直都在，不用重做。
 */
const localeOnly = !/^(0|false|no|off)$/i.test((process.env.HHAI_LOCALE_ONLY ?? '').trim());

/*
 * 打包时隐藏素材库的影片模板：桌面端 release.mjs 默认置 1，分类入口（library-categories.ts 的
 * __HHAI_HIDE_TEMPLATES__）随之被常量折叠掉；素材与目录由 release.mjs 从包里删掉。
 * 源码与发布源一个都不删，HHAI_HIDE_TEMPLATES=0 重建即恢复。
 */
const hideTemplates = !/^(0|false|no|off)$/i.test((process.env.HHAI_HIDE_TEMPLATES ?? '0').trim());

/*
 * 品牌外链：产品配置（packages/openfilm/product.json）里的 links 段，编译期注入。
 * 默认没有（links 段为空）—— 没有自有域名就没有这些链接，界面上也不画。
 * 域名到位后只改 product.json 这一处，再重建一次 UI 产物即可，不动任何业务组件。
 */
const brandLinks = (() => {
  try {
    /* 去掉可能的 BOM：JSON.parse 见着 BOM 会抛，那就会把整段配置当成没有 */
    const raw = readFileSync(fileURLToPath(new URL('../../product.json', import.meta.url)), 'utf8').replace(/^\uFEFF/, '');
    const product = JSON.parse(raw);
    return product?.links ?? {};
  } catch {
    return {};
  }
})();

export default defineConfig({
  root: __dirname,
  plugins: [react(), tailwind()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  /* 编译期常量：源码里只走中文的分支被折叠掉，产物里也就没有别的词包；品牌外链来自产品配置
     （注入的是一段 JSON 字符串，源码里再 JSON.parse —— 直接注入对象字面量会与 JSON.parse 打架） */
  define: { __HHAI_LOCALE_ONLY__: String(localeOnly), __HHAI_HIDE_TEMPLATES__: String(hideTemplates), __HHAI_BRAND_LINKS__: JSON.stringify(JSON.stringify(brandLinks)) },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', sourcemap: false },
});
