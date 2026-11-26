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

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const card = '<!doctype html><body style="margin:0;background:#111"><script>window.film={duration:2,frame(){}}</script></body>';

test('clip audio effects edit in order, undo once, persist, respect locks and languages, and stay off compound clips', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-audio-fx-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  let studio, browser;
  try {
    for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    const root = join(process.env.OPENFILM_LIBRARY, 'Audio effects');
    const part = join(root, 'parts', 'travel');
    await mkdir(join(root, 'assets'), { recursive: true });
    await mkdir(part, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3', join(root, 'assets', 'tune.wav')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-shortest', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    await writeFile(join(root, 'card.html'), card);
    const stage = { w: 320, h: 180 };
    await writeFile(join(part, 'film.html'), filmHtml({
      stage,
      tracks: [
        { clips: [{ id: 'title', src: '../../card.html', time: [0, 3] }] },
        { clips: [{ id: 'music', src: '../../assets/tune.wav', at: 0.5, time: [0, 2] }] },
      ],
    }));
    await writeFile(join(root, 'film.html'), filmHtml({
      stage,
      tracks: [
        { clips: [{ id: 'tune', src: 'assets/tune.wav', at: 0.5, time: [0, 3] }] },
        { clips: [{ id: 'clip', src: 'assets/clip.mp4', at: 0.5, time: [0, 3] }] },
        { clips: [{ id: 'travel', src: 'parts/travel/film.html', at: 0.5, time: [0, 3] }] },
      ],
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
      for (let i = 0; i < 80; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const clipOf = async (id) => readFilmFile(await readFile(join(root, 'film.html'), 'utf8'))
      .doc.tracks.flatMap((track) => track.clips).find((item) => item.id === id);
    const chainOf = async () => (await clipOf('tune'))?.audioFx ?? [];
    const types = async () => (await chainOf()).map((item) => item.type);
    const tune = page.locator('[data-block-id][data-block-title="tune.wav"]');
    const chain = page.locator('[data-audio-fx-chain]');
    const showAudio = async (block) => {
      await block.click();
      await page.getByLabel('Property categories').getByRole('tab', { name: 'Audio', exact: true }).click();
    };
    await tune.waitFor({ state: 'visible' });
    await showAudio(tune);
    await chain.waitFor({ state: 'visible' });
    assert.match(await chain.innerText(), /Export only:.*not heard in the timeline preview/);
    assert.match(await chain.innerText(), /No audio effects on this clip/);

    for (const [name, type] of [['Equalizer', 'eq'], ['Compressor', 'compressor'], ['Noise gate', 'gate'], ['Limiter', 'limiter']]) {
      await chain.getByRole('button', { name, exact: true }).click();
      await until(async () => (await chainOf()).some((item) => item.type === type), `${type} is written`);
    }
    assert.deepEqual(await types(), ['eq', 'compressor', 'gate', 'limiter']);
    const eq = chain.locator('[data-audio-fx-kind="eq"]');
    await eq.getByRole('button', { name: 'Add EQ band', exact: true }).click();
    await until(async () => (await chainOf())[0]?.params.bands.length === 2, 'second EQ band is written');
    const secondBand = eq.locator('[data-audio-fx-band="1"]');
    await secondBand.getByRole('button', { name: 'Filter type', exact: true }).click();
    await page.getByRole('option', { name: 'High-pass', exact: true }).click();
    await secondBand.getByRole('textbox', { name: 'Frequency', exact: true }).fill('2400');
    await secondBand.getByRole('textbox', { name: 'Frequency', exact: true }).press('Enter');
    await until(async () => (await chainOf())[0]?.params.bands[1]?.freq === 2400, 'EQ frequency is written');
    await secondBand.getByRole('textbox', { name: 'Q', exact: true }).fill('0.8');
    await secondBand.getByRole('textbox', { name: 'Q', exact: true }).press('Enter');
    await until(async () => (await chainOf())[0]?.params.bands[1]?.q === 0.8, 'EQ Q is written');
    await secondBand.getByRole('textbox', { name: 'Gain', exact: true }).fill('-3');
    await secondBand.getByRole('textbox', { name: 'Gain', exact: true }).press('Enter');
    await until(async () => (await chainOf())[0]?.params.bands[1]?.gainDb === -3, 'EQ gain is written');
    await until(async () => (await chainOf())[0]?.params.bands[1]?.type === 'highpass', 'EQ type is written');
    await secondBand.getByRole('button', { name: 'Remove EQ band 2', exact: true }).click();
    await until(async () => (await chainOf())[0]?.params.bands.length === 1, 'second EQ band is removed');

    await chain.getByRole('button', { name: 'Move processor down 2', exact: true }).click();
    await until(async () => (await types()).join(',') === 'eq,gate,compressor,limiter', 'processor moves down');
    await chain.getByRole('button', { name: 'Move processor up 4', exact: true }).click();
    await until(async () => (await types()).join(',') === 'eq,gate,limiter,compressor', 'processor moves up');

    const gate = chain.locator('[data-audio-fx-kind="gate"]');
    await gate.getByRole('textbox', { name: 'Threshold', exact: true }).fill('0-42');
    await gate.getByRole('textbox', { name: 'Threshold', exact: true }).press('Enter');
    await until(async () => (await chainOf()).find((item) => item.type === 'gate')?.params.thresholdDb === -42, 'gate threshold is written');
    await page.locator('button[aria-label^="Undo"]').click();
    await until(async () => (await chainOf()).find((item) => item.type === 'gate')?.params.thresholdDb === -50, 'one parameter edit is one undo step');

    await page.reload();
    await tune.waitFor({ state: 'visible' });
    await showAudio(tune);
    await chain.waitFor({ state: 'visible' });
    assert.deepEqual(await types(), ['eq', 'gate', 'limiter', 'compressor']);
    const tuneLane = page.locator('[data-lane-type][data-lane-on="1"]');
    await tuneLane.getByRole('button', { name: 'Lock track', exact: true }).click();
    await until(async () => (await tuneLane.getAttribute('data-lane-locked')) === '1', 'track is locked');
    await until(async () => chain.locator('button, input').evaluateAll((nodes) => nodes.every((node) => node.disabled)), 'all audio effect controls are disabled');
    await tuneLane.getByRole('button', { name: 'Unlock track', exact: true }).click();
    await until(async () => (await tuneLane.getAttribute('data-lane-locked')) === '0', 'track is unlocked');

    for (const [language, title] of [['zh-CN', '音频效果'], ['ja', '音声効果'], ['ko', '오디오 효과'], ['es', 'Efectos de audio'], ['en', 'Audio effects']]) {
      await page.evaluate((code) => {
        localStorage.setItem('openfilm.language', code);
        window.dispatchEvent(new StorageEvent('storage', { key: 'openfilm.language' }));
      }, language);
      await until(async () => (await chain.innerText()).startsWith(title), `${language} audio effect title is rendered`);
    }

    for (let remaining = 4; remaining > 0; remaining -= 1) {
      await chain.getByRole('button', { name: 'Remove processor 1', exact: true }).click();
      await until(async () => (await chainOf()).length === remaining - 1, 'processor is removed');
    }
    assert.equal(Object.hasOwn((await clipOf('tune')), 'audioFx'), false, 'empty chain removes the document field');
    await page.reload();
    await tune.waitFor({ state: 'visible' });
    await showAudio(tune);
    await until(async () => (await chain.innerText()).includes('No audio effects on this clip'), 'empty chain survives reload');

    const video = page.locator('[data-block-id][data-block-kind="video"]');
    await showAudio(video);
    await chain.waitFor({ state: 'visible' });
    assert.equal(await chain.locator('[data-audio-fx-kind]').count(), 0, 'a video with sound can start an empty chain');

    const compound = page.locator('[data-block-id]').filter({ has: page.locator('[data-clip-compound]') });
    await compound.getByRole('img', { name: 'Compound clip' }).waitFor();
    await showAudio(compound);
    await page.locator('[data-section="sound"]').waitFor({ state: 'visible' });
    assert.equal(await chain.count(), 0, 'a compound clip has no unsupported outer audio processor panel');
    assert.equal(await page.locator('[data-section="sound"]').getByRole('textbox', { name: 'Volume', exact: true }).count(), 1, 'compound clip volume remains editable');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
