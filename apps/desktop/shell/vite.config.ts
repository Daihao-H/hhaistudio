import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import type { Plugin as PostcssPlugin } from 'postcss';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The app's window: one page, Studio's editor and the chat beside it, built into shell/dist and served by the app's
 * Studio as its editor (studio-process.mjs `editorDir`). Studio's sources are the open-source ones as they are.
 */
const STUDIO = join(dirname(createRequire(import.meta.url).resolve('hhai-studio/package.json')), 'studio/ui/src/');
/* with forward slashes, as Vite names files on Windows too */
const CHAT = normalizePath(fileURLToPath(new URL('../chat/src/', import.meta.url)));

/** `@/…` is the importing file's own tree: Studio's files and the chat's each name their `src` so. */
function twoTrees(): Plugin {
  return {
    name: 'openfilm-two-trees',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (!source.startsWith('@/') || !importer) return null;
      const base = normalizePath(importer).startsWith(CHAT) ? CHAT : STUDIO;
      return this.resolve(join(base, source.slice(2)), importer, { ...options, skipSelf: true });
    },
  };
}

/**
 * The chat's styles, kept to the chat: every selector applies inside `.of-chat` (its column and its layer); `:root`,
 * `html` and `body` mean the chat itself; a theme on the page reaches the chat under it. Rules only a page of the
 * chat's own needed (its title bar, the see-through column, a theme from the system, the focus ring and the timeline
 * cursor Studio already has) are left out.
 */
const scopeChat: PostcssPlugin = {
  postcssPlugin: 'openfilm-scope-chat',
  Once(root, { result }) {
    if (!normalizePath(result.opts.from ?? '').startsWith(CHAT)) return;
    root.walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes$/i.test((rule.parent as { name: string }).name)) return;
      const selectors = new Set<string>();
      for (const raw of rule.selectors) {
        const s = raw.trim();
        if (/:not\(\[data-theme\]\)|data-assets-open|openfilm-inset-titlebar|openfilm-fullscreen|tl-scrubbing|data-focus-nav/.test(s)) continue;
        const page = /^(?::root|html|body)(?![\w-])/.exec(s);
        const theme = /^\[data-theme='(?:light|dark)'\]/.exec(s);
        if (page) selectors.add(`.of-chat${s.slice(page[0].length)}`);
        else if (theme) selectors.add(`${theme[0]} .of-chat${s.slice(theme[0].length)}`);
        else selectors.add(`.of-chat ${s}`);
      }
      if (selectors.size) rule.selectors = [...selectors];
      else rule.remove();
    });
  },
};

/*
 * 只保留中文的构建开关：默认只带简体中文，Studio 的 i18n 里只走中文的分支，其余四个词包被常量折叠剔除
 * （窗口页里也内联着 Studio 的编辑器，所以这里同样要开关）。HHAI_LOCALE_ONLY=0 才是多语言构建。
 */
const localeOnly = !/^(0|false|no|off)$/i.test((process.env.HHAI_LOCALE_ONLY ?? '').trim());

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [twoTrees(), react(), tailwind()],
  css: { postcss: { plugins: [scopeChat] } },
  /* one React for both trees (each would find its own package's otherwise) */
  resolve: { dedupe: ['react', 'react-dom', 'lucide-react'] },
  /* 编译期常量：源码里只走中文的分支被折叠掉，产物里也就没有别的词包 */
  define: { __HHAI_LOCALE_ONLY__: String(localeOnly) },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', sourcemap: false },
});
