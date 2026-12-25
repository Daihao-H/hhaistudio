import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../src/film-doc.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';
import { rightClick } from './test-support.mjs';
import { renderMusic } from './music-test-fixture.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** A four-version music edit, all versions the same 8 s so the clip has one length. */
const edit = {
  version: 1,
  engine: 'test',
  targetMs: 8_000,
  actualMs: 8_000,
  durationMs: 16_000,
  bpm: 120,
  meter: 4,
  barMs: 2_000,
  selected: 0,
  versions: ['structure', 'ending', 'groove', 'harmony'].map((profile) => ({
    profile,
    strategy: 'shorten',
    actualMs: 8_000,
    segments: [
      { atMs: 0, fromMs: 0, toMs: 4_000, firstBar: 0, lastBar: 1 },
      { atMs: 4_000, fromMs: 8_000, toMs: 12_000, firstBar: 4, lastBar: 5 },
    ],
    seams: [{ atMs: 4_000, fadeMs: 30, fromMs: 4_000, toMs: 8_000, kind: 'cut', bars: 2, likeness: 0.5 }],
    tail: { kind: 'natural' },
  })),
};

test('the AI music panel opens from the clip menu, switches versions, keeps Live Trim and decomposes', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-music-panel-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  let studio, browser;
  try {
    for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    const root = join(process.env.OPENFILM_LIBRARY, 'Music panel');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=16', join(root, 'assets', 'tune.wav')]);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [{ clips: [{ id: 'music', src: 'assets/tune.wav', at: 1, musicEdit: edit }] }],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.project.timelineH', '460');
      localStorage.setItem('openfilm.language', 'en');
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what) => {
      for (let i = 0; i < 100; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const doc = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
    const clips = async () => (await doc()).tracks.flatMap((track) => track.clips);
    const music = async () => (await clips()).find((clip) => clip.id === 'music');
    const tune = page.locator('[data-block-id][data-block-title="tune.wav"]');
    await tune.waitFor({ state: 'visible' });
    const strip = tune.locator('[data-clip-strip-menu]');
    await rightClick(strip);
    await until(async () => page.locator('#ctxmenu-ai-music-editor').count(), 'the clip menu offers the AI music editor');
    await page.locator('#ctxmenu-ai-music-editor').click();
    const panel = page.locator('[data-section="music-edit"]');
    await panel.waitFor({ state: 'visible' });
    const versions = panel.getByRole('radiogroup');
    await versions.waitFor({ state: 'visible' });
    const vocalSwitch = panel.locator('[data-music-edit-vocal]');
    assert.equal(await vocalSwitch.isChecked(), true, 'vocal protection starts on');
    await vocalSwitch.uncheck();
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.musicEdit.vocal')), '0');
    await vocalSwitch.check();
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.musicEdit.vocal')), '1');
    const exactSwitch = panel.locator('[data-music-edit-exact]');
    assert.equal(await exactSwitch.isChecked(), false, 'exact fill is off by default');
    await exactSwitch.check();
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.musicEdit.exact')), '1');
    await exactSwitch.uncheck();
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.musicEdit.exact')), '0');
    assert.equal(await versions.getByRole('radio').count(), 4, 'the four versions are offered');
    assert.equal(await versions.getByRole('radio').nth(0).getAttribute('aria-checked'), 'true');

    await versions.getByRole('radio').nth(1).click();
    await until(async () => (await music())?.musicEdit?.selected === 1, 'the chosen version is written');
    assert.equal(await versions.getByRole('radio').nth(1).getAttribute('aria-checked'), 'true');

    await rightClick(strip);
    await until(async () => page.locator('#ctxmenu-ai-music-live').count(), 'the clip menu offers Live Trim');
    await page.locator('#ctxmenu-ai-music-live').click();
    await until(async () => (await panel.locator('[data-music-edit-live]').getAttribute('data-music-edit-live')) === 'on', 'Live Trim is on in the panel');
    await tune.locator('[data-live-trim="on"]').waitFor({ state: 'visible' });
    /* Live Trim commits and re-renders the strip; a menu opened in the same frame would be replaced by that render. */
    await page.waitForTimeout(500);

    await rightClick(strip);
    await until(async () => page.locator('#ctxmenu-ai-music-decompose').count(), 'the clip menu offers Decompose');
    await page.locator('#ctxmenu-ai-music-decompose').click();
    await until(async () => (await clips()).length === 2, 'decompose makes one clip per segment');
    const parts = await clips();
    assert.ok(parts.every((clip) => !clip.musicEdit), 'the parts carry no musicEdit');
    assert.deepEqual(parts.map((clip) => [clip.at ?? 0, ...(clip.time ?? [])]), [[1, 0, 4], [5, 8, 12]]);

    await page.keyboard.press('Control+z');
    await until(async () => (await clips()).length === 1, 'undo puts the one edited clip back');
    assert.equal((await music())?.musicEdit?.selected, 1);
  } finally {
    await browser?.close().catch(() => {});
    await studio?.close?.().catch(() => {});
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
});

test('a video\'s embedded sound is detached before the music editor opens', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-music-video-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  let studio, browser;
  try {
    for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    const root = join(process.env.OPENFILM_LIBRARY, 'Video music');
    await mkdir(join(root, 'assets'), { recursive: true });
    const wav = join(scratch, 'sound.wav');
    renderMusic(wav, { duration: 8 });
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=4', '-i', wav, '-t', '4', '-shortest',
      '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets', 'clip.mp4')], { stdio: 'ignore' });
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [{ clips: [{ id: 'video', src: 'assets/clip.mp4', at: 1, time: [0, 4] }] }],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('openfilm.language', 'en'));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what) => {
      for (let i = 0; i < 150; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const clips = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks.flatMap((track) => track.clips);
    const video = page.locator('[data-block-id][data-block-title="clip.mp4"]');
    await video.waitFor({ state: 'visible' });
    await page.waitForTimeout(800);
    await rightClick(video.locator('[data-clip-strip-menu]'));
    await until(async () => page.locator('#ctxmenu-ai-music-editor').count(), 'the video offers the music editor');
    await page.locator('#ctxmenu-ai-music-editor').click();
    const panel = page.locator('[data-section="music-edit"]');
    await panel.waitFor({ state: 'visible', timeout: 20_000 });
    await until(async () => (await clips()).length === 2, 'the video sound is detached into its own clip');
    assert.ok((await clips()).some((clip) => clip.sound === true), 'the detached sound is a sound clip');
  } finally {
    await browser?.close().catch(() => {});
    await studio?.close?.().catch(() => {});
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    /* Windows may still hold clip.mp4 for a moment after the preview and ffmpeg let go: retry the
       scratch removal instead of turning a temp-file lock into a failed music-editor test. */
    for (let i = 0; i < 10; i += 1) {
      try { await rm(scratch, { recursive: true, force: true }); break; }
      catch (e) { if (i === 9) throw e; await new Promise((resolve) => setTimeout(resolve, 200)); }
    }
  }
});

test('Generate analyses a real track, keeps a target length, and Live Trim replans from the edge', { timeout: 240_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-music-plan-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  let studio, browser;
  try {
    for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    const root = join(process.env.OPENFILM_LIBRARY, 'Music plan');
    await mkdir(join(root, 'assets'), { recursive: true });
    renderMusic(join(root, 'assets', 'song.wav'));
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [{ clips: [{ id: 'song', src: 'assets/song.wav', at: 1, time: [0, 40] }] }],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('openfilm.project.timelineH', '460'));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what, tries = 400) => {
      for (let i = 0; i < tries; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const doc = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
    const music = async () => (await doc()).tracks.flatMap((track) => track.clips).find((clip) => clip.id === 'song');
    const tune = page.locator('[data-block-id][data-block-title="song.wav"]');
    await tune.waitFor({ state: 'visible' });
    await rightClick(tune.locator('[data-clip-strip-menu]'));
    await until(async () => page.locator('#ctxmenu-ai-music-editor').count(), 'the music editor entry');
    await page.locator('#ctxmenu-ai-music-editor').click();
    const panel = page.locator('[data-section="music-edit"]');
    await panel.waitFor({ state: 'visible' });
    const target = panel.locator('[data-music-edit-target] input');
    await target.click();
    await target.press('Control+a');
    await target.type('28');
    await target.press('Enter');
    await target.blur();
    await page.waitForTimeout(300);
    await panel.locator('[data-music-edit-generate]').click();
    for (let i = 0; i < 600 && !(await music())?.musicEdit; i += 1) {
      if (i > 0 && i % 100 === 0) {
        console.log('still planning:', (await panel.innerText()).replace(/\s+/g, ' ').slice(0, 400));
      }
      await page.waitForTimeout(100);
    }
    assert.ok((await music())?.musicEdit, 'the plan is written');
    const edit = (await music()).musicEdit;
    assert.equal(edit.versions.length, 4);
    assert.ok(Math.abs(edit.targetMs - 28_000) <= 100, `target stays 28 s, got ${edit.targetMs}`);
    assert.ok(Math.abs(edit.actualMs - 28_000) <= edit.barMs + 1, `the cut lands within a bar, got ${edit.actualMs}`);
    await panel.getByRole('radiogroup').waitFor({ state: 'visible' });
    assert.equal(await panel.getByRole('radiogroup').getByRole('radio').count(), 4);
    assert.equal((await music()).time, undefined, 'musicEdit replaces the clip trim');

    /* Live Trim: a shorter drag is a new target, and the plan follows without another analysis */
    const live = panel.locator('[data-music-edit-live] input[type="checkbox"]');
    await live.check();
    const handle = tune.locator('[data-live-trim="on"]');
    await handle.waitFor({ state: 'visible' });
    const grip = await handle.boundingBox();
    assert.ok(grip, 'the Live Trim edge is on screen');
    const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 80, from.y, { steps: 6 });
    await page.mouse.up();
    await until(async () => Math.abs(((await music())?.musicEdit?.targetMs ?? 0) - 28_000) > 200, 'the dragged length is planned', 300);
    const shorter = (await music()).musicEdit;
    assert.ok(shorter.targetMs < 28_000, `the drag shortened the target, got ${shorter.targetMs}`);
    assert.ok(Math.abs(shorter.actualMs - shorter.targetMs) <= shorter.barMs * 2 + 1, `the new cut stays within two bars: target ${shorter.targetMs}, actual ${shorter.actualMs}, bar ${shorter.barMs}`);
  } finally {
    await browser?.close().catch(() => {});
    await studio?.close?.().catch(() => {});
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
});
