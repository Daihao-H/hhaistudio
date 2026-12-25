import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderIdentity, createExports, diskFull, exportCapabilities, exportsRoot, projectExportsFolder, ExportError, filterGraphCommand, frameBox, dimsForShortEdge, keepChanges, projectFiles, projectSizes, shareOf, writableFolder } from './exports.mjs';
import { encoders, hardwareEncoder } from '../../src/encoders.mjs';
import { allocateLanes, containMotion, fadeKeyframes, frameSpan, nleRate, ownLook, planNleTimeline, probeSource, xmemlDocument } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { pptxParts } from './slides.mjs';
import { filmSubtitleSrt, parseFilmSubtitleStyle } from './film-subtitle.mjs';
import { zipFiles } from './zip.mjs';
import { launch } from '../../src/host.mjs';
import { layoutTracks } from '../ui/src/lib/timeline-layout.ts';
import { filmHtml } from '../../src/film-doc.mjs';
import { JIANYING_DRAFT_PATH } from './jianying.mjs';
import { setup, hasFfmpeg, ffmpeg, children, end, processes, root, scratch, project, exportFolder, CUES, subtitles, until, ended, exported, probe, firstFrame, near, zipNames, zipEntries, parseXml, frameCount, threePages, fullProject } from './exports-test-kit.mjs';

before(setup);

test('editing software: an xmeml folder; pages rendered with alpha, footage placed, sound as clips or stems, subtitles as SRT', { ...ffmpeg, timeout: 240_000 }, async () => {
  const cut = join(scratch, 'Cut');
  mkdirSync(join(cut, 'footage'), { recursive: true });
  mkdirSync(join(cut, 'assets', 'audio', 'music'), { recursive: true });
  const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(cut, 'footage', 'shot one.mp4')]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', join(cut, 'assets', 'audio', 'music', 'bed.wav')]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(cut, 'voice.ogg')]);
  writeFileSync(join(cut, 'badge.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#2a6"/></svg>');
  writeFileSync(join(cut, 'title.html'), `<!doctype html><body style="margin:0"><div style="position:absolute;left:20px;top:20px;width:40px;height:40px;background:#fff"></div>
<script>window.film={duration:1,width:320,height:180,frame(t){}}</script></body>`);
  writeFileSync(join(cut, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'title.html', id: 'title' }] },
    { clips: [{ src: 'badge.svg', id: 'badge', at: 0.5, time: [0, 1], box: { x: 10, y: 20, w: 160 } }] },
    { hidden: true, clips: [{ src: 'title.html', id: 'title-2', at: 1 }] },
    { clips: [{ src: 'footage/shot one.mp4', id: 'shot', time: [0.4, 2], volume: 0.5 }, { src: 'footage/shot one.mp4', id: 'slow', at: 1.6, time: [1, 1.4], speed: 0.5 }] },
    { clips: [{ src: 'voice.ogg', id: 'voice', at: 0.2, time: [0, 0.8] }] },
    { muted: true, clips: [{ src: 'assets/audio/music/bed.wav', id: 'bed', speed: 2, volume: 0.7 }] },
  ] }));

  const done = await exported({ kind: 'nle', footage: 'render', fps: 25 }, 'Cut', cut);
  const folder = join(exportFolder(cut), 'Cut · Editor XML');
  /* the outputs are this system's paths: Windows separates them with \ */
  const rel = done.outputs.map((f) => f.slice(folder.length + 1).replaceAll('\\', '/'));
  assert.deepEqual(rel, ['Cut.xml', 'Cut.srt', 'media/badge.png', 'media/bed x2.wav', 'media/shot one x0.5.wav', 'media/shot one.mp4', 'media/slow.mov',
    'media/title-2.mov', 'media/title.mov', 'media/voice.wav']);
  assert.equal(done.out, join(folder, 'Cut.xml'));
  assert.equal(probe(join(folder, 'media', 'title.mov'), 'stream=codec_name,pix_fmt').split(',')[0], 'prores', 'ProRes 4444 for the other editors');
  assert.equal(readFileSync(join(folder, 'Cut.srt'), 'utf8'), filmSubtitleSrt(CUES));
  for (const page of ['title', 'title-2']) {
    const mov = join(folder, 'media', `${page}.mov`);
    assert.equal(probe(mov, 'stream=codec_name,profile,width,height'), 'prores,4444,320,180', page);
    assert.equal(frameCount(mov), 25, `${page}: one second at 25 fps`);
  }
  assert.equal(probe(join(folder, 'media', 'badge.png'), 'stream=width,height'), '160,80', 'the drawing drawn as big as it shows');
  assert.ok(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(folder, 'media', 'bed x2.wav')]).toString()) - 1) < 0.05, 'the bed at twice the speed');
  assert.ok(!existsSync(join(cut, '.film', 'cache', 'export')) || readdirSync(join(cut, '.film', 'cache', 'export')).length === 0, 'nothing left behind');
  assert.deepEqual(readdirSync(exportFolder(cut)).filter((n) => n.startsWith('.')), [], 'no half-made folder');

  const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) => {
    const text = (el, sel) => el.querySelector(sel)?.textContent ?? null;
    const clips = (kind) => [...doc.querySelectorAll(`sequence > media > ${kind} > track`)].map((track) => [...track.querySelectorAll(':scope > clipitem')].map((c) => ({
      name: text(c, ':scope > name'), enabled: text(c, ':scope > enabled'), start: Number(text(c, ':scope > start')), end: Number(text(c, ':scope > end')),
      in: Number(text(c, ':scope > in')), out: Number(text(c, ':scope > out')),
      effects: [...c.querySelectorAll(':scope > filter effectid')].map((e) => e.textContent), links: c.querySelectorAll(':scope > link').length,
      path: text(c, ':scope > file > pathurl'), file: c.querySelector(':scope > file')?.getAttribute('id'),
    })));
    return { timebase: text(doc, 'sequence > rate > timebase'), video: clips('video'), audio: clips('audio') };
  });
  assert.equal(error, null);
  assert.equal(found.timebase, '25');
  /* V1 is film.html's last picture track: the footage, at its trim, scaled up from 160 × 90, linked to its sound; the
     part at half speed rendered */
  const [[shot, slow], [hidden], [badge], [title]] = found.video;
  assert.deepEqual([slow.name, slow.start, slow.end, slow.in, slow.out, slow.effects], ['slow', 40, 60, 0, 20, []]);
  assert.deepEqual([shot.name, shot.start, shot.end, shot.in, shot.out, shot.links], ['shot', 0, 40, 10, 50, 2]);
  assert.deepEqual(shot.effects, ['basic']);
  assert.match(shot.path, /media\/shot%20one\.mp4$/);
  assert.deepEqual([hidden.name, hidden.enabled, hidden.start, hidden.end], ['title-2', 'FALSE', 25, 50]);
  assert.deepEqual([badge.name, badge.start, badge.end, badge.effects], ['badge', 13, 38, ['basic']]);
  assert.deepEqual([title.name, title.start, title.end, title.effects], ['title', 0, 25, []]);
  const sounds = found.audio.flat().map((c) => [c.name, c.enabled, c.start, c.end]);
  /* each named by its clip's id, as the pictures are: the footage's own sound, and its part at half speed; the voice,
     trimmed; the muted bed at twice the speed */
  assert.deepEqual(sounds, [['shot', 'TRUE', 0, 40], ['slow', 'TRUE', 40, 60], ['voice', 'TRUE', 5, 25], ['bed', 'FALSE', 0, 25]]);
  /* every clip's media is there for all of its frames; a sound at another speed is made as long as its clip, slowed or
     sped as the film plays it (an editor plays it at its own speed: shorter, it would stop halfway through its clip) */
  const paths = new Map(found.video.flat().concat(found.audio.flat()).filter((c) => c.path).map((c) => [c.file, fileURLToPath(c.path.replace(/^file:\/\/localhost\//, 'file:///'))]));
  for (const c of [...found.video.flat(), ...found.audio.flat()]) {
    const media = paths.get(c.file);
    if (/\.png$/.test(media)) continue;
    const frames = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', media]).toString()) * 25;
    assert.ok(c.out <= frames + 1, `${c.name}: its media has ${frames} frames, the clip plays to ${c.out}`);
    if (/ x[\d.]+\.wav$|\.mov$/.test(media)) assert.ok(Math.abs(frames - (c.end - c.start)) < 0.5 && c.in === 0, `${c.name}: ${frames} frames of media for ${c.end - c.start} on the timeline`);
  }
  /* sound to its end, not silence padded after half of it */
  const tail = spawnSync('ffmpeg', ['-hide_banner', '-ss', '0.65', '-i', join(folder, 'media', 'shot one x0.5.wav'), '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  assert.ok(Number(/max_volume: (-?[\d.]+) dB/.exec(tail)?.[1] ?? -99) > -20, 'the slowed sound plays to the end of its clip');

  /* the mixed stems instead, the media left where it is */
  const stems = await exported({ kind: 'nle', footage: 'render', fps: 25, audio: 'stems', media: 'link', subtitles: false }, 'Cut', cut);
  const folder2 = join(exportFolder(cut), 'Cut · Editor XML 2');
  assert.deepEqual(stems.outputs.map((f) => f.slice(folder2.length + 1).replaceAll('\\', '/')),
    ['Cut.xml', 'Cut.srt', 'media/Cut - footage.wav', 'media/Cut - voice.wav', 'media/badge.png', 'media/slow.mov', 'media/title-2.mov', 'media/title.mov']);
  const xml = readFileSync(stems.out, 'utf8');
  assert.match(xml, /<pathurl>file:\/\/localhost\/[^<]*\/Cut\/footage\/shot%20one\.mp4<\/pathurl>/, 'linked to the footage where it is');
  assert.ok(!xml.includes('<link>'), 'a stem is not linked to a picture');
});

test('剪映: the same timeline as a draft in 剪映\'s drafts folder, its media beside it, subtitles a text track', { ...ffmpeg, timeout: 240_000 }, async () => {
  /* the Cut project the editing-software test made */
  const cut = join(scratch, 'Cut');
  const drafts = join(scratch, 'JianyingPro Drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Cut', cut), { kind: 'nle', format: 'jianying', fps: 25 }));
  assert.equal(done.status, 'done', done.error);
  const folder = join(drafts, 'Cut');
  assert.equal(done.out, join(folder, 'draft_info.json'));
  assert.deepEqual(readdirSync(folder).sort(), ['draft_content.json', 'draft_info.json', 'draft_meta_info.json', 'media']);
  assert.equal(readFileSync(join(folder, 'draft_content.json'), 'utf8'), readFileSync(join(folder, 'draft_info.json'), 'utf8'));
  assert.deepEqual(readdirSync(drafts).filter((n) => n.startsWith('.')), [], 'no half-made draft');
  /* a page lossless, with its alpha (剪映 shows PNG's on both systems), and clear where the page draws nothing */
  const page = join(folder, 'media', 'title.mov');
  assert.equal(probe(page, 'stream=codec_name,pix_fmt'), 'png,rgba');
  const corner = execFileSync('ffmpeg', ['-v', 'error', '-i', page, '-frames:v', '1', '-vf', 'crop=1:1:200:120,format=rgba', '-f', 'rawvideo', '-']);
  assert.equal(corner[3], 0, 'transparent away from the page\'s box');
  /* the page holds still: its first and last pictures, for its whole second */
  assert.equal(frameCount(page), 2);
  assert.equal(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', page]).toString()), 1);
  const info = JSON.parse(readFileSync(done.out, 'utf8'));
  const meta = JSON.parse(readFileSync(join(folder, 'draft_meta_info.json'), 'utf8'));
  assert.deepEqual([meta.draft_name, meta.draft_fold_path, meta.draft_root_path, meta.draft_id], ['Cut', folder, drafts, info.id]);
  assert.deepEqual(info.canvas_config, { width: 320, height: 180, ratio: 'original' });
  assert.equal(info.fps, 25);
  /* every clip's material is a file in the draft's media folder */
  const materials = new Map([...info.materials.videos, ...info.materials.audios].map((m) => [m.id, m]));
  for (const seg of info.tracks.filter((t) => t.type !== 'text').flatMap((t) => t.segments)) {
    const m = materials.get(seg.material_id);
    assert.ok(m?.path.startsWith(`${JIANYING_DRAFT_PATH}/media/`) && existsSync(m.path.replace(JIANYING_DRAFT_PATH, folder)), `${m?.path}`);
  }
  /* the footage plays its own sound at its level, so there is no second clip of it */
  const shot = info.tracks.flatMap((t) => t.segments).find((s) => materials.get(s.material_id)?.path.endsWith('shot one.mp4') && s.clip);
  assert.equal(shot.volume, 0.5);
  assert.deepEqual(shot.target_timerange, { start: 0, duration: 1_600_000 });
  assert.deepEqual(shot.source_timerange, { start: 400_000, duration: 1_600_000 });
  /* the muted bed comes muted */
  assert.equal(info.tracks.find((t) => t.type === 'audio' && t.name === 'Music').attribute, 1);
  const text = info.tracks.find((t) => t.type === 'text');
  assert.deepEqual(info.materials.texts.map((m) => JSON.parse(m.content).text), CUES.map((c) => c.text));
  assert.deepEqual(text.segments.map((s) => s.target_timerange.start), [0, 800_000]);
  /* a drafts folder that refuses the write: the draft in the exports folder, said so, rather than no draft */
  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  chmodSync(drafts, 0o555);
  try {
    const refused = await ended(exports, exports.start(project('Cut', cut), { kind: 'nle', format: 'jianying', fps: 25 }));
    assert.equal(refused.status, 'done', refused.error);
    assert.equal(refused.draftsRefused, drafts);
    assert.ok(refused.out.startsWith(exportFolder(cut)), refused.out);
  } finally {
    chmodSync(drafts, 0o755);
  }
});

