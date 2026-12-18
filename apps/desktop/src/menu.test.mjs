import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES, appLanguage } from './i18n/language.mjs';
import { MENU_WORDS } from './i18n/menu.mjs';
import { applicationMenuTemplate } from './menu.mjs';

function fixture(platform, packaged = true) {
  let opened = 0;
  const noop = () => {};
  const menu = applicationMenuTemplate({
    productName: 'OpenFilm', packaged, toggleChat: noop, openProject: noop,
    reload: noop, devTools: noop, openSettings: () => { opened++; },
    tabs: { open: noop, close: noop, reopen: noop, step: noop, pick: noop },
  }, platform);
  return { menu, opened: () => opened };
}
for (const platform of ['darwin', 'win32', 'linux']) {
  for (const packaged of [true, false]) {
    test(`Settings is discoverable and has its native accelerator on ${platform}, packaged=${packaged}`, () => {
      const f = fixture(platform, packaged);
      const parent = f.menu.find((item) => item.label === (platform === 'darwin' ? 'OpenFilm' : 'File'));
      const settings = parent.submenu.find((item) => item.label === 'Settings…');
      assert.equal(settings.accelerator, 'CmdOrCtrl+,');
      assert.notEqual(settings.enabled, false);
      settings.click();
      assert.equal(f.opened(), 1);
      assert.equal(f.menu.flatMap((item) => Array.isArray(item.submenu) ? item.submenu : []).filter((item) => item.label === 'Settings…').length, 1);
    });
  }
}

test('macOS puts Settings before Services, with no update items in between', () => {
  const { menu } = fixture('darwin', true);
  const items = menu.find((item) => item.label === 'OpenFilm').submenu;
  const settings = items.findIndex((item) => item.label === 'Settings…');
  const services = items.findIndex((item) => item.role === 'services');
  assert.equal(items[0].role, 'about');
  assert.equal(items[settings - 1].type, 'separator');
  assert.equal(items[settings + 1].type, 'separator');
  assert.equal(services, settings + 2);
  assert.equal(settings, 2);
});

const noop = () => {};
const build = (language, platform, { packaged = false } = {}) => applicationMenuTemplate({
  productName: 'OpenFilm', packaged, language, toggleChat: noop, openProject: noop, reload: noop, devTools: noop, openSettings: noop,
  tabs: { open: noop, close: noop, reopen: noop, step: noop, pick: noop },
}, platform);
/** every item the menu bar shows, submenus included (separators and the hidden ⌘1–⌘9 left out) */
const shown = (items) => items.flatMap((item) => (item.type === 'separator' || item.visible === false ? []
  : [item, ...(Array.isArray(item.submenu) ? shown(item.submenu) : [])]));

test('the menu speaks the page\'s language, else the system\'s as Studio picks it', () => {
  assert.equal(appLanguage('zh-CN', ['en-US']), 'zh-CN');
  assert.equal(appLanguage(null, ['en-US', 'zh-Hans-US']), 'en');
  assert.equal(appLanguage(null, ['zh-Hans-CN', 'en-US']), 'zh-CN');
  assert.equal(appLanguage(null, ['zh-Hant-TW', 'ja-JP']), 'ja');
  assert.equal(appLanguage('fr', ['ko-KR']), 'ko');
  assert.equal(appLanguage(undefined, ['es-MX']), 'es');
  assert.equal(appLanguage(null, ['de-DE']), 'en');
  assert.equal(appLanguage(null), 'en');
  const [app, file] = build('zh-CN', 'darwin');
  assert.equal(app.label, 'OpenFilm');
  assert.equal(file.label, '文件');
  assert.deepEqual(shown(app.submenu).map((item) => item.label), ['关于 OpenFilm', '设置…', '服务', '隐藏 OpenFilm', '隐藏其他', '全部显示', '退出 OpenFilm']);
  assert.equal(build('xx', 'darwin')[1].label, 'File');
});

test('every language names every item, Electron\'s role items too, on macOS and elsewhere', () => {
  const keys = Object.keys(MENU_WORDS.en).sort();
  assert.deepEqual(Object.keys(MENU_WORDS).sort(), [...LANGUAGES].sort());
  const used = new Set();
  for (const language of LANGUAGES) {
    const words = MENU_WORDS[language];
    assert.deepEqual(Object.keys(words).sort(), keys, language);
    for (const key of keys) assert.ok(words[key].trim(), `${language} ${key}`);
    const named = new Map(Object.entries(words).map(([key, text]) => [text.replaceAll('{name}', 'OpenFilm'), key]));
    for (const platform of ['darwin', 'win32']) {
      const template = build(language, platform);
      if (platform === 'darwin') assert.equal(template[0].label, 'OpenFilm');
      for (const item of shown(platform === 'darwin' ? template.slice(1) : template).concat(platform === 'darwin' ? shown(template[0].submenu) : [])) {
        assert.ok(named.has(item.label), `${language} ${platform}: "${item.label}" (${item.role ?? 'item'}) is not in its words`);
        used.add(named.get(item.label));
      }
    }
  }
  /* 只有 Beta 版更新没有入口（本版没有 beta 通道）；检查更新与「帮助」现在真的在菜单里 */
  const unused = ['betaUpdates'];
  assert.deepEqual([...used, ...unused].sort(), keys, 'every word but the beta one is used');
});

test('「检查更新…」只作为「帮助」下的一项出现，点它就是去查版本', () => {
  let checked = 0;
  const template = applicationMenuTemplate({
    productName: 'OpenFilm', packaged: true, language: 'zh-CN', toggleChat: noop, openProject: noop, reload: noop,
    devTools: noop, openSettings: noop, checkUpdates: () => { checked++; },
    tabs: { open: noop, close: noop, reopen: noop, step: noop, pick: noop },
  }, 'win32');
  const helps = template.filter((item) => item.label === '帮助');
  assert.equal(helps.length, 1, 'one Help menu');
  const items = shown(helps[0].submenu);
  assert.deepEqual(items.map((item) => item.label), ['检查更新…']);
  items[0].click();
  assert.equal(checked, 1);
  /* Windows 的「文件」里不放：一个「检查更新」就够，不重复造入口 */
  const file = template.find((item) => item.label === '文件');
  assert.ok(!shown(file.submenu).some((item) => item.label === '检查更新…'));
  /* 每种语言里它都叫得上名 */
  for (const language of LANGUAGES) {
    const said = shown(build(language, 'win32').find((item) => item.label === MENU_WORDS[language].help).submenu).map((item) => item.label);
    assert.deepEqual(said, [MENU_WORDS[language].checkForUpdates], language);
  }
  assert.ok(!shown(build('es', 'darwin', { packaged: true })).some((item) => /herramientas/i.test(item.label)), '打包版没有开发者工具');
});
