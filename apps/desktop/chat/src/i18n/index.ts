/**
 * The chat's words, in the language Studio shows: Studio says which (its <html lang>, through the app), and the
 * chat follows. `t('project.stop')` looks the path up in that language's table, then in English; a path in neither
 * comes back as itself.
 */
import React from 'react';
import { enUS } from './locales/en-US';
import { es } from './locales/es';
import { ja } from './locales/ja';
import { ko } from './locales/ko';
import { zhCN } from './locales/zh-CN';
import { lookup } from './lookup';

export type UiLocale = 'en' | 'zh-CN' | 'ja' | 'ko' | 'es';

/*
 * 只保留中文的构建开关（与 Studio 那边同一个 HHAI_LOCALE_ONLY）：打开时聊天也只有简体中文，
 * 其余四张词表在被折叠掉的死分支里，不进产物。词表源文件一个都不删，关掉开关就回来。
 */
declare const __HHAI_LOCALE_ONLY__: boolean | undefined;
const LOCALE_ONLY = typeof __HHAI_LOCALE_ONLY__ !== 'undefined' && __HHAI_LOCALE_ONLY__ === true;

const TABLES: Record<UiLocale, unknown> = LOCALE_ONLY
  ? { en: zhCN, 'zh-CN': zhCN, ja: zhCN, ko: zhCN, es: zhCN }
  : { en: enUS, 'zh-CN': zhCN, ja, ko, es };

/* 回退词表：全语言构建回退英文，只保留中文时回退到唯一的那份中文 */
const FALLBACK: unknown = LOCALE_ONLY ? zhCN : enUS;

let language: UiLocale = 'en';
const listeners = new Set<() => void>();

/** Studio's language tag, as one of the chat's. The page's own `lang` is Studio's: the chat only follows it. */
export function setLanguage(tag: string) {
  const next = (Object.keys(TABLES) as UiLocale[]).find((l) => l === tag) ?? (tag?.toLowerCase().startsWith('zh') ? 'zh-CN' : (Object.keys(TABLES) as UiLocale[]).find((l) => l === tag?.split('-')[0]) ?? 'en');
  if (next === language) return;
  language = next;
  for (const listener of listeners) listener();
}

const subscribe = (on: () => void) => { listeners.add(on); return () => { listeners.delete(on); }; };

export function useUiLocale(): UiLocale {
  return React.useSyncExternalStore(subscribe, () => language, () => 'en' as UiLocale);
}

function say(locale: UiLocale, path: string): string {
  const said = locale === 'en' ? null : lookup(TABLES[locale], path);
  return said && said !== path ? said : lookup(FALLBACK, path);
}

/** t('project.stop'), in the language shown. */
export function useT(): (path: string) => string {
  const now = useUiLocale();
  return React.useCallback((path: string) => say(now, path), [now]);
}

/** The same outside a component (an error made in lib/), in the language shown now. */
export function translate(path: string): string {
  return say(language, path);
}
