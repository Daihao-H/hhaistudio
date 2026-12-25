/**
 * One benchmark run: two launches of the app in a throwaway folder.
 *
 *   1. The film is opened, and with it on screen, in turn:
 *        idle     the whole app's memory, settled
 *        play     the film playing, nothing else going on
 *        scrub    the playhead dragged along the ruler
 *        divider  the chat's width dragged wider and back
 *        stream   the film playing while the chat streams an agent's turn (the own-key agent, Codex, on fake-model.mjs)
 *   2. The app is quit and started again, as a person reopens it: `start` is the time to Studio and the chat being
 *      ready, the film drawn.
 *
 * During each, every page and frame counts its animation frames and long tasks (measure.mjs): Studio's page, the
 * chat's page and the film's frame (where the footage plays).
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { launch, makeProject, prepare, quit, waitForCdp } from './app.mjs';
import { CdpView, attachProjectView } from './cdp-view.mjs';
import { startFakeModel } from './fake-model.mjs';
import { probe, startFrame, stopFrame, summarizeFrames, treeMemory } from './measure.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const CDP_PORT = 9455;
const PLAY_SECONDS = 10;

async function until(what, test, ms = 60_000, every = 50) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test().catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(every);
  }
}

/** Studio's project page (a separate WebContentsView attached over native CDP) and the chat's page. */
async function connect(cdp) {
  const browser = await chromium.connectOverCDP(cdp);
  const context = browser.contexts()[0];
  const studio = await attachProjectView(cdp, 90_000);
  let chat = null;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline && !chat) {
    for (const p of context.pages()) {
      if (p.url().includes('/projects/')) continue;
      const has = await p.evaluate(() => Boolean(document.querySelector('[data-prompt-editor]'))).catch(() => false);
      if (has) { chat = p; break; }
    }
    if (!chat) await sleep(200);
  }
  if (!chat && await studio.evaluate(() => Boolean(document.querySelector('[data-prompt-editor]'))).catch(() => false)) {
    chat = studio;
  }
  if (!chat) {
    chat = context.pages().find((p) => p.url().startsWith('file:'))
      ?? context.pages().find((p) => p.url().startsWith('http://127.0.0.1:') && !p.url().includes('/projects/'))
      ?? studio;
  }
  return { browser, studio, chat, cdp };
}

/** The film's frame: its iframe is a cross-origin OOPIF with its own target in `/json/list`. */
async function filmFrame(cdp, timeoutMs = 60_000) {
  const base = String(cdp).startsWith('http') ? cdp : `http://127.0.0.1:${cdp}`;
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`${base}/json/list`);
      const targets = await res.json();
      const target = targets.find((t) => t.type === 'iframe' && /film/.test(t.url) && t.webSocketDebuggerUrl);
      if (target) {
        const view = await CdpView.open(target.webSocketDebuggerUrl, target.url);
        const hasDoc = await view.evaluate(() => document.readyState !== 'loading' && Boolean(document.body)).catch(() => false);
        if (hasDoc) return view;
        view.close();
      }
    } catch { /* not listed yet */ }
    if (Date.now() > end) throw new Error('timed out waiting for the film frame');
    await sleep(200);
  }
}

/** Studio shows the film, ready to play and drawn; the chat's composer is there. */
async function ready(studio, chat, dir = null) {
  try {
    /* language-independent: a project page is the timeline and the player (the Play button's label is translated) */
    await until('Studio ready', () => studio.evaluate(() => Boolean(document.querySelector('[data-timeline]')
      && document.querySelector('[data-project-player]')
      && !document.querySelector('.stage .cover'))), 90_000);
  } catch (e) {
    /* what the page shows instead, kept with the run's folder */
    if (dir) await studio.screenshot({ path: join(dir, 'not-ready.png') }).catch(() => {});
    const shown = await studio.evaluate(() => ({ path: location.pathname, timeline: Boolean(document.querySelector('[data-timeline]')),
      player: Boolean(document.querySelector('[data-project-player]')),
      cover: document.querySelector('.stage .cover')?.textContent ?? null })).catch((x) => String(x));
    throw new Error(`${e.message}: ${JSON.stringify(shown)}`);
  }
  await until('the chat ready', () => chat.evaluate(() => Boolean(document.querySelector('[data-prompt-editor]'))), 90_000);
}

/** Measure `act` in Studio's page, the chat's page and the film's frame. */
async function measured(pages, act) {
  if (pages.film instanceof CdpView && pages.film.closed && pages.cdp) {
    pages.film = await filmFrame(pages.cdp, 15_000).catch(() => pages.film);
  }
  const onePage = pages.chat === pages.studio;
  const frames = { studio: pages.studio.mainFrame(), ...(onePage ? {} : { chat: pages.chat.mainFrame() }), film: pages.film };
  for (const p of new Set([pages.studio, pages.chat])) await probe(p);
  /* film is attached directly to its own OOPIF target: a cross-origin child frame cannot be probed through the parent */
  if (pages.film instanceof CdpView) await probe({ frames: () => [pages.film] });
  await Promise.all(Object.values(frames).map(startFrame));
  const extra = await act();
  const raw = Object.fromEntries(await Promise.all(Object.entries(frames).map(async ([k, f]) => [k, await stopFrame(f)])));
  const figures = Object.fromEntries(Object.entries(raw).map(([k, r]) => [k, summarizeFrames(r)]));
  /* one page: the chat's frames are Studio's */
  if (onePage) figures.chat = figures.studio;
  return { ...figures, ...(extra ?? {}) };
}

/** A key for Studio, as a person presses it with Studio in front: focus out of the chat first (its keys are its own). */
const press = async (page, code, key) => {
  await page.evaluate(() => { if (document.activeElement?.closest?.('.of-chat')) (document.activeElement).blur(); }).catch(() => {});
  await page.keyboard.press(code === 'Space' ? 'Space' : key);
};

/** The own-key agent on the fake model, the only one the chat offers. */
async function useFakeAgent(studio, chat, model) {
  const done = await studio.evaluate((baseUrl) => window.openfilmHost.agents.saveOwnModel({ format: 'responses', baseUrl, model: 'bench', key: 'bench-key', levels: ['auto'], effort: 'auto' }), model.baseUrl);
  if (!done?.ok) throw new Error(`setting up the agent: ${done?.error ?? 'no answer'}`);
  for (const id of ['codex', 'claude']) await studio.evaluate((x) => window.openfilmHost.agents.setShown(x, false), id);
  await until('the own-key agent ready', () => studio.evaluate(async () => (await window.openfilmHost.agents.list()).find((a) => a.id === 'byok')?.status === 'ready'), 120_000, 500);
  await chat.evaluate(() => localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'byok', prefs: {}, options: {} })));
  await chat.reload();
  await until('the chat back', () => chat.evaluate(() => Boolean(document.querySelector('[data-prompt-editor]'))), 60_000);
}

/**
 * Send the chat a message and wait for the agent's answer to stream. A message that did not go (the editor not taking
 * keys yet) is sent again; a turn that never reaches the model leaves what the chat shows in the run's folder.
 */
async function send(chat, text, model, dir) {
  const bubbles = () => chat.evaluate((t) => [...document.querySelectorAll('p')].filter((p) => p.textContent?.includes(t)).length, text.slice(0, 30));
  const typed = () => chat.evaluate((t) => (document.querySelector('[data-prompt-editor]')?.textContent ?? '').includes(t), text.slice(0, 20)).catch(() => false);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await chat.click('[data-prompt-editor]');
    if (!(await typed())) {
      await chat.keyboard.insertText(text);
      await sleep(200);
    }
    if (!(await typed())) {
      /* Lexical listens to beforeinput/input: execCommand inserts through the browser editing pipeline as a fallback. */
      await chat.evaluate((t) => {
        const el = document.querySelector('[data-prompt-editor]');
        if (!el) return;
        el.focus();
        document.execCommand('insertText', false, t);
      }, text).catch(() => {});
      await sleep(200);
    }
    await chat.keyboard.press('Enter');
    const went = await until('the message sent', async () => (await bubbles()) > 0, 5000, 100).catch(() => false);
    if (went) break;
    /* fallback: some embedded editors only react to a DOM keydown with key/code set */
    await chat.evaluate(() => {
      const el = document.querySelector('[data-prompt-editor]');
      el?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    }).catch(() => {});
    if (await until('the message sent', async () => (await bubbles()) > 0, 3000, 100).catch(() => false)) break;
  }
  try {
    await until('the agent streaming', async () => model.stats.steps >= 1, 120_000, 200);
  } catch (e) {
    await chat.screenshot({ path: join(dir, 'stream-timeout.png') }).catch(() => {});
    const shown = await chat.evaluate(() => document.body.innerText.slice(-600)).catch(() => '');
    throw new Error(`${e.message}; the model was asked ${model.stats.requests} time(s); the chat shows: ${shown.replace(/\s+/g, ' ')}`);
  }
}

/** @param {{ dir: string, log: (line: string) => void }} o */
export async function benchRun({ dir, log }) {
  prepare(dir);
  const project = join(dir, 'projects', 'bench-film');
  makeProject(project);
  const model = await startFakeModel({ log: (l) => log(`[model] ${l}\n`) });
  const figures = {};
  let app = await launch({ dir, cdpPort: CDP_PORT, log });
  try {
    await waitForCdp(app.cdp);
    /* the film opened as `openfilm open` opens it, without a browser */
    const run = await until('Studio advertised', async () => (existsSync(join(dir, 'home/run.json')) ? JSON.parse(readFileSync(join(dir, 'home/run.json'), 'utf8')) : null), 60_000, 200);
    const opened = await fetch(`${run.origin}/api/open`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key }, body: JSON.stringify({ path: project, fallback: 0, now: true }) });
    if (!opened.ok) throw new Error(`opening the film: ${opened.status}`);
    let pages = await connect(app.cdp);
    await ready(pages.studio, pages.chat, dir);
    pages = { ...pages, film: await filmFrame(app.cdp) };
    await sleep(3000);

    /* idle */
    await sleep(7000);
    figures.idle = { memory: treeMemory(app.child.pid) };

    /* play */
    figures.play = await measured(pages, async () => {
      await pages.studio.bringToFront().catch(() => {});
      await press(pages.studio, 'Space');
      await sleep(PLAY_SECONDS * 1000);
      await press(pages.studio, 'Space');
    });

    /* scrub: the playhead from the start to the end of the ruler and back, at a hand's pace */
    figures.scrub = await measured(pages, async () => {
      const box = await pages.studio.locator('[data-timeline] [data-timeline-seek]').boundingBox();
      if (!box) throw new Error('no ruler');
      const seen = await pages.studio.evaluate(() => { window.__seeked = 0; window.addEventListener('message', (e) => { if (e.data?.source === 'openfilm-film' && e.data.type === 'seeked') window.__seeked += 1; }); return true; });
      const y = box.y + box.height / 2, x0 = box.x + 20, x1 = box.x + Math.min(box.width - 20, 900);
      await pages.studio.mouse.move(x0, y);
      await pages.studio.mouse.down();
      const steps = 120;
      for (let i = 0; i <= steps * 2; i += 1) {
        const k = i <= steps ? i / steps : 2 - i / steps;
        await pages.studio.mouse.move(x0 + (x1 - x0) * k, y);
        await sleep(16);
      }
      await pages.studio.mouse.up();
      await sleep(300);
      const shown = seen ? await pages.studio.evaluate(() => window.__seeked) : 0;
      return { scrub: { positions: steps * 2 + 1, framesShown: shown } };
    });

    /* divider: the chat 420 → 760 → 420 px wide, a width a frame, as the divider sets it while it is dragged */
    figures.divider = await measured(pages, async () => {
      const lag = await pages.chat.evaluate(async () => {
        const set = window.openfilmDesktop.setChatWidth;
        const frame = () => new Promise((done) => requestAnimationFrame(done));
        const out = [];
        const widths = [];
        for (let i = 0; i <= 60; i += 1) widths.push(Math.round(420 + 340 * Math.sin((Math.PI * i) / 60)));
        for (const w of widths) {
          /* a width a frame, as a hand drags it, however fast the window follows */
          await frame();
          const t0 = performance.now();
          set(w, false);
          let n = 0;
          const width = () => document.getElementById('of-chat')?.getBoundingClientRect().width ?? window.innerWidth;
          while (Math.abs(width() - w) > 1 && n < 30) { await frame(); n += 1; }
          out.push(performance.now() - t0);
        }
        set(420, true);
        return out;
      });
      const sorted = [...lag].sort((a, b) => a - b);
      return { resize: { steps: lag.length, lagMs: { p50: Math.round(sorted[sorted.length >> 1]), p95: Math.round(sorted[Math.floor(sorted.length * 0.95)]), max: Math.round(sorted[sorted.length - 1]) } } };
    });

    /* stream: the agent's turn streaming in the chat while the film plays */
    await useFakeAgent(pages.studio, pages.chat, model);
    {
      const prev = pages;
      const next = await connect(app.cdp);
      if (prev.studio && prev.studio !== next.studio) prev.studio.close?.();
      pages = next;
    }
    pages.film = await filmFrame(app.cdp);
    await send(pages.chat, 'Tighten every cut to the beat and keep the titles clear of the car.', model, dir);
    figures.stream = await measured(pages, async () => {
      await press(pages.studio, 'Space');
      await sleep(PLAY_SECONDS * 1000);
      await press(pages.studio, 'Space');
      return { model: { ...model.stats } };
    });
    figures.stream.memory = treeMemory(app.child.pid);
    pages.studio.close?.();
    if (pages.film instanceof CdpView) pages.film.close();
  } finally {
    await quit(app.child);
  }

  /* start: reopened. Desktop deliberately lands on "my projects" (openTabs opens HOME, no project by itself);
     measure home readiness first, then reopen the film and measure full editor readiness. */
  const t0 = performance.now();
  app = await launch({ dir, cdpPort: CDP_PORT, log });
  try {
    await waitForCdp(app.cdp);
    const cdpAt = performance.now() - t0;
    const run = await until('Studio advertised again', async () => (existsSync(join(dir, 'home/run.json')) ? JSON.parse(readFileSync(join(dir, 'home/run.json'), 'utf8')) : null), 60_000, 200);
    const browser = await chromium.connectOverCDP(app.cdp);
    const context = browser.contexts()[0];
    let home = null;
    for (const deadline = Date.now() + 60_000; Date.now() < deadline && !home;) {
      home = context.pages().find((p) => p.url().startsWith('http://127.0.0.1:') && !p.url().includes('/projects/')) ?? null;
      if (!home) await sleep(100);
    }
    if (!home) throw new Error('home page not found after reopen');
    await home.waitForFunction(() => document.readyState !== 'loading' && Boolean(document.body), null, { timeout: 30_000 });
    const homeAt = performance.now() - t0;
    const opened = await fetch(`${run.origin}/api/open`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key }, body: JSON.stringify({ path: project, fallback: 0, now: true }) });
    if (!opened.ok) throw new Error(`reopening the film: ${opened.status}`);
    const studio = await attachProjectView(app.cdp, 60_000);
    const pagesAt = performance.now() - t0;
    await ready(studio, studio, dir);
    const readyAt = performance.now() - t0;
    figures.start = { readyMs: Math.round(readyAt), homeMs: Math.round(homeAt), pagesMs: Math.round(pagesAt), processMs: Math.round(cdpAt) };
    studio.close();
  } finally {
    await quit(app.child);
    await model.close();
  }
  return figures;
}
