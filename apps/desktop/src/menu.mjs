/**
 * Pure native menu template, built by Electron in main.mjs, in Studio's language. Studio's editing shortcuts stay in
 * its page.
 */
import { MENU_WORDS } from './i18n/menu.mjs';

/**
 * `language`: one of Studio's (i18n/language.mjs `appLanguage`). Every item is named in it, Electron's role items too:
 * Electron names those in English whatever the system's language.
 * `tabs`: a new tab (its launcher), the one in front closed, the one closed last opened again, the next or previous,
 * the nth (9: the last).
 * @param {{ productName: string, packaged: boolean, language?: string, toggleChat: () => void, openProject: () => void, hgc?: (save: boolean) => void,
 *           reload: () => void, devTools: () => void, openSettings: () => void, recordTest?: () => void,
 *           checkUpdates?: () => void,
 *           tabs: { open: () => void, close: () => void, reopen: () => void, step: (by: number) => void, pick: (n: number) => void } }} actions
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
export function applicationMenuTemplate({ productName, packaged, language = 'en', toggleChat, openProject, hgc, reload, devTools, openSettings, recordTest, checkUpdates, tabs }, platform = process.platform) {
  const mac = platform === 'darwin';
  const words = MENU_WORDS[language] ?? MENU_WORDS.en;
  /** @param {keyof typeof MENU_WORDS.en} key */
  const say = (key) => words[key].replaceAll('{name}', productName);
  /** @type {Electron.MenuItemConstructorOptions} */
  const settings = { label: say('settings'), accelerator: 'CmdOrCtrl+,', click: openSettings };
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const editItems = [
    { role: 'undo', label: say('undo') },
    { role: 'redo', label: say('redo') },
    { type: 'separator' },
    { role: 'cut', label: say('cut') },
    { role: 'copy', label: say('copy') },
    { role: 'paste', label: say('paste') },
    ...(mac ? /** @type {Electron.MenuItemConstructorOptions[]} */ ([
      { role: 'pasteAndMatchStyle', label: say('pasteAndMatchStyle') },
      { role: 'delete', label: say('delete') },
      { role: 'selectAll', label: say('selectAll') },
      { type: 'separator' },
      {
        label: say('substitutions'),
        submenu: [
          { role: 'showSubstitutions', label: say('showSubstitutions') },
          { type: 'separator' },
          { role: 'toggleSmartQuotes', label: say('smartQuotes') },
          { role: 'toggleSmartDashes', label: say('smartDashes') },
          { role: 'toggleTextReplacement', label: say('textReplacement') },
        ],
      },
      {
        label: say('speech'),
        submenu: [
          { role: 'startSpeaking', label: say('startSpeaking') },
          { role: 'stopSpeaking', label: say('stopSpeaking') },
        ],
      },
    ]) : [
      { role: 'delete', label: say('delete') },
      { type: 'separator' },
      { role: 'selectAll', label: say('selectAll') },
    ]),
  ];
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    ...(mac ? [{
      label: productName,
      submenu: [
        { role: 'about', label: say('about') },
        { type: 'separator' },
        settings,
        { type: 'separator' },
        { role: 'services', label: say('services') },
        { type: 'separator' },
        { role: 'hide', label: say('hide') },
        { role: 'hideOthers', label: say('hideOthers') },
        { role: 'unhide', label: say('showAll') },
        { type: 'separator' },
        { role: 'quit', label: say('quit') },
      ],
    }] : []),
    {
      label: say('file'),
      submenu: [
        { label: say('newTab'), accelerator: 'CmdOrCtrl+T', click: () => tabs.open() },
        { label: say('openProject'), accelerator: 'CmdOrCtrl+O', click: openProject },
        ...(hgc ? [
          { label: language.startsWith('zh') ? '打开 HGC 工程…' : 'Open HGC project…', click: () => hgc(false) },
          { label: language.startsWith('zh') ? '保存 HGC 快照…' : 'Save HGC snapshot…', click: () => hgc(true) },
        ] : []),
        ...(!mac ? [{ type: 'separator' }, settings] : []),
        { type: 'separator' },
        { label: say('closeTab'), accelerator: 'CmdOrCtrl+W', click: () => tabs.close() },
        { label: say('reopenClosedTab'), accelerator: 'CmdOrCtrl+Shift+T', click: () => tabs.reopen() },
      ],
    },
    { label: say('edit'), submenu: editItems },
    {
      label: say('view'),
      submenu: [
        { label: say('showChat'), type: 'normal', accelerator: 'CmdOrCtrl+Shift+L', click: toggleChat },
        { type: 'separator' },
        { role: 'resetZoom', label: say('actualSize') },
        { role: 'zoomIn', label: say('zoomIn') },
        { role: 'zoomOut', label: say('zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: say('toggleFullScreen') },
        ...(process.env.HHAI_INTERNAL_RECORD === '1' && recordTest ? [
          { type: 'separator' },
          { label: '录制测试（Tools3000，30 秒）', click: recordTest },
        ] : []),
        ...(packaged ? [] : [
          { type: 'separator' },
          { label: say('reload'), accelerator: 'CmdOrCtrl+Shift+R', click: reload },
          { label: say('developerTools'), accelerator: 'Alt+CmdOrCtrl+I', click: () => devTools() },
        ]),
      ],
    },
    {
      label: say('window'),
      submenu: [
        { role: 'minimize', label: say('minimize') },
        { role: 'zoom', label: say('zoom') },
        { type: 'separator' },
        { label: say('showNextTab'), accelerator: 'Control+Tab', click: () => tabs.step(1) },
        { label: say('showPreviousTab'), accelerator: 'Control+Shift+Tab', click: () => tabs.step(-1) },
        /* ⌘1–⌘9, as in a browser: each a tab, 9 the last (hidden, so never read) */
        ...Array.from({ length: 9 }, (_, i) => ({ label: `Tab ${i + 1}`, accelerator: `CmdOrCtrl+${i + 1}`, visible: false, acceleratorWorksWhenHidden: true, click: () => tabs.pick(i + 1) })),
        ...(mac ? [{ type: 'separator' }, { role: 'front', label: say('bringAllToFront') }] : []),
      ],
    },
    {
      label: say('help'),
      submenu: [
        /* 检查更新（src/updates.mjs）：一个入口就够，具体的状态与「重启并安装」在设置 → 关于 里 */
        { label: say('checkForUpdates'), click: () => checkUpdates?.() },
      ],
    },
  ];
  return template;
}
