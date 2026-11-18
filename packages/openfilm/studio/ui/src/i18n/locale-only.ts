/**
 * 只保留中文的构建开关。
 *
 * 由 vite 的 `define` 注入（`__HHAI_LOCALE_ONLY__`）：打开时它是 true，源码里只走中文的分支被常量折叠掉，
 * 其余四个词包（en/es/ja/ko）不进模块图，产物里也就没有它们。源码词包文件一个都不删——
 * 关掉这个开关重新构建，多语言原样回来。
 *
 * 开关本身单独放一个文件：别处（lib/whats-new.ts）也要用它，而那里不能用 `@/i18n` 的别名
 * （node --test 跑测试时不认识这个别名，只有相对路径认得）。
 */
declare const __HHAI_LOCALE_ONLY__: boolean | undefined;

/** 这次构建只带简体中文吗。 */
export const LOCALE_ONLY = typeof __HHAI_LOCALE_ONLY__ !== 'undefined' && __HHAI_LOCALE_ONLY__ === true;
