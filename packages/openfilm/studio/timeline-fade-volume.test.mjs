import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { clipFade, filmHtml, readFilmFile } from '../src/film-doc.mjs';
import { GAIN_DB_MAX, GAIN_DB_MIN } from '../src/volume-curve.mjs';
import { openProject } from './server/projects.mjs';
import { startStudio } from './server/server.mjs';
import { rightClick } from './test-support.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* a page clip: a picture with no sound band */
const card = `<!doctype html><body style="margin:0;background:#111"><h1 style="margin:40px;font:700 40px sans-serif;color:#fff">Every parcel</h1>
<script>window.film={duration:4,frame(){}}</script></body>`;

/* The dB scale a clip's volume curve is drawn on (lib/pen-curve penChannelOf, src/volume-curve.mjs). */
const dbOfVolume = (volume) => 20 * Math.log10(volume);
/** What the inspector writes for a dB on that scale (lib/loudness dbToVolume): silence at the bottom, 500% at the top. */
const volumeOfDb = (db) => (db <= GAIN_DB_MIN ? 0 : Math.round(Math.min(5, 10 ** (db / 20)) * 1000) / 1000);

/**
 * The clip under the pointer, and it alone, has a fade dot just inside each end on the bottom of its picture (a sound:
 * the top of its waveform), and one curve inside itself: the property it shows, flat at the value it plays at while it
 * has no keyframes, spanning the clip edge to edge, taking no press until the clip is picked. No second strip above
 * the clip, no slope, no bars on its edges; picking a clip does not change the row's height.
 */
test('the clip under the pointer, and it alone, shows its fade dots and its one curve; the picked clip drags its volume line, writes the clip volume, undoes in one step, and its waveform is as loud as the volume makes it', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-fade-volume-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Levels');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-shortest', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    /* a loud tone, half of full scale: raised 6 dB it reaches the top, more and it clips */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*330*t)':d=4", join(root, 'assets', 'tune.wav')]);
    await writeFile(join(root, 'card.html'), card);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { clips: [{ id: 'card', src: 'card.html', at: 0.5, time: [0, 4] }] },
        { clips: [{ id: 'clip', src: 'assets/clip.mp4', at: 0.5, time: [0, 4] }] },
        { clips: [{ id: 'tune', src: 'assets/tune.wav', at: 0.5, time: [0, 4] }] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    /* a timeline tall enough for both rows */
    await page.addInitScript(() => { localStorage.setItem('openfilm.project.timelineH', '420'); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what) => {
      for (let i = 0; i < 50; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const clipOf = async (id) => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
    const middle = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const video = page.locator('[data-block-id][data-block-kind="video"]');
    const pageClip = page.locator('[data-block-id][data-block-kind="mg"]');
    const sound = page.locator('[data-block-id]:not([data-block-kind="video"]):not([data-block-kind="mg"])').first();
    await video.waitFor({ state: 'visible' });
    await pageClip.waitFor({ state: 'visible' });
    await sound.waitFor({ state: 'visible' });
    /* the blocks that show something of their fade (a curve is chosen explicitly, so hover alone shows none) */
    const shown = () => page.evaluate(() => [...document.querySelectorAll('[data-block-id]')]
      .filter((el) => el.querySelector('[data-fade-handle]')).map((el) => el.getAttribute('data-block-kind')));
    /* one clip's curve, as drawn: which property, flat or keyframed, its points, its grab, and where its line is */
    const curveOf = (locator) => locator.evaluate((el) => {
      const overlay = el.querySelector('[data-clip-curve-overlay]');
      if (!overlay) return null;
      const svg = overlay.querySelector('svg');
      const line = overlay.querySelector('[data-clip-curve]');
      const box = svg.getBoundingClientRect();
      const vb = svg.viewBox.baseVal;
      const d = line.getAttribute('d') ?? '';
      const pts = [...d.matchAll(/([ML])(-?[0-9.]+),(-?[0-9.]+)/g)].map((m) => ({ x: Number(m[2]), y: Number(m[3]) }));
      const hEnd = d.match(/H(-?[0-9.]+)/);
      const toClient = (p) => ({ x: box.x + (p.x / vb.width) * box.width, y: box.y + (p.y / vb.height) * box.height });
      const last = hEnd ? { x: Number(hEnd[1]), y: pts[0].y } : pts.at(-1);
      const stroke = getComputedStyle(line);
      return {
        key: line.getAttribute('data-clip-curve'),
        idle: line.hasAttribute('data-clip-curve-idle'),
        editable: overlay.hasAttribute('data-clip-curve-editable'),
        points: overlay.querySelectorAll('[data-clip-curve-point]').length,
        hit: overlay.querySelectorAll('[data-clip-curve-hit]').length,
        overlays: el.querySelectorAll('[data-clip-curve-overlay]').length,
        lines: el.querySelectorAll('[data-clip-curve]').length,
        flat: pts.every((p) => Math.abs(p.y - pts[0].y) < 0.05),
        start: toClient(pts[0]),
        end: toClient(last),
        box: { x: box.x, y: box.y, width: box.width, height: box.height },
        plot: { w: vb.width, h: vb.height },
        strokeWidth: Number(stroke.strokeWidth.replace('px', '')),
        opacity: Number(stroke.opacity),
      };
    });
    /* the clip's volume line, in the page's pixels: a value on the channel's own scale, top and bottom kept inside the plot */
    const yForDb = (curve, db) => {
      const inset = Math.min(4, curve.plot.h / 4);
      const span = Math.max(1, curve.plot.h - inset * 2);
      const y = inset + (1 - (db - GAIN_DB_MIN) / (GAIN_DB_MAX - GAIN_DB_MIN)) * span;
      return curve.box.y + (y / curve.plot.h) * curve.box.height;
    };
    const dbAtY = (curve, clientY) => {
      const inset = Math.min(4, curve.plot.h / 4);
      const span = Math.max(1, curve.plot.h - inset * 2);
      const y = ((clientY - curve.box.y) / curve.box.height) * curve.plot.h;
      const k = Math.min(1, Math.max(0, (y - inset) / span));
      return GAIN_DB_MIN + (1 - k) * (GAIN_DB_MAX - GAIN_DB_MIN);
    };
    const timeline = await page.locator('[data-timeline]').first().boundingBox().catch(() => null);
    const away = async () => {
      if (timeline) await page.mouse.move(timeline.x + timeline.width - 12, timeline.y + 8);
      else await page.mouse.move(4, 4);
      await page.waitForTimeout(120);
    };

    /* the pointer on none: no dots, no line */
    await away();
    assert.deepEqual(await shown(), []);

    /* the video under the pointer, not selected: a dot just inside each end, all of it within the clip, on the line
       between its picture and its sound */
    const clip = await video.boundingBox();
    const rowHeight = clip.height;
    await page.mouse.move(clip.x + clip.width / 2, clip.y + 20);
    await until(async () => (await shown()).length === 1, 'the hovered clip shows its dots');
    assert.deepEqual(await shown(), ['video'], 'on the clip under the pointer alone');
    assert.equal(await page.locator('[data-block-frame]').count(), 0, 'not selected');
    const band = await video.locator('[data-audio-band]').boundingBox();
    const dotBoxIn = await video.locator('[data-fade-handle="in"] > span').boundingBox();
    const dotBoxOut = await video.locator('[data-fade-handle="out"] > span').boundingBox();
    assert.ok(dotBoxIn.x >= clip.x - 0.5 && dotBoxIn.x <= clip.x + 2, 'the fade in dot is inside the clip, at its start');
    assert.ok(dotBoxOut.x + dotBoxOut.width <= clip.x + clip.width + 0.5 && dotBoxOut.x + dotBoxOut.width >= clip.x + clip.width - 2, 'the fade out dot is inside the clip, at its end');
    const dotIn = middle(dotBoxIn);
    const dotOut = middle(dotBoxOut);
    assert.ok(Math.abs(dotIn.y - band.y) <= 1 && Math.abs(dotOut.y - band.y) <= 1, 'where its picture ends and its sound starts');
    /* its edges draw nothing: the selection frame is the edge pulled, with the resize cursor, hovered or not */
    assert.equal(await video.locator('[data-trim]').count(), 2);
    assert.equal(await video.locator('[data-trim] *').count(), 0, 'no bars on its edges');
    await page.mouse.move(clip.x + 1, clip.y + 10);
    assert.equal(await page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, [clip.x + 1, clip.y + 10]), 'ew-resize');
    /* no curve is drawn until the clip menu asks for one (hover shows the fade dots only) */
    assert.equal(await curveOf(video), null, 'no curve until it is chosen');
    await video.locator('[data-clip-strip-menu]').click();
    await page.locator('#ctxmenu-strip-automation').click();
    await page.locator('#ctxmenu-sub-strip-curve-opacity').click();
    /* its volume line is the clip's own curve now: one line inside the clip, edge to edge, at the value it plays at.
       A picture shows the property the menu asks for, so this is the opacity line it chose. */
    const hovered = await curveOf(video);
    assert.ok(hovered, 'the hovered clip shows its curve');
    assert.equal(hovered.overlays, 1, 'one curve in the clip');
    assert.equal(hovered.lines, 1, 'one line: no second strip above the clip');
    assert.equal(hovered.key, 'opacity', "a picture's own curve is its opacity");
    assert.ok(hovered.idle, 'no keyframes: a flat line at the value it plays at');
    assert.ok(hovered.flat, 'no slope');
    assert.equal(hovered.points, 0, 'an idle line draws no points');
    assert.equal(hovered.hit, 1, 'the menu that chose it picked the clip: the line takes a press');
    assert.ok(hovered.strokeWidth <= 2 && hovered.opacity <= 1, `a thin line (${JSON.stringify({ strokeWidth: hovered.strokeWidth, opacity: hovered.opacity })})`);
    assert.ok(Math.abs(hovered.start.x - clip.x) <= 1 && Math.abs(hovered.end.x - (clip.x + clip.width)) <= 1, 'the line spans the clip, edge to edge');
    /* the pointer onto a dot, then onto the line: they stay */
    await page.mouse.move(dotOut.x, dotOut.y, { steps: 4 });
    assert.deepEqual(await shown(), ['video'], 'on its dot');
    await page.mouse.move((hovered.start.x + hovered.end.x) / 2, hovered.start.y, { steps: 4 });
    assert.deepEqual(await shown(), ['video'], 'on its line');

    /* picked: it keeps its dots and its curve away from the pointer, and its line takes a press; the row keeps its height */
    await video.click({ position: { x: 100, y: 8 } });
    const picked = await curveOf(video);
    assert.ok(picked.editable, 'the picked clip owns the editable curve');
    assert.equal(picked.hit, 1, 'a narrow grab on the line, wider than the line');
    assert.equal(await page.locator('[data-block-frame]').count(), 1);
    await away();
    assert.deepEqual(await shown(), ['video'], 'a picked clip keeps its controls away from the pointer');
    assert.equal(Math.round((await video.boundingBox()).height), Math.round(rowHeight), 'picking a clip does not change the row height');

    /* a page under the pointer: its dots on the bottom of its picture, inside the clip; no volume line (no sound) */
    const pageBox = await pageClip.boundingBox();
    await page.mouse.move(pageBox.x + pageBox.width / 2, pageBox.y + pageBox.height / 2);
    await until(async () => (await shown()).includes('mg'), 'the page shows its dots');
    for (const edge of ['in', 'out']) {
      const d = await pageClip.locator(`[data-fade-handle="${edge}"] > span`).boundingBox();
      assert.ok(Math.abs(d.y + d.height - (pageBox.y + pageBox.height)) <= 1, `the page's ${edge} dot on the bottom of its picture, inside it`);
    }
    assert.equal(await pageClip.locator('[data-clip-curve="gainDb"]').count(), 0, 'a page has no sound: no volume line');
    assert.equal(await curveOf(pageClip), null, 'and no curve of its own until its menu asks for one');
    await page.mouse.move(clip.x + clip.width / 2, clip.y + 20);
    await until(async () => (await shown()).includes('video'), 'back on the video');

    /* a dot dragged inward, off the clip on the way: shown while in hand; the clip fades in, the dot where it ends,
       nothing else drawn for it */
    await page.mouse.move(dotIn.x, dotIn.y);
    await page.mouse.down();
    await page.mouse.move(dotIn.x + 30, dotIn.y, { steps: 4 });
    await page.mouse.move(dotIn.x + 60, clip.y - 40, { steps: 4 });
    assert.deepEqual((await shown()).filter((kind) => kind === 'video'), ['video'], 'in hand off the clip, and on no clip it passes');
    await page.mouse.move(dotIn.x + 60, dotIn.y, { steps: 4 });
    await page.mouse.up();
    await until(async () => (clipFade(await clipOf('clip'))?.[0] ?? 0) > 0, 'the fade in is written');
    const fadeIn = clipFade(await clipOf('clip'))[0] * 1000;
    const dotNow = middle(await video.locator('[data-fade-handle="in"]').boundingBox());
    const pxPerMs = (clip.width + 1) / 4000;
    assert.ok(Math.abs(dotNow.x - (clip.x + fadeIn * pxPerMs)) <= 1.5, 'the dot sits where the fade ends');
    assert.equal(await video.locator('[data-fade-ramp], svg line, svg polygon').count(), 0, 'no slope');
    /* the fade is drawn as a shaded wedge of its own (data-fade-shade), not as a gradient over the whole clip */
    assert.equal(await video.locator('[data-fade-shade]').count(), 1, 'one shade marks the fade');
    assert.ok((await curveOf(video)).idle, 'a fade is not a keyframe: the curve stays the flat line it was');
    await page.keyboard.press('Escape');
    await away();
    assert.deepEqual(await shown(), [], 'a faded clip let go and not under the pointer shows nothing of its fade');

    /* the volume line, as the clip's ▶ menu shows it: "control line ▸ volume", a view choice remembered per clip */
    await page.mouse.move(clip.x + clip.width / 2, clip.y + 20);
    await until(async () => (await shown()).length === 1, 'hovered again');
    await video.click({ position: { x: 100, y: 8 } });
    await video.locator('[data-clip-strip-menu]').click();
    await page.locator('#ctxmenu-strip-automation').click();
    await page.locator('#ctxmenu-sub-strip-curve-gainDb').click();
    const volumeLine = await curveOf(video);
    assert.equal(volumeLine.key, 'gainDb', 'the clip shows its volume line');
    assert.ok(volumeLine.idle && volumeLine.flat, 'no keyframes: the line is the volume it plays at');
    assert.ok(volumeLine.editable, 'picked: the line can be dragged');

    /* the line dragged down: quieter, one step undone by Undo */
    const lineX = clip.x + clip.width / 2;
    await page.mouse.move(lineX, volumeLine.start.y);
    await page.mouse.down();
    await page.mouse.move(lineX, volumeLine.start.y + 3, { steps: 3 });
    await page.mouse.move(lineX, volumeLine.start.y + 5, { steps: 3 });
    await page.mouse.up();
    await until(async () => (await clipOf('clip'))?.volume < 1, 'the volume is written');
    const written = (await clipOf('clip')).volume;
    const after = await curveOf(video);
    assert.ok(Math.abs(volumeOfDb(dbAtY(after, after.start.y)) - written) <= 0.02, `the line sits where the volume written puts it (${written} at ${dbAtY(after, after.start.y).toFixed(2)} dB)`);
    await page.locator('[data-tool="undo"]').click();
    await until(async () => (await clipOf('clip'))?.volume == null || (await clipOf('clip')).volume === 1, 'Undo puts it back');
    assert.ok((clipFade(await clipOf('clip'))?.[0] ?? 0) > 0, 'the fade stays');

    /* a sound under the pointer: the dots on the top of its waveform, under its name; its line is chosen in its menu */
    await page.keyboard.press('Escape');
    const soundBox = await sound.boundingBox();
    await page.mouse.move(soundBox.x + soundBox.width / 2, soundBox.y + soundBox.height / 2);
    await until(async () => (await shown()).length === 1 && (await shown())[0] !== 'video', 'the sound shows its dots');
    const soundDotBox = await sound.locator('[data-fade-handle="out"] > span').boundingBox();
    assert.ok(soundDotBox.x + soundDotBox.width <= soundBox.x + soundBox.width + 0.5 && soundDotBox.x + soundDotBox.width >= soundBox.x + soundBox.width - 2, 'inside its end');
    const soundDot = middle(soundDotBox);
    assert.ok(Math.abs(soundDot.y - (soundBox.y + 15)) <= 1, 'under its name');
    assert.equal(await curveOf(sound), null, 'no line until its menu asks for one');
    await sound.locator('[data-clip-strip-menu]').click();
    await page.locator('#ctxmenu-strip-automation').click();
    await page.locator('#ctxmenu-sub-strip-curve-gainDb').click();
    assert.equal((await curveOf(sound)).key, 'gainDb', 'a sound shows the volume line its menu chose');
    await away();
    const videoLine = await curveOf(video);
    assert.ok(videoLine && videoLine.idle && !videoLine.editable, 'the clip not picked keeps its chosen line but takes no press');
    assert.equal(await video.locator('[data-fade-handle]').count(), 0, 'and shows no dots');

    /* a box drawn round the clips, from empty space to empty space: all selected; a box puts no keyframe points on
       them, and only the clip that owns the curve can edit it */
    const lastBox = await page.locator('[data-block-id]').last().boundingBox();
    await page.mouse.move(pageBox.x + pageBox.width + 40, pageBox.y - 6);
    await page.mouse.down();
    await page.mouse.move(pageBox.x + 20, soundBox.y + 10, { steps: 6 });
    await page.mouse.move(pageBox.x - 20, Math.max(soundBox.y + soundBox.height, lastBox.y + lastBox.height) + 8, { steps: 6 });
    await page.mouse.up();
    await until(async () => (await page.locator('[data-block-frame]').count()) === 3, 'the box selects the clips');
    assert.equal(await page.locator('[data-clip-curve-point]').count(), 0, 'clips selected by a box show no keyframe points');
    assert.equal(await page.locator('[data-clip-curve-editable]').count(), 1, 'only the clip that owns the curve can edit it');

    /* the sound's waveform as loud as it plays: taller while its line is raised, before it is let go; past full scale
       capped at the top with the clipped part tinted; back as it was on Undo; a line when muted */
    await page.keyboard.press('Escape');
    const drawn = () => sound.locator('canvas[data-wave-volume]').evaluate((c) => {
      const { data, width, height } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      let top = height; let warm = 0;
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        if (data[i + 3] < 40) continue;
        top = Math.min(top, y);
        if (data[i] > 180 && data[i] > data[i + 2] + 80) warm += 1;
      }
      const scale = c.height / c.getBoundingClientRect().height;
      return { peak: (height - top) / scale, band: height / scale, warm, volume: Number(c.getAttribute('data-wave-volume')) };
    });
    const hover = async () => { await page.mouse.move(soundBox.x + soundBox.width / 3, soundBox.y + soundBox.height - 4); };
    await hover();
    await until(async () => (await sound.locator('[data-clip-curve-overlay]').count()) === 1, 'the sound shows its line');
    await sound.click({ position: { x: 40, y: 8 } });
    const soundLine = await curveOf(sound);
    assert.ok(soundLine.editable, 'picked: its line can be dragged');
    const asIs = await drawn();
    assert.equal(asIs.volume, 1);
    assert.ok(asIs.peak > asIs.band * 0.4 && asIs.peak < asIs.band * 0.6 && asIs.warm === 0, `half the band as is (${JSON.stringify(asIs)})`);
    /* the line's own scale: dB from silence at the bottom to 500% at the top, its whole area under the sound's name */
    const lineX2 = soundLine.start.x + 40;
    await page.mouse.move(lineX2, soundLine.start.y);
    await page.mouse.down();
    await page.mouse.move(lineX2, yForDb(soundLine, dbOfVolume(1.6)), { steps: 4 });
    await until(async () => (await drawn()).peak > asIs.peak + asIs.band * 0.2, 'taller while the line is in hand');
    const held = await drawn();
    assert.equal(held.warm, 0, `+4 dB: louder, not yet clipping (${JSON.stringify(held)})`);
    await page.mouse.move(lineX2, yForDb(soundLine, dbOfVolume(4)), { steps: 4 });
    await page.mouse.up();
    await until(async () => (await clipOf('tune'))?.volume > 3, 'the volume is written');
    await until(async () => Number(await sound.locator('canvas[data-wave-volume]').getAttribute('data-wave-volume')) === (await clipOf('tune')).volume, 'the waveform is drawn at the volume written');
    const loud = await drawn();
    assert.ok(Math.abs(loud.peak - loud.band) <= 0.5 && loud.warm > 0, `+12 dB: capped at the top, the clipped part tinted (${JSON.stringify(loud)})`);
    await page.locator('[data-tool="undo"]').click();
    await until(async () => (await clipOf('tune'))?.volume == null, 'Undo puts it back');
    await hover();
    await until(async () => Math.abs((await drawn()).peak - asIs.peak) <= 0.5, 'drawn as it was');
    assert.equal((await drawn()).warm, 0);
    await rightClick(sound.locator('[data-clip-strip-menu]'));
    /* by id: a build carries one language (Chinese by default), so the item's words are not the test's to know */
    await page.locator('#ctxmenu-mute').click();
    await until(async () => (await clipOf('tune'))?.volume === 0, 'muted');
    await until(async () => (await drawn()).peak <= 1, 'a muted sound is a line');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
});
