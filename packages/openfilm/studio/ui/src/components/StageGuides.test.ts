/**
 * The guides over the picture, as they are drawn.
 *
 * Two things matter beyond how they look: they are drawn in Studio's own page and never inside the film's frame (an
 * export renders film.html in a browser of its own and carries none of them), and they carry `data-capture-hide`, the
 * one mark the desktop shell hides while it takes a picture of the viewer (apps/desktop/shell/bridge.ts) — so the
 * picture the agent is shown carries none of them either.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const uiRoot = fileURLToPath(new URL('../../', import.meta.url));

/* The component, loaded through Vite as the app loads it: one server for the file, closed after it. */
let server: ViteDevServer | undefined;
async function guides(): Promise<Record<string, any>> {
  server ??= await createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    root: uiRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  return server.ssrLoadModule('/src/components/StageGuides.tsx');
}
after(async () => { await server?.close(); });

test('the guides are drawn over the picture, in Studio\'s own page, marked so the app\'s picture leaves them out', async () => {
  const { StageGuides } = await guides();
  const markup = renderToStaticMarkup(React.createElement(StageGuides, { title: true, action: true, thirds: true }));
  assert.match(markup, /data-stage-guides/);
  /* the one mark the desktop shell hides while it takes its picture of the viewer */
  assert.match(markup, /data-capture-hide/);
  assert.match(markup, /pointer-events-none/, 'the guides never take a press');
  /* the areas: the title safe area is 90% of the picture, the action safe area 93% */
  assert.match(markup, /data-guide="title"[^>]*inset:\s*5%/);
  assert.match(markup, /data-guide="action"[^>]*inset:\s*3\.5%/);
  /* the rule of thirds: two lines each way */
  assert.equal((markup.match(/data-guide="thirds-/g) ?? []).length, 4);
});

test('only the guides that are asked for are drawn, and none of them is nothing at all', async () => {
  const { StageGuides } = await guides();
  const title = renderToStaticMarkup(React.createElement(StageGuides, { title: true }));
  assert.match(title, /data-guide="title"/);
  assert.doesNotMatch(title, /data-guide="action"/);
  assert.doesNotMatch(title, /data-guide="thirds/);
  const none = renderToStaticMarkup(React.createElement(StageGuides, {}));
  assert.equal(none, '', 'no guide is no picture of a guide');
});

test('the desktop shell hides what carries `data-capture-hide` while it takes its picture of the viewer', () => {
  const bridge = readFileSync(new URL('../../../../../../apps/desktop/shell/bridge.ts', import.meta.url), 'utf8');
  assert.match(bridge, /\[data-capturing\] \[data-capture-hide\] \{ visibility: hidden !important; \}/);
  assert.match(bridge, /toggleAttribute\('data-capturing', true\)/, 'the mark is set while the picture is taken');
});

test('the guides are drawn over the picture and never inside the film\'s own frame', async () => {
  await guides();
  const preview = readFileSync(new URL('../editor/Preview.tsx', import.meta.url), 'utf8');
  const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
  /* the picture is an iframe of the film: nothing of ours may be drawn inside it */
  assert.match(preview, /<iframe[\s\S]*title="film"/);
  assert.doesNotMatch(preview, /StageGuides/, 'the guides are not drawn by the picture itself');
  /* they are the picture's children, beside the stage select */
  assert.match(project, /<StageGuides \{\.\.\.guides\} \/>/);
  assert.match(project, /<FilmStageSelect/, 'the stage select is still there');
});

test('the viewer opens with the guides on: they are the pref, not a fixed empty set', () => {
  const project = readFileSync(new URL('./ProjectView.tsx', import.meta.url), 'utf8');
  assert.match(project, /const \[guides, setGuides\] = useGuides\(\)/, 'the set comes from lib/guide-prefs, on by default');
  assert.doesNotMatch(project, /NO_GUIDES/, 'no viewer opens with every guide off');
});

test('the guides\' ink is the theme\'s, in light and in dark and Cyber Purple, and reads over footage', async () => {
  const { StageGuides } = await guides();
  const markup = renderToStaticMarkup(React.createElement(StageGuides, { title: true, action: true, thirds: true }));
  /* each guide takes its color from the theme, never a fixed white that a light theme's bright picture swallows; the
     two safe areas' ink is marked `!`, because globals.css paints every element's border `var(--border)` outside the
     utilities layer and without the mark they were drawn in that hairline instead of their own colour */
  assert.match(markup, /!border-\[var\(--guide-title\)\]/);
  assert.match(markup, /!border-\[var\(--guide-action\)\]/);
  assert.equal((markup.match(/bg-\[var\(--guide-thirds\)\]/g) ?? []).length, 4);
  assert.doesNotMatch(markup, /(?:border|bg)-white\//, 'no guide is a fixed white any more');
  /* the two safe areas carry a halo of the opposite ink, and the title area is the heavier line of the two */
  assert.equal((markup.match(/0 0 0 1px var\(--guide-halo\)/g) ?? []).length, 2, 'both safe areas carry the halo');
  assert.match(markup, /data-guide="title"[^>]*border-2/, 'the title safe area is the heavier line');
  assert.match(markup, /data-guide="action" class="[^"]* border !border-\[var\(--guide-action\)\]"/, 'the action safe area is a 1px line');
  /* P0-01: the lighter ink is not compensated by a second stroke: exactly the two safe-area halos are drawn */
  assert.equal((markup.match(/box-shadow:/g) ?? []).length, 2, 'only the two safe areas carry a halo; no stacked duplicate stroke');

  const css = readFileSync(new URL('../globals.css', import.meta.url), 'utf8');
  /* each palette's block, from its own title to its closing brace (the selectors are shared lines, the titles are not) */
  const blockAfter = (title: string) => {
    const start = css.indexOf(title);
    assert.ok(start >= 0, `${title} is in globals.css`);
    return css.slice(start, css.indexOf('}', start));
  };
  const themes: Record<string, string> = {
    light: blockAfter('── Light (default) ──'),
    dark: blockAfter('── Dark ──'),
    'Cyber Purple': blockAfter('── ADX-like ──'),
  };
  /* P0-01: the faded inks. RGB is the theme's own (unchanged); only the alpha moved down so the picture leads. */
  const EXPECTED: Record<string, Record<string, [number, number, number, number]>> = {
    light: {
      '--guide-thirds': [8, 10, 16, 0.30],
      '--guide-action': [8, 10, 16, 0.40],
      '--guide-title': [8, 10, 16, 0.52],
      '--guide-halo': [255, 255, 255, 0.18],
    },
    dark: {
      '--guide-thirds': [255, 255, 255, 0.34],
      '--guide-action': [255, 255, 255, 0.44],
      '--guide-title': [255, 255, 255, 0.56],
      '--guide-halo': [0, 0, 0, 0.20],
    },
    'Cyber Purple': {
      '--guide-thirds': [206, 214, 255, 0.34],
      '--guide-action': [216, 222, 255, 0.44],
      '--guide-title': [232, 236, 255, 0.56],
      '--guide-halo': [6, 9, 20, 0.22],
    },
  };
  const rgbaOf = (block: string, name: string): [number, number, number, number] => {
    const m = new RegExp(`${name}: rgba\\(([^)]+)\\)`).exec(block);
    assert.ok(m, `${name} is stated in this theme`);
    const parts = m[1].split(',').map((v) => Number(v.trim()));
    assert.equal(parts.length, 4, `${name} is rgba() with an explicit alpha`);
    return parts as [number, number, number, number];
  };
  for (const [theme, block] of Object.entries(themes)) {
    for (const name of ['--guide-thirds', '--guide-action', '--guide-title', '--guide-halo']) {
      assert.deepEqual(rgbaOf(block, name), EXPECTED[theme][name], `${theme} ${name} keeps its RGB and uses the faded alpha`);
    }
    /* the hierarchy holds: the title safe area is the more definite of the two, never the same weight */
    const alphaOf = (name: string) => rgbaOf(block, name)[3];
    assert.ok(alphaOf('--guide-title') > alphaOf('--guide-action'), `the title area reads stronger than the action area in the ${theme} theme`);
    assert.ok(alphaOf('--guide-action') > alphaOf('--guide-thirds'), `the action area reads stronger than the thirds in the ${theme} theme`);
  }
  assert.match(themes.light, /--guide-title: rgba\(8, 10, 16,/, 'the light theme draws dark lines on a bright picture');
  assert.match(themes.dark, /--guide-title: rgba\(255, 255, 255,/, 'the dark theme draws bright ones');
  assert.match(themes['Cyber Purple'], /--guide-title: rgba\(232, 236, 255,/, 'Cyber Purple has its own, periwinkle-tinted ink');
});

test('实际计算颜色：减淡后的参考线叠到画面上，合成的 sRGB 值与期望一致', () => {
  const css = readFileSync(new URL('../globals.css', import.meta.url), 'utf8');
  const blockAfter = (title: string) => {
    const start = css.indexOf(title);
    assert.ok(start >= 0, `${title} is in globals.css`);
    return css.slice(start, css.indexOf('}', start));
  };
  const block = {
    light: blockAfter('── Light (default) ──'),
    dark: blockAfter('── Dark ──'),
    'Cyber Purple': blockAfter('── ADX-like ──'),
  };
  const rgbaOf = (theme: keyof typeof block, name: string): [number, number, number, number] => {
    const m = new RegExp(`${name}: rgba\\(([^)]+)\\)`).exec(block[theme]);
    assert.ok(m, `${theme} states ${name}`);
    return m[1].split(',').map((v) => Number(v.trim())) as [number, number, number, number];
  };
  /* sRGB "over" compositing in 8-bit, the way the compositor paints a translucent line over the frame: round(ink*a + backdrop*(1-a)) */
  const over = (ink: [number, number, number, number], backdrop: [number, number, number]) =>
    ink.slice(0, 3).map((c, i) => Math.round(c * ink[3] + backdrop[i] * (1 - ink[3])));
  /* the lines are checked against the backdrop they are inked for; the halo against the opposite extreme, where it must read */
  const checks: Array<{ theme: keyof typeof block; name: string; backdrop: [number, number, number]; expected: number[] }> = [
    { theme: 'light', name: '--guide-thirds', backdrop: [255, 255, 255], expected: [181, 182, 183] },
    { theme: 'light', name: '--guide-action', backdrop: [255, 255, 255], expected: [156, 157, 159] },
    { theme: 'light', name: '--guide-title', backdrop: [255, 255, 255], expected: [127, 128, 131] },
    { theme: 'light', name: '--guide-halo', backdrop: [0, 0, 0], expected: [46, 46, 46] },
    { theme: 'dark', name: '--guide-thirds', backdrop: [0, 0, 0], expected: [87, 87, 87] },
    { theme: 'dark', name: '--guide-action', backdrop: [0, 0, 0], expected: [112, 112, 112] },
    { theme: 'dark', name: '--guide-title', backdrop: [0, 0, 0], expected: [143, 143, 143] },
    { theme: 'dark', name: '--guide-halo', backdrop: [255, 255, 255], expected: [204, 204, 204] },
    { theme: 'Cyber Purple', name: '--guide-thirds', backdrop: [0, 0, 0], expected: [70, 73, 87] },
    { theme: 'Cyber Purple', name: '--guide-action', backdrop: [0, 0, 0], expected: [95, 98, 112] },
    { theme: 'Cyber Purple', name: '--guide-title', backdrop: [0, 0, 0], expected: [130, 132, 143] },
    { theme: 'Cyber Purple', name: '--guide-halo', backdrop: [255, 255, 255], expected: [200, 201, 203] },
  ];
  for (const c of checks) {
    assert.deepEqual(over(rgbaOf(c.theme, c.name), c.backdrop), c.expected, `${c.theme} ${c.name} composited over rgb(${c.backdrop.join(',')})`);
  }
});
