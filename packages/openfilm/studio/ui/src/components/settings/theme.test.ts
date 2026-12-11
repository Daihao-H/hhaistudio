/**
 * The third palette, `adx-like` (方案一 P3): the same semantic names with other values, so nothing in the pages has to
 * know about it. What it must not do is break the edit pages — it changes values, not components — and it must not
 * leave the light and dark sets behind.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const theme = read('theme.ts');
const modal = read('SettingsModal.tsx');
const css = read('../../globals.css');
const uiHtml = read('../../../index.html');
const bridge = readFileSync(new URL('../../../../../../../apps/desktop/shell/bridge.ts', import.meta.url), 'utf8');
const main = readFileSync(new URL('../../../../../../../apps/desktop/src/main.mjs', import.meta.url), 'utf8');
const shellHtml = readFileSync(new URL('../../../../../../../apps/desktop/shell/index.html', import.meta.url), 'utf8');

/** The text says so (the files are big, and a failed match would print all of them). */
const says = (text: string, what: string, message: string) => assert.ok(text.includes(what), `${message} — ${what}`);

test('the theme has a third palette, and it is one of the choices', () => {
  says(theme, "export type ThemeMode = 'light' | 'dark' | 'system' | 'adx-like';", 'the theme knows it');
  /* it is kept like the others, and it is read back */
  says(theme, "value === 'light' || value === 'system' || value === 'adx-like' ? value : 'dark'", 'it is read back');
  /* and it is offered in the settings */
  says(modal, "{ value: 'adx-like', label: t('settings.appearance.adxLike'), icon: <Sparkles size={15} /> }", 'it is offered');
});

test('ADX-like is a dark palette: the window is told dark, and the dark utilities are on its side', () => {
  says(theme, "nativeTheme(theme === 'adx-like' ? 'dark' : theme)", 'the window is told dark');
  says(css, "@custom-variant dark (&:where([data-theme='dark'], [data-theme='dark'] *, [data-theme='adx-like'], [data-theme='adx-like'] *));", 'the dark utilities are on its side');
});

test('the window’s buttons and first frame treat ADX-like as dark, never as light', () => {
  /* the page tells the window dark unless the page is light: a third palette is not "not dark" */
  says(bridge, "root.dataset.theme === 'light' ? 'light' : 'dark'", 'the page tells the window light only when it is light');
  says(main, "color: t === 'light' ? '#e9e9eb' : '#111114'", 'the window buttons are dark unless light');
  says(main, "theme = next === 'light' ? 'light' : 'dark'", 'the window itself is dark unless light');
  /* the theme is on the page before the first paint: ADX-like is drawn as itself, not as the light set */
  says(uiHtml, "t === 'light' ? 'light' : t === 'adx-like' ? 'adx-like' : 'dark'", 'the first frame keeps ADX-like');
  says(shellHtml, "t === 'light' ? 'light' : t === 'adx-like' ? 'adx-like' : 'dark'", 'the shell’s first frame keeps ADX-like');
});

test('ADX-like is a palette over the same names, and the light and dark sets are still there', () => {
  /* the same names, no new ones: the components ask for the names they always ask for */
  says(css, '--bg-panel: #141821;', 'the panel is remapped');
  says(css, '--accent: #7c8cff;', 'the accent is remapped');
  says(css, '--text-muted: #9ea4b4;', 'the muted words are remapped');
  /* it sits on the dark set, so it has every name the dark set has, and the two are still there */
  says(css, "[data-theme='dark'],\n[data-theme='adx-like'] {", 'it sits on the dark set');
  says(css, "[data-theme='light'] {", 'the light set is still there');
  says(css, "[data-theme='adx-like'] {", 'and so is the new one');
  /* the canvas is a page of its own: its own names are remapped too */
  says(css, "--cv-bg: #141821;", 'the canvas board is remapped');
  /* and a native list opens in the theme's own colors */
  says(css, "[data-theme='adx-like'] select { color-scheme: dark; }", 'a native list opens dark');
});
