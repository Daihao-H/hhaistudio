import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import tailwind from '@tailwindcss/vite';
import { chromium, type Browser, type Page } from 'playwright-core';

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));
const fixtureModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ContextMenu } from '/src/components/ContextMenu.tsx';
import '/src/globals.css';

window.menuState = { selects: [], closes: 0, bubbled: 0, pointerBubbled: 0, outside: 0 };
window.addEventListener('pointerdown', (event) => {
  if (!(event.target instanceof Element) || !event.target.closest('[role="menu"], #opener')) window.menuState.outside += 1;
}, true);
const leaf = (id, label, extra = {}) => ({ id, label, onSelect: () => window.menuState.selects.push(id), ...extra });
const params = new URLSearchParams(location.search);
const testCase = params.get('case') ?? 'deep';
const deepItems = [
  { id: 'leading', separator: true },
  { id: 'fx', label: 'FX', onSelect: () => window.menuState.selects.push('fx'), submenu: [
    { id: 'remap-leading', separator: true },
    { id: 'remap', label: '时间重映射', onSelect: () => window.menuState.selects.push('remap'), submenu: [
      { id: 'speed-leading', separator: true },
      { id: 'speed', label: '速度', onSelect: () => window.menuState.selects.push('speed'), submenu: [
        { id: 'half-leading', separator: true },
        leaf('half-action', '0.5×', { shortcut: 'H', checked: true }),
        leaf('double', '2×', { note: 'Double speed' }),
        ...Array.from({ length: 6 }, (_, i) => leaf('extra-' + i, 'Extra ' + i)),
      ] },
    ] },
  ] },
  leaf('root-leaf', 'Root action'),
  { id: 'trailing', separator: true },
];
const richItems = [
  { id: 'leading', separator: true },
  { id: 'fx', label: 'FX', icon: '✦', note: 'Effects and timing', shortcut: 'F', onSelect: () => window.menuState.selects.push('fx'), submenu: [
    { id: 'fx-leading', separator: true },
    leaf('disabled-sub', 'Unavailable submenu', {
      disabled: true, hint: 'No source', note: 'Cannot be used', shortcut: 'X', checked: false,
      submenu: [leaf('hidden-child', 'Must not open')],
    }),
    { id: 'remap', label: '时间重映射', onSelect: () => window.menuState.selects.push('remap'), submenu: [
      { id: 'remap-leading', separator: true },
      { id: 'speed', label: '速度', onSelect: () => window.menuState.selects.push('speed'), submenu: [
        { id: 'speed-leading', separator: true },
        leaf('half', '0.5×', { shortcut: 'H', checked: true, note: 'Half speed' }),
        leaf('danger-leaf', 'Destructive leaf', { danger: true, note: 'This runs', shortcut: 'D' }),
        leaf('disabled-leaf', 'Disabled leaf', { disabled: true, hint: 'Read only', note: 'Cannot run', shortcut: 'L', checked: false }),
      ] },
      leaf('reverse', 'Reverse'),
    ] },
    leaf('leaf-sub', 'Submenu leaf', { note: 'A leaf, not a parent', shortcut: 'S', checked: false }),
  ] },
  { id: 'root-gap', separator: true },
  leaf('empty', 'Empty submenu', { submenu: [] }),
  leaf('separator-only', 'Separator-only submenu', { submenu: [{ id: 'only-line', separator: true }] }),
  leaf('unusable', 'Unusable submenu', { submenu: [leaf('only-disabled', 'Only disabled', { disabled: true, hint: 'Unavailable' })] }),
  leaf('explained', 'Explained submenu', { openWhenAllDisabled: true, submenu: [
    leaf('only-disabled-explained', 'Only disabled, with why', { disabled: true, hint: 'A still cannot be remapped', note: 'Not a video' }),
  ] }),
  leaf('disabled-root', 'Disabled root', { disabled: true, hint: 'No selection', note: 'Cannot run', shortcut: 'R', checked: false }),
  leaf('root-leaf', 'Root action'),
  { id: 'trailing', separator: true },
];

function App() {
  const [open, setOpen] = React.useState(true);
  const trigger = React.useRef(null);
  const items = testCase === 'rich' ? richItems : deepItems;
  return React.createElement('div', {
    id: 'owner',
    onClick: () => { window.menuState.bubbled += 1; },
    onPointerDown: () => { window.menuState.pointerBubbled += 1; },
  },
    React.createElement('button', { id: 'opener', ref: trigger, onClick: () => setOpen(true) }, 'Open'),
    open && React.createElement(ContextMenu, {
      x: Number(params.get('x') ?? 100),
      y: Number(params.get('y') ?? 100),
      items,
      dense: params.get('dense') === '1',
      align: params.get('align') === 'end' ? 'end' : 'start',
      flipTo: params.has('flipTo') ? Number(params.get('flipTo')) : undefined,
      trigger,
      onClose: () => { window.menuState.closes += 1; setOpen(false); },
    }),
  );
}
createRoot(document.getElementById('root')).render(React.createElement(App));
`;

const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><style>html,body{margin:0;min-height:100vh}#root{padding:20px}</style></head>
<body><div id="root"></div><script type="module" src="/__context-menu-fixture.tsx"></script></body></html>`;

async function openFixture(testCase = 'deep', query: Record<string, string> = {}) {
  const server = await createServer({
    root: uiRoot,
    configFile: false,
    resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
    esbuild: { jsx: 'automatic' },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [tailwind(), {
      name: 'context-menu-test-fixture',
      resolveId(id: string) {
        if (id === '/__context-menu-fixture.tsx') return '\0context-menu-fixture';
      },
      load(id: string) {
        if (id === '\0context-menu-fixture') return fixtureModule;
      },
      configureServer(vite) {
        vite.middlewares.use('/__context-menu-test__', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(fixture);
        });
      },
    }],
  });
  await server.listen();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 }, reducedMotion: 'reduce' });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('requestfailed', (request) => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
    const params = new URLSearchParams({ case: testCase, ...query });
    await page.goto(`${server.resolvedUrls!.local[0]}__context-menu-test__?${params}`);
    await page.getByRole('menu').first().waitFor({ state: 'visible' });
    return {
      page,
      errors,
      close: async () => {
        await browser?.close();
        await server.close();
      },
    };
  } catch (error) {
    await browser?.close();
    await server.close();
    throw error;
  }
}

const waitMenus = (page: Page, count: number) => page.waitForFunction(
  (want) => document.querySelectorAll('[role="menu"]').length === want,
  count,
);
const waitFocus = (page: Page, depth: number) => page.waitForFunction(
  (want) => document.activeElement === document.querySelectorAll('[role="menu"]')[want],
  depth,
);
const activeId = (page: Page, depth: number) => page.getByRole('menu').nth(depth).getAttribute('aria-activedescendant');
const activeLabel = (page: Page, depth: number) => page.getByRole('menu').nth(depth).evaluate((el) => {
  const id = el.getAttribute('aria-activedescendant');
  return id ? document.getElementById(id)?.textContent?.replace('›', '').trim() : null;
});
const state = (page: Page) => page.evaluate(() => window.menuState);

async function openDeepPath(page: Page) {
  await page.keyboard.press('ArrowDown');
  await waitMenus(page, 2);
  await waitFocus(page, 0);
  for (let depth = 1; depth < 4; depth += 1) {
    await page.keyboard.press('ArrowRight');
    await waitMenus(page, depth + 1);
    await waitFocus(page, depth);
  }
}

test('recursive submenus open FX → 时间重映射 → 速度 and Escape returns one panel at a time', { timeout: 60_000 }, async () => {
  const { page, errors, close } = await openFixture();
  try {
    const menus = page.getByRole('menu');
    await waitFocus(page, 0);
    assert.equal(await menus.count(), 1, 'the root is the only panel initially');
    assert.equal(await menus.first().evaluate((el) => el.parentElement === document.body), true, 'the root is portaled to body');
    await page.keyboard.press('ArrowDown');
    await waitMenus(page, 2);
    assert.equal(await activeLabel(page, 0), 'FX');
    await page.keyboard.press('ArrowRight');
    await waitFocus(page, 1);
    assert.equal(await activeLabel(page, 1), '时间重映射');
    assert.equal(await menus.nth(1).evaluate((el) => el.parentElement === document.body), true, 'the submenu is portaled to body');

    await page.keyboard.press('ArrowRight');
    await waitMenus(page, 3);
    await waitFocus(page, 2);
    assert.equal(await activeLabel(page, 2), '速度');
    await page.keyboard.press('ArrowRight');
    await waitMenus(page, 4);
    await waitFocus(page, 3);
    assert.equal(await activeLabel(page, 3), '✓0.5×H');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[role="menu"]')].map((el) => {
      const id = el.getAttribute('aria-activedescendant');
      return { id, own: !!id && !!el.querySelector('#' + CSS.escape(id)) };
    })), [
      { id: 'ctxmenu-fx', own: true },
      { id: 'ctxmenu-sub-remap', own: true },
      { id: 'ctxmenu-sub-2-speed', own: true },
      { id: 'ctxmenu-sub-3-half-action', own: true },
    ], 'each layer owns a distinct active descendant');
    assert.deepEqual((await state(page)).selects, [], 'opening submenus never runs parent actions');

    for (const remaining of [3, 2, 1, 0]) {
      await page.keyboard.press('Escape');
      await waitMenus(page, remaining);
      if (remaining) await waitFocus(page, remaining - 1);
    }
    assert.equal((await state(page)).closes, 1, 'only the root Escape closes the owner menu');
    assert.deepEqual(errors, [], 'the fixture has no browser errors');
  } finally {
    await close();
  }
});

test('Left returns one layer at a time; Space and Enter select a leaf exactly once', { timeout: 60_000 }, async () => {
  const { page, close } = await openFixture();
  try {
    await openDeepPath(page);
    for (const remaining of [3, 2, 1]) {
      await page.keyboard.press('ArrowLeft');
      await waitMenus(page, remaining);
      await waitFocus(page, remaining - 1);
    }
    await page.keyboard.press('ArrowLeft');
    await waitMenus(page, 1);
    assert.equal(await activeLabel(page, 0), 'FX', 'Left on the root keeps the menu open');

    await page.keyboard.press('Enter');
    await waitFocus(page, 1);
    await page.keyboard.press('Enter');
    await waitFocus(page, 2);
    await page.keyboard.press('Enter');
    await waitFocus(page, 3);
    await page.keyboard.press('Home');
    await page.keyboard.press(' ');
    await waitMenus(page, 0);
    assert.deepEqual((await state(page)).selects, ['half-action'], 'Space runs the leaf once');

    await page.locator('#opener').click();
    await waitFocus(page, 0);
    await openDeepPath(page);
    await page.keyboard.press('Enter');
    await waitMenus(page, 0);
    assert.deepEqual((await state(page)).selects, ['half-action', 'half-action'], 'Enter runs the leaf once');
    assert.equal((await state(page)).closes, 2);
  } finally {
    await close();
  }
});

test('hovering back into a parent closes deeper panels and disabled items stay in place', { timeout: 60_000 }, async () => {
  const { page, close } = await openFixture('rich');
  try {
    const menus = page.getByRole('menu');
    await page.keyboard.press('ArrowDown');
    await waitMenus(page, 2);
    await page.keyboard.press('ArrowRight');
    await waitFocus(page, 1);
    await page.keyboard.press('ArrowRight');
    await waitFocus(page, 2);
    await page.keyboard.press('ArrowRight');
    await waitFocus(page, 3);

    await page.locator('#ctxmenu-sub-leaf-sub').hover();
    await waitMenus(page, 2);
    await waitFocus(page, 1);
    assert.equal(await activeId(page, 1), 'ctxmenu-sub-leaf-sub', 'hover updates the parent layer active item');
    await page.locator('#ctxmenu-sub-remap').hover();
    await waitMenus(page, 3);
    assert.equal(await activeId(page, 1), 'ctxmenu-sub-remap', 'hover keeps keyboard focus on the parent layer');
    assert.equal(await activeId(page, 2), null, 'a hover-opened child has no keyboard active item yet');
    await page.locator('#ctxmenu-sub-disabled-sub').hover();
    await waitMenus(page, 2);
    assert.equal(await page.locator('#ctxmenu-sub-disabled-sub').getAttribute('aria-disabled'), 'true');
    await page.locator('#ctxmenu-root-leaf').hover();
    await waitMenus(page, 1);

    await page.locator('#ctxmenu-fx').click();
    await waitMenus(page, 2);
    await page.keyboard.press('ArrowRight');
    await waitFocus(page, 1);
    await page.keyboard.press('Home');
    assert.equal(await activeId(page, 1), 'ctxmenu-sub-remap');
    await page.keyboard.press('ArrowDown');
    assert.equal(await activeId(page, 1), 'ctxmenu-sub-leaf-sub', 'Arrow navigation skips the disabled submenu');
    await page.keyboard.press('ArrowUp');
    assert.equal(await activeId(page, 1), 'ctxmenu-sub-remap');
    await page.keyboard.press('End');
    assert.equal(await activeId(page, 1), 'ctxmenu-sub-leaf-sub');
    assert.equal(await menus.count(), 2);
  } finally {
    await close();
  }
});

test('every level renders item metadata, tidy separators, disabled hints, and leaf clicks do not bubble', { timeout: 60_000 }, async () => {
  const { page, errors, close } = await openFixture('rich', { dense: '1' });
  try {
    const root = page.getByRole('menu').first();
    assert.match(await root.getAttribute('class') ?? '', /min-w-\[136px\]/, 'dense keeps the compact root');
    assert.deepEqual(await root.locator('[role="menuitem"]').evaluateAll((els) => els.map((el) => el.id)), [
      'ctxmenu-fx', 'ctxmenu-empty', 'ctxmenu-separator-only', 'ctxmenu-unusable', 'ctxmenu-explained', 'ctxmenu-disabled-root', 'ctxmenu-root-leaf',
    ], 'leading/trailing and repeated separators are tidied at the root');
    assert.equal(await root.locator('.h-px').count(), 1);
    assert.match(await page.locator('#ctxmenu-fx').textContent() ?? '', /Effects and timing/);
    assert.match(await page.locator('#ctxmenu-fx').textContent() ?? '', /F/);

    await page.locator('#ctxmenu-fx').click();
    await waitMenus(page, 2);
    const sub = page.getByRole('menu').nth(1);
    assert.match(await sub.getAttribute('class') ?? '', /min-w-\[168px\]/, 'submenus keep their established roomier width');
    assert.equal(await sub.locator('.h-px').count(), 0, 'nested separators are tidied too');
    assert.equal(await page.locator('#ctxmenu-sub-disabled-sub').getAttribute('title'), 'No source');
    assert.match(await page.locator('#ctxmenu-sub-disabled-sub').textContent() ?? '', /Cannot be used/);
    assert.match(await page.locator('#ctxmenu-sub-disabled-sub').textContent() ?? '', /X/);

    await page.locator('#ctxmenu-sub-remap').click();
    await waitMenus(page, 3);
    await page.locator('#ctxmenu-sub-2-speed').click();
    const leafPanel = page.getByRole('menu').nth(3);
    await leafPanel.waitFor({ state: 'visible' });
    assert.match(await page.locator('#ctxmenu-sub-3-half').textContent() ?? '', /✓0.5×H/);
    assert.match(await page.locator('#ctxmenu-sub-3-half').textContent() ?? '', /Half speed/);
    assert.equal(await page.locator('#ctxmenu-sub-3-disabled-leaf').getAttribute('title'), 'Read only');
    assert.match(await page.locator('#ctxmenu-sub-3-danger-leaf').getAttribute('class') ?? '', /text-\[var\(--err\)\]/);

    const before = await state(page);
    const box = await leafPanel.boundingBox();
    assert.ok(box);
    await page.mouse.click(box.x + 3, box.y + 3);
    await waitMenus(page, 4);
    assert.deepEqual(await state(page), before, 'a press inside the deepest panel is neither outside nor bubbled');

    await page.locator('#ctxmenu-sub-3-danger-leaf').evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
    await waitMenus(page, 0);
    const after = await state(page);
    assert.deepEqual(after.selects, ['danger-leaf'], 'only the terminal leaf runs, once');
    assert.equal(after.closes, 1);
    assert.equal(after.bubbled, 0, 'portal clicks do not bubble to the React owner');
    assert.equal(after.pointerBubbled, 0, 'portal pointer presses do not bubble to the React owner');
    assert.equal(after.outside, before.outside, 'panel presses are not outside presses');
    assert.deepEqual(errors, [], 'the fixture has no browser errors');
  } finally {
    await close();
  }
});

test('empty or unusable submenus cannot be entered and never run their parent action', { timeout: 60_000 }, async () => {
  const { page, close } = await openFixture('rich');
  try {
    await page.keyboard.press('Home');
    assert.equal(await activeId(page, 0), 'ctxmenu-fx', 'Home lands on FX');
    await page.keyboard.press('Enter');
    await waitFocus(page, 1);
    await page.keyboard.press('ArrowLeft');
    await waitFocus(page, 0);
    for (const id of ['ctxmenu-empty', 'ctxmenu-separator-only', 'ctxmenu-unusable']) {
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.getByRole('menu').first().getAttribute('aria-activedescendant'), id);
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowRight');
      await waitMenus(page, 1);
    }
    assert.deepEqual((await state(page)).selects, [], 'submenu parents and unusable submenus do not select');
    assert.equal((await state(page)).closes, 0);
    for (let i = 0; i < 5 && await activeId(page, 0) !== 'ctxmenu-root-leaf'; i += 1) await page.keyboard.press('ArrowDown');
    assert.equal(await activeId(page, 0), 'ctxmenu-root-leaf');
    await page.keyboard.press('Enter');
    await waitMenus(page, 0);
    assert.deepEqual((await state(page)).selects, ['root-leaf']);
  } finally {
    await close();
  }
});

test('a submenu that asks to open with all rows disabled shows them and their reason', { timeout: 60_000 }, async () => {
  const { page, errors, close } = await openFixture('rich');
  try {
    await page.keyboard.press('Home');
    for (const id of ['ctxmenu-fx', 'ctxmenu-empty', 'ctxmenu-separator-only', 'ctxmenu-unusable', 'ctxmenu-explained']) {
      assert.equal(await activeId(page, 0), id);
      if (id !== 'ctxmenu-explained') await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('ArrowRight');
    await waitMenus(page, 2);
    const row = page.locator('#ctxmenu-sub-only-disabled-explained');
    assert.equal(await row.getAttribute('aria-disabled'), 'true', 'the only row is disabled');
    assert.equal(await row.getAttribute('title'), 'A still cannot be remapped', 'its hint is the hover title');
    assert.match(await row.textContent() ?? '', /Not a video/, 'the reason stays in the panel');
    assert.deepEqual((await state(page)).selects, [], 'opening it runs nothing');
    assert.deepEqual(errors, [], 'no browser errors');
  } finally {
    await close();
  }
});

test('root and every submenu flip and clamp independently near the viewport edges', { timeout: 60_000 }, async () => {
  const { page, close } = await openFixture('deep', { x: '900', y: '690' });
  try {
    const rootBox = await page.getByRole('menu').first().boundingBox();
    assert.ok(rootBox);
    assert.ok(rootBox.x < 900, 'the root flips horizontally near the right edge');
    assert.ok(rootBox.y < 690, 'the root flips vertically near the bottom edge');
    await openDeepPath(page);
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    const placements = await page.evaluate(() => [...document.querySelectorAll('[role="menu"]')].map((menu, depth) => {
      const box = menu.getBoundingClientRect();
      const anchor = depth ? menu.previousElementSibling?.querySelector('[aria-expanded="true"]') : null;
      const anchorBox = anchor?.getBoundingClientRect();
      return {
        depth,
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        portaled: menu.parentElement === document.body,
        flippedX: !!anchorBox && box.left < anchorBox.left,
        flippedY: !!anchorBox && box.top < anchorBox.top,
      };
    }));
    for (const box of placements) {
      assert.ok(box.left >= 8 && box.right <= 992, `panel ${box.depth} stays inside the horizontal edges: ${JSON.stringify(box)}`);
      assert.ok(box.top >= 8 && box.bottom <= 692, `panel ${box.depth} stays inside the vertical edges: ${JSON.stringify(box)}`);
      assert.equal(box.portaled, true, `panel ${box.depth} is portaled to body`);
    }
    assert.ok(placements.slice(1).some((box) => box.flippedX), `at least one submenu flips horizontally: ${JSON.stringify(placements)}`);
    assert.ok(placements.slice(1).some((box) => box.flippedY), `the tall deepest submenu flips vertically: ${JSON.stringify(placements)}`);
  } finally {
    await close();
  }
});

test('root end alignment and a custom flipTo still use measured placement', { timeout: 60_000 }, async () => {
  const endAligned = await openFixture('deep', { x: '20', y: '100', align: 'end' });
  try {
    await endAligned.page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    const box = await endAligned.page.getByRole('menu').boundingBox();
    assert.ok(box);
    assert.ok(Math.abs(box.x - 20) <= 1, 'an end-aligned menu that cannot grow left flips to grow right');
    assert.ok(box.x + box.width > 100 && box.x + box.width <= 992, JSON.stringify(box));
  } finally {
    await endAligned.close();
  }

  const flipped = await openFixture('rich', { x: '100', y: '500', flipTo: '650' });
  try {
    await flipped.page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
    const box = await flipped.page.getByRole('menu').boundingBox();
    assert.ok(box);
    assert.ok(box.y < 500, 'a tall menu flips above its pointer');
    assert.ok(Math.abs(box.y + box.height - 650) <= 1, 'flipTo places the flipped menu bottom at the requested coordinate');
  } finally {
    await flipped.close();
  }
});

test('trigger, panel scrolls, and panel presses are inside; outside, resize, blur, and window scroll close', { timeout: 60_000 }, async () => {
  const { page, close } = await openFixture();
  try {
    await openDeepPath(page);
    const before = await state(page);
    const beforeMenu = { selects: before.selects, closes: before.closes, outside: before.outside };
    await page.locator('#opener').dispatchEvent('pointerdown');
    await page.getByRole('menu').nth(3).dispatchEvent('scroll');
    const leafBox = await page.getByRole('menu').nth(3).boundingBox();
    assert.ok(leafBox);
    await page.mouse.click(leafBox.x + 3, leafBox.y + 3);
    await waitMenus(page, 4);
    const afterInside = await state(page);
    assert.deepEqual({ selects: afterInside.selects, closes: afterInside.closes, outside: afterInside.outside }, beforeMenu, 'trigger and all panel-internal events keep the menu open');

    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await waitMenus(page, 0);
    assert.equal((await state(page)).closes, 1);
    await page.locator('#opener').click();
    await waitFocus(page, 0);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await waitMenus(page, 0);
    assert.equal((await state(page)).closes, 2);
    await page.locator('#opener').click();
    await waitFocus(page, 0);
    await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
    await waitMenus(page, 0);
    assert.equal((await state(page)).closes, 3);
    await page.locator('#opener').click();
    await waitFocus(page, 0);
    await page.mouse.click(950, 650);
    await waitMenus(page, 0);
    assert.equal((await state(page)).closes, 4);
    assert.equal((await state(page)).outside, before.outside + 1, 'the final outside press is observed');
  } finally {
    await close();
  }
});
