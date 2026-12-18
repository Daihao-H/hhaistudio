import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';
import { rightClick } from './test-support.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const revOf = (text) => sha256(text).slice(0, 16);
const clipIn = (doc, id) => doc.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id);
const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];

/** A deterministic line diff over film.html: same snapshot + same fields => byte-identical diff files. */
function unifiedDiff(before, after) {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const out = ['--- film.before.html', '+++ film.after.html', `@@ -${head + 1},${a.length - head - tail} +${head + 1},${b.length - head - tail} @@`];
  for (let i = head; i < a.length - tail; i += 1) out.push(`-${a[i]}`);
  for (let i = head; i < b.length - tail; i += 1) out.push(`+${b[i]}`);
  return out.join('\n') + '\n';
}

function isolate(scratch) {
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  return () => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
}

const tone = (path, frequency, seconds) => execFileSync('ffmpeg', [
  '-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=${seconds}`, '-ar', '48000', '-ac', '1', path,
]);

const card = `<!doctype html><body style="margin:0;background:#111"><h1 style="margin:20px;font:700 24px sans-serif;color:#fff">Card</h1>
<script>window.film={duration:4,frame(){}}</script></body>`;

test('AI-00: clip menu, shortcut and command palette write the same film diff byte for byte; undo/redo, reload, typing field, multi and muted', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-ai00-main-'));
  const restore = isolate(scratch);
  let studio, browser, context, video;
  const outDir = process.env.HHAI_AI00_OUT ? join(process.env.HHAI_AI00_OUT, 'main') : join(scratch, 'out');
  const recording = 'ai00-main.webm';
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'AI00Main');
    await mkdir(join(root, 'assets'), { recursive: true });
    tone(join(root, 'assets', 'tone.wav'), 440, 2);
    tone(join(root, 'assets', 'other.wav'), 220, 2);
    tone(join(root, 'assets', 'muted.wav'), 660, 2);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { clips: [{ id: 'tone', src: 'assets/tone.wav', at: 0, time: [0, 2] }] },
        { clips: [{ id: 'other', src: 'assets/other.wav', at: 0, time: [0, 2] }] },
        { clips: [{ id: 'muted', src: 'assets/muted.wav', at: 0, time: [0, 2], volume: 0 }] },
      ],
    }));
    const initial = await readFile(join(root, 'film.html'), 'utf8');
    const initialHash = sha256(initial);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    await mkdir(join(outDir, 'video'), { recursive: true });
    context = await browser.newContext({ viewport: { width: 1280, height: 820 }, locale: 'zh-CN', reducedMotion: 'reduce', recordVideo: { dir: join(outDir, 'video') } });
    const page = await context.newPage();
    video = page.video();
    await page.addInitScript(() => { localStorage.setItem('openfilm.project.timelineH', '420'); });
    const logs = [];
    page.on('console', (message) => {
      const text = message.text();
      const prefix = '[HHAI:edit-command] ';
      if (!text.startsWith(prefix)) return;
      try { logs.push(JSON.parse(text.slice(prefix.length))); } catch { /* not a record */ }
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const block = (id) => page.locator(`[data-block-clip-id="${id}"]`);
    await block('tone').waitFor({ state: 'visible' });
    const filmText = () => readFile(join(root, 'film.html'), 'utf8');
    const clipOf = async (id) => {
      const read = readFilmFile(await filmText());
      return read.doc ? clipIn(read.doc, id) : undefined;
    };
    const until = async (check, what, tries = 90) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const select = async (id) => {
      /* two presses on one audio clip inside 250 ms are its double-click (opens the sound panel): keep presses apart */
      await page.waitForTimeout(300);
      await block(id).click({ position: { x: 30, y: 8 } });
      await until(async () => (await page.locator('[data-block-frame]').count()) >= 1, `${id} selected`);
    };
    const deselect = async () => {
      await page.keyboard.press('Escape');
      await until(async () => (await page.locator('[data-block-frame]').count()) === 0, 'selection cleared');
    };
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'film-before.html'), initial);
    const results = {};

    const capture = async (source) => {
      await until(async () => (await clipOf('tone'))?.volume === 0.708, `${source}: tone volume is 0.708`);
      await until(async () => logs.some((entry) => entry.source === source && entry.status === 'done'), `${source}: commit logged`);
      const after = await filmText();
      const diff = unifiedDiff(initial, after);
      await writeFile(join(outDir, `film-${source}-after.html`), after);
      await writeFile(join(outDir, `diff-${source}.txt`), diff);
      const entryLogs = logs.filter((entry) => entry.source === source);
      await writeFile(join(outDir, `log-${source}.json`), JSON.stringify(entryLogs, null, 2));
      results[source] = { after, afterHash: sha256(after), diff, diffHash: sha256(diff), log: entryLogs.at(-1) };
    };
    const backToBaseline = async () => {
      if ((await clipOf('tone'))?.volume === 0.708) {
        await page.locator('[data-tool="undo"]').click();
        await until(async () => (await clipOf('tone'))?.volume == null, 'undo clears the volume');
        await until(async () => sha256(await filmText()) === initialHash, 'undo restores the exact snapshot bytes');
      }
    };

    /* ── entry 1: the clip menu (exact −3 dB row), snapshot before/after recorded ── */
    await select('tone');
    await rightClick(block('tone'), { x: 30, y: 8 });
    await page.locator('#ctxmenu-gain-down-3db').waitFor({ state: 'visible' });
    await page.locator('#ctxmenu-gain-down-3db').click();
    await capture('menu');
    await backToBaseline();

    /* ── entry 2: the shortcut bound in the keymap system ── */
    await select('tone');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await capture('shortcut');
    await backToBaseline();

    /* ── entry 3: the command palette, searched by its Chinese name ── */
    await select('tone');
    await page.locator('[data-command-palette-trigger]').click();
    await page.locator('[data-command-palette-input]').waitFor({ state: 'visible' });
    await page.locator('[data-command-palette-input]').fill('选中片段降低 3 dB');
    await page.locator('[data-command-palette] [data-command-id="clip-gain-down-3db"]').waitFor({ state: 'visible' });
    await page.locator('[data-command-palette-input]').press('Enter');
    await until(async () => (await page.locator('[data-command-palette]').count()) === 0, 'palette closes on Enter');
    await capture('palette');

    /* the three business diffs and after files are byte-identical; the non-business log keeps the entry source */
    assert.equal(results.menu.after, results.shortcut.after, 'menu and shortcut write the same film.html bytes');
    assert.equal(results.menu.after, results.palette.after, 'palette and menu write the same film.html bytes');
    assert.equal(results.menu.diff, results.shortcut.diff, 'menu and shortcut diffs are byte-identical');
    assert.equal(results.menu.diff, results.palette.diff, 'palette and menu diffs are byte-identical');
    assert.equal(results.menu.afterHash, results.palette.afterHash);
    assert.equal(results.menu.diffHash, results.palette.diffHash);
    assert.ok(results.menu.diff.includes('-tone') === false && results.menu.diff.includes('tone'), 'the diff keeps the target clip id');
    /* untargeted clips are untouched in every entry */
    const beforeDoc = readFilmFile(initial).doc;
    for (const source of ['menu', 'shortcut', 'palette']) {
      const afterDoc = readFilmFile(results[source].after).doc;
      for (const id of ['other', 'muted']) assert.deepEqual(clipIn(afterDoc, id), clipIn(beforeDoc, id), `${source}: ${id} unchanged`);
      assert.equal(clipIn(afterDoc, 'tone').volume, 0.708);
    }
    /* the commit record: same project/base revision/clip/unit/delta, source only in diagnostics */
    const record = results.menu.log;
    assert.equal(record.commandId, 'clip.gain.lower3db');
    assert.equal(record.projectId, project.id);
    assert.equal(record.baseRev, revOf(initial));
    assert.equal(record.resultRev, revOf(results.menu.after));
    assert.deepEqual(record.clipIds, ['tone']);
    assert.deepEqual(record.delta, { value: -3, unit: 'dB' });
    assert.equal(record.changes[0].prop, 'volume');
    assert.equal(record.changes[0].before, 1);
    assert.equal(record.changes[0].after, 0.708);
    assert.equal(record.undo.label, 'history.stepLowerGain3db');
    for (const source of ['menu', 'shortcut', 'palette']) {
      assert.equal(results[source].log.baseRev, record.baseRev, `${source}: same baseline revision`);
      assert.equal(results[source].log.resultRev, record.resultRev, `${source}: same resulting revision`);
      assert.equal(results[source].log.source, source, 'entry source lives in the diagnostic log only');
    }

    /* ── one undo restores the whole edit, one redo re-applies it ── */
    await page.locator('[data-tool="undo"]').click();
    await until(async () => sha256(await filmText()) === initialHash, 'undo restores the snapshot');
    await page.locator('[data-tool="redo"]').click();
    await until(async () => sha256(await filmText()) === results.palette.afterHash, 'redo restores the edited film');

    /* ── a text field: the shortcut must not fire while typing ── */
    await backToBaseline();
    const logCount = logs.length;
    await page.locator('[data-project-title-name]').dblclick();
    await page.locator('[data-project-title] input').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'INPUT', 'the rename field has focus');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await page.waitForTimeout(350);
    assert.equal(sha256(await filmText()), initialHash, 'the shortcut does not fire inside an input');
    assert.equal(logs.length, logCount, 'no command record from a typing field');
    await page.keyboard.press('Escape');
    await page.locator('[data-project-title] input').waitFor({ state: 'detached' });

    /* ── no selection: refused, no history, clearly said ── */
    await deselect();
    await page.keyboard.press('Control+Shift+ArrowDown');
    await until(async () => logs.some((entry) => entry.status === 'refused' && entry.reason === 'no-selection'), 'no-selection refusal logged');
    assert.equal(sha256(await filmText()), initialHash, 'no-selection writes nothing');

    /* ── multi-select (Ctrl+A): both sounds move together, the muted clip stays muted, one undo restores both ── */
    await select('tone'); /* a press inside the timeline makes Ctrl+A apply to it, not to the page */
    await page.keyboard.press('Control+a');
    await until(async () => (await page.locator('[data-block-frame]').count()) === 3, 'all three clips selected');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await until(async () => (await clipOf('tone'))?.volume === 0.708 && (await clipOf('other'))?.volume === 0.708, 'both audible clips lowered');
    assert.equal((await clipOf('muted')).volume, 0, 'muted stays muted');
    const multi = await filmText();
    await writeFile(join(outDir, 'film-multi-after.html'), multi);
    await writeFile(join(outDir, 'summary.json'), JSON.stringify({
      initialHash, entries: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, { afterHash: v.afterHash, diffHash: v.diffHash, log: v.log }])),
      multiAfterHash: sha256(multi), logs,
    }, null, 2));
    await page.locator('[data-tool="undo"]').click();
    await until(async () => sha256(await filmText()) === initialHash, 'one undo restores both clips of the group');

    /* ── reopen keeps the saved value: run the shortcut once more, reload, read it back ── */
    await deselect();
    await select('tone');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await until(async () => (await clipOf('tone'))?.volume === 0.708, 'tone lowered again before reload');
    await until(async () => logs.filter((entry) => entry.source === 'shortcut' && entry.status === 'done').length >= 2, 'reload write committed');
    await page.reload();
    await block('tone').waitFor({ state: 'visible' });
    assert.equal(sha256(await filmText()), results.palette.afterHash, 'reopened page sees the same saved film');
    assert.equal((await clipOf('tone')).volume, 0.708, 'the lowered value survives reopen');
  } finally {
    if (context) await context.close();
    if (video) { try { await video.saveAs(join(outDir, recording)); } catch { /* recording is auxiliary evidence */ } }
    await browser?.close();
    await studio?.close();
    restore();
    await rm(scratch, { recursive: true, force: true });
  }
});

test('AI-00: locked track, page clip, volume curve choice (shift/base/cancel) and the server refusing an old revision', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-ai00-edge-'));
  const restore = isolate(scratch);
  let studio, browser, context, video;
  const outDir = process.env.HHAI_AI00_OUT ? join(process.env.HHAI_AI00_OUT, 'edge') : join(scratch, 'out');
  const recording = 'ai00-edge.webm';
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'AI00Edge');
    await mkdir(join(root, 'assets'), { recursive: true });
    tone(join(root, 'assets', 'tone.wav'), 440, 2);
    await writeFile(join(root, 'card.html'), card);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { locked: true, clips: [{ id: 'locked', src: 'assets/tone.wav', at: 0, time: [0, 2] }] },
        { clips: [{ id: 'page', src: 'card.html', time: [0, 2] }] },
        { clips: [{ id: 'curve', src: 'assets/tone.wav', at: 0, time: [0, 2], volumeCurve: [{ at: 0, gainDb: -6 }, { at: 1, gainDb: 0 }] }] },
      ],
    }));
    const initial = await readFile(join(root, 'film.html'), 'utf8');
    const initialHash = sha256(initial);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    await mkdir(join(outDir, 'video'), { recursive: true });
    context = await browser.newContext({ viewport: { width: 1280, height: 820 }, locale: 'zh-CN', reducedMotion: 'reduce', recordVideo: { dir: join(outDir, 'video') } });
    const page = await context.newPage();
    video = page.video();
    await page.addInitScript(() => { localStorage.setItem('openfilm.project.timelineH', '420'); });
    const logs = [];
    page.on('console', (message) => {
      const text = message.text();
      const prefix = '[HHAI:edit-command] ';
      if (!text.startsWith(prefix)) return;
      try { logs.push(JSON.parse(text.slice(prefix.length))); } catch { /* not a record */ }
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const block = (id) => page.locator(`[data-block-clip-id="${id}"]`);
    await block('locked').waitFor({ state: 'visible' });
    const filmText = () => readFile(join(root, 'film.html'), 'utf8');
    const clipOf = async (id) => {
      const read = readFilmFile(await filmText());
      return read.doc ? clipIn(read.doc, id) : undefined;
    };
    const until = async (check, what, tries = 90) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const select = async (id) => {
      /* two presses on one audio clip inside 250 ms are its double-click (opens the sound panel): keep presses apart */
      await page.waitForTimeout(300);
      await block(id).click({ position: { x: 30, y: 8 } });
      await until(async () => (await page.locator('[data-block-frame]').count()) >= 1, `${id} selected`);
    };
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'film-before.html'), initial);

    /* locked track: refused whole-group, nothing written */
    await select('locked');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await until(async () => logs.some((entry) => entry.status === 'refused' && entry.reason === 'locked'), 'locked refusal logged');
    assert.equal(sha256(await filmText()), initialHash, 'locked track unchanged');

    /* a page clip has no material gain: refused whole-group */
    await page.keyboard.press('Escape');
    await select('page');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await until(async () => logs.some((entry) => entry.status === 'refused' && entry.reason === 'not-editable'), 'not-editable refusal logged');
    assert.equal(sha256(await filmText()), initialHash, 'page clip unchanged');

    /* curve clip: first asks; cancel leaves everything; shift moves all points; base edits volume and keeps the curve */
    await page.keyboard.press('Escape');
    await select('curve');
    await page.keyboard.press('Control+Shift+ArrowDown');
    await page.locator('[data-gain-curve-dialog]').waitFor({ state: 'visible' });
    await page.locator('[data-gain-curve-cancel]').click();
    await until(async () => (await page.locator('[data-gain-curve-dialog]').count()) === 0, 'dialog cancels');
    assert.equal(sha256(await filmText()), initialHash, 'cancel writes nothing');

    await page.keyboard.press('Control+Shift+ArrowDown');
    await page.locator('[data-gain-curve-dialog]').waitFor({ state: 'visible' });
    await page.locator('[data-gain-curve-shift]').click();
    await until(async () => {
      const clip = await clipOf('curve');
      return clip?.volumeCurve?.[0]?.gainDb === -9 && clip.volumeCurve[1].gainDb === -3;
    }, 'curve shifted −3 dB');
    const shifted = await clipOf('curve');
    assert.equal(shifted.volume, undefined, 'shifting the curve leaves the static base untouched');
    assert.equal(shifted.volumeCurve.length, 2, 'the original curve is kept');
    assert.equal(shifted.volumeCurve[1].at, 1, 'points keep their times');
    await until(async () => logs.some((entry) => entry.source === 'shortcut' && entry.status === 'done' && entry.changes[0]?.prop === 'volumeCurve'), 'curve shift logged');
    await writeFile(join(outDir, 'film-curve-shift.html'), await filmText());

    await page.locator('[data-tool="undo"]').click();
    await until(async () => sha256(await filmText()) === initialHash, 'undo restores the full curve');
    await until(async () => page.locator('[data-tool="undo"]').isDisabled(), 'the editor settled on the restored baseline');

    await page.keyboard.press('Control+Shift+ArrowDown');
    await page.locator('[data-gain-curve-dialog]').waitFor({ state: 'visible' });
    await page.locator('[data-gain-curve-base]').click();
    await until(async () => (await clipOf('curve'))?.volume === 0.708, 'static base lowered to 0.708');
    const based = await clipOf('curve');
    assert.deepEqual(based.volumeCurve, [{ at: 0, gainDb: -6 }, { at: 1, gainDb: 0 }], 'the curve is left exactly as it was');
    await until(async () => logs.some((entry) => entry.source === 'shortcut' && entry.status === 'done' && entry.changes[0]?.prop === 'volume'), 'base change logged');
    await writeFile(join(outDir, 'film-curve-base.html'), await filmText());

    /* the server refuses an edit planned against an older revision, and leaves film.html as it is */
    const beforeStale = await filmText();
    const stale = await page.evaluate(async ([url, base, ops]) => {
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ base, ops, strictBase: true }) });
      return { status: response.status, body: await response.json() };
    }, [`/api/projects/${project.id}/edit`, '0000000000000000', [{ op: 'props', edits: [{ clip: 'curve', prop: 'volume', value: 0.5 }] }]]);
    assert.equal(stale.status, 409, `stale strict base is rejected (${JSON.stringify(stale)})`);
    assert.equal(await filmText(), beforeStale, 'a refused old revision writes nothing');
    await writeFile(join(outDir, 'summary.json'), JSON.stringify({ initialHash, logs, stale }, null, 2));
  } finally {
    if (context) await context.close();
    if (video) { try { await video.saveAs(join(outDir, recording)); } catch { /* recording is auxiliary evidence */ } }
    await browser?.close();
    await studio?.close();
    restore();
    await rm(scratch, { recursive: true, force: true });
  }
});
