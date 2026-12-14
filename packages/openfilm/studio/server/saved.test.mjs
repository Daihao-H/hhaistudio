import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeFolder, moveFile } from './files.mjs';
import { bringClip, libraryRel, listLibrary, saveClip, saveFile, saveGroup, takeSaved, fittedKeyframes } from './saved.mjs';

let saved;
let before;
beforeEach(() => {
  before = process.env.OPENFILM_SAVED;
  saved = join(mkdtempSync(join(tmpdir(), 'of-saved-')), 'Saved');
  process.env.OPENFILM_SAVED = saved;
});
afterEach(() => {
  if (before === undefined) delete process.env.OPENFILM_SAVED; else process.env.OPENFILM_SAVED = before;
});

/** A project with a title page that loads its own CSS, a picture and a page in a frame, beside another clip's page. */
function project() {
  const root = mkdtempSync(join(tmpdir(), 'of-saved-project-'));
  mkdirSync(join(root, 'pages'), { recursive: true });
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'pages', 'title.html'), '<!doctype html><link rel="stylesheet" href="title.css"><img src="../assets/logo.png"><h1 id="t">Hi</h1><iframe src="inset.html"></iframe><script>window.film={duration:2,frame(){}}</script>');
  writeFileSync(join(root, 'pages', 'title.css'), ':root { --accent: #ff5746; --size: 96px }\nh1 { color: var(--accent) }');
  writeFileSync(join(root, 'pages', 'inset.html'), '<!doctype html><p>Inset</p>');
  writeFileSync(join(root, 'pages', 'other.html'), '<!doctype html><p>Another clip</p>');
  writeFileSync(join(root, 'assets', 'logo.png'), 'png');
  writeFileSync(join(root, 'assets', 'unused.png'), 'unused');
  writeFileSync(join(root, 'assets', 'v.mp4'), 'mp4');
  writeFileSync(join(root, 'film.html'), `<meta name="viewport" content="width=1920, height=1080">
<section>
  <iframe id="title" src="pages/title.html" at="5" size="1080x1920" style="left: 10px; top: 20px; width: 400px; height: 200px" overrides='[{"at":"#t","text":"Hello","style":{"--accent":"#00ff00"}}]' data-link="T" data-props='[{"name":"Title","type":"text","at":"#t"}]'></iframe>
</section>
<section>
  <video id="v" src="assets/v.mp4#t=0,4" at="3" data-link="L"></video>
  <video id="w" src="assets/v.mp4#t=4,6" at="9" data-link="M"></video>
</section>
<section>
  <audio id="a" src="assets/v.mp4#t=0,4" at="3" data-link="L"></audio>
</section>
`);
  return root;
}

test('a saved clip is a folder of the library named as the person reads it, with every file it loads and none it does not', async () => {
  const root = project();
  const path = await saveClip(root, 'title', { name: 'Lower third', durationMs: 2000, w: 400, h: 200 });
  assert.equal(path, 'saved/Lower third');
  const dir = join(saved, 'Lower third');
  for (const rel of ['pages/title.html', 'pages/title.css', 'pages/inset.html', 'assets/logo.png']) assert.ok(existsSync(join(dir, 'files', rel)), rel);
  for (const rel of ['pages/other.html', 'assets/unused.png', 'film.html']) assert.ok(!existsSync(join(dir, 'files', rel)), rel);
  const kept = JSON.parse(readFileSync(join(dir, 'saved.json'), 'utf8'));
  assert.equal(kept.kind, 'clip');
  assert.equal(kept.clip.at, undefined, 'no place in time: it gets one where it is put');
  assert.equal(kept.clip.id, undefined);
  assert.deepEqual(kept.clip.attrs, { 'data-props': '[{"name":"Title","type":"text","at":"#t"}]' }, 'its properties kept (a component); a link to clips of the film it came from not');
  assert.deepEqual(kept.clip.overrides, [{ at: '#t', text: 'Hello', style: { '--accent': '#00ff00' } }]);
  assert.deepEqual(kept.clip.box, { x: 10, y: 20, w: 400, h: 200 });
  assert.equal(await saveClip(root, 'title', { name: 'Lower third' }), 'saved/Lower third 2', 'a name taken gets a number');
  await assert.rejects(saveClip(root, 'nope'), /not in the film/);
});

test('a clip saved to the library keeps its effect chain and audio fields, and another project takes them back', async () => {
  const fx = { effects: [
    { id: 'e1', effectId: 'adjust.brightness', params: { amount: 0.3 } },
    { id: 'e2', effectId: 'blur.gaussian', enabled: false, params: { radius: 8, quality: 'high' } },
  ] };
  const channelVolume = { left: 0.25, right: 1 };
  const panner = { balance: -0.4, mode: 'pan' };
  const root = mkdtempSync(join(tmpdir(), 'of-saved-fx-'));
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'v.mp4'), 'mp4');
  writeFileSync(join(root, 'film.html'), `<meta name="viewport" content="width=1920, height=1080">
<section>
  <video id="v" src="assets/v.mp4#t=0,4" at="3" fx='${JSON.stringify(fx)}' channelvolume='${JSON.stringify(channelVolume)}' panner='${JSON.stringify(panner)}'></video>
</section>
`);
  const path = await saveClip(root, 'v', { name: 'Shot' });
  assert.equal(path, 'saved/Shot');
  const kept = JSON.parse(readFileSync(join(saved, 'Shot', 'saved.json'), 'utf8'));
  assert.deepEqual([kept.clip.fx, kept.clip.channelVolume, kept.clip.panner], [fx, channelVolume, panner], 'its chain, its levels, its pan');
  assert.equal(kept.clip.id, undefined, 'no identity or place: those are given where it is put');
  /* another project takes it: the same chain and audio fields come with it */
  const other = mkdtempSync(join(tmpdir(), 'of-saved-fx-there-'));
  const taken = await takeSaved(other, path);
  assert.deepEqual([taken.clip.fx, taken.clip.channelVolume, taken.clip.panner], [fx, channelVolume, panner]);
});

test('the library lists files of any kind and folders as a project\'s media, a bundle as one entry with what it is', async () => {
  const root = project();
  mkdirSync(saved, { recursive: true });
  await makeFolder(saved, 'Logos');
  writeFileSync(join(saved, 'Logos', 'acme.svg'), '<svg/>');
  writeFileSync(join(saved, 'notes.pdf'), 'pdf');
  writeFileSync(join(saved, '.DS_Store'), 'x');
  await saveClip(root, 'title', { name: 'Lower third', durationMs: 2000, w: 400, h: 200, into: 'saved/Logos' });
  const { files, folders, pages } = await listLibrary();
  assert.deepEqual(folders, ['saved/Logos']);
  assert.deepEqual(pages, []);
  assert.deepEqual(files.map((f) => [f.path, f.kind]), [['saved/Logos/acme.svg', 'image'], ['saved/Logos/Lower third', 'page'], ['saved/notes.pdf', 'other']]);
  /* its page where the library has it, laid out and changed as its clip had it: the viewer plays it as the film did */
  assert.deepEqual(files[1].saved, {
    kind: 'clip', props: 1, durationMs: 2000, w: 400, h: 200, page: 'Logos/Lower third/files/pages/title.html',
    size: { w: 1080, h: 1920 }, overrides: [{ at: '#t', text: 'Hello', style: { '--accent': '#00ff00' } }],
  });
  /* a clip of a video or a sound: its file, which the pane plays and pictures (its waveform) as the file itself */
  await saveClip(root, 'v', { name: 'Shot' });
  const shot = (await listLibrary()).files.find((f) => f.path === 'saved/Shot');
  assert.equal(shot?.kind, 'video');
  assert.equal(/** @type {any} */ (shot?.saved)?.file, 'saved/Shot/files/assets/v.mp4');
});

test('a bundle moves and is renamed as a folder; taken into a project, its files go under saved/ there once, its page still finding them', async () => {
  const root = project();
  await saveClip(root, 'title', { name: 'Lower third' });
  await makeFolder(saved, 'Titles');
  await moveFile(saved, 'Lower third', 'Titles/Blue lower third');
  const other = mkdtempSync(join(tmpdir(), 'of-saved-other-'));
  const taken = await takeSaved(other, 'saved/Titles/Blue lower third');
  assert.ok('clip' in taken);
  assert.equal(taken.clip.src, 'saved/Titles/Blue-lower-third/pages/title.html');
  assert.deepEqual(taken.clip.overrides, [{ at: '#t', text: 'Hello', style: { '--accent': '#00ff00' } }]);
  for (const rel of ['pages/title.html', 'pages/title.css', 'assets/logo.png']) assert.ok(existsSync(join(other, 'saved/Titles/Blue-lower-third', rel)), rel);
  /* taken again: what is there is used, a file changed there is not written over */
  writeFileSync(join(other, 'saved/Titles/Blue-lower-third/assets/logo.png'), 'mine');
  await takeSaved(other, 'saved/Titles/Blue lower third');
  assert.equal(readFileSync(join(other, 'saved/Titles/Blue-lower-third/assets/logo.png'), 'utf8'), 'mine');
  await assert.rejects(takeSaved(other, 'saved/Titles'), /a folder/);
  await assert.rejects(takeSaved(other, 'saved/gone.png'), /not in Saved/);
});

test('a file of any kind is saved as itself, and taken as an import into assets/; a page with what it loads', async () => {
  const root = project();
  writeFileSync(join(root, 'assets', 'brief.pdf'), 'pdf');
  assert.equal(await saveFile(root, 'assets/logo.png'), 'saved/logo.png');
  assert.equal(await saveFile(root, 'assets/logo.png'), 'saved/logo.png', 'the same bytes there already are that file');
  assert.equal(await saveFile(root, 'assets/brief.pdf', { into: 'saved' }), 'saved/brief.pdf');
  assert.equal(await saveFile(root, 'pages/title.html'), 'saved/title');
  assert.ok(existsSync(join(saved, 'title', 'files', 'assets', 'logo.png')));
  const other = mkdtempSync(join(tmpdir(), 'of-saved-other-'));
  assert.deepEqual(await takeSaved(other, 'saved/logo.png'), { path: 'assets/logo.png' });
  assert.deepEqual(await takeSaved(other, 'saved/title'), { path: 'saved/title/pages/title.html' });
  await assert.rejects(saveFile(root, '../outside.png'), /a file of the project/);
  await assert.rejects(saveFile(root, 'assets/gone.png'), /not in the project/);
});

test('clips saved together keep their tracks and times from the first, and the links among them only', async () => {
  const root = project();
  const path = await saveGroup(root, ['title', 'v', 'a', 'w'], { name: 'Opener' });
  assert.equal(path, 'saved/Opener');
  const other = mkdtempSync(join(tmpdir(), 'of-saved-other-'));
  const taken = await takeSaved(other, path);
  assert.ok('clips' in taken);
  assert.deepEqual(taken.clips.map(({ track, at, clip }) => [track, at, clip.src, clip.attrs?.['data-link'] ?? null]), [
    [0, 2, 'saved/Opener/pages/title.html', null],
    [1, 0, 'saved/Opener/assets/v.mp4', 'L'],
    [1, 6, 'saved/Opener/assets/v.mp4', null],
    [2, 0, 'saved/Opener/assets/v.mp4', 'L'],
  ]);
  const listed = (await listLibrary()).files.find((f) => f.path === path);
  assert.deepEqual([listed?.kind, listed?.saved?.kind, listed?.saved?.count], ['page', 'group', 4]);
  await assert.rejects(saveGroup(root, ['title', 'gone']), /not all in the film/);
});

test('a video its sound was taken from keeps its voice in the library: the split mute and link go alone; a group with its sound keeps both', async () => {
  /* 阶段 D（执行书 §7）分离后的视频片段：muted（volume 0）+ data-link。QA 返工·修复 1：只存视频一条时，
     声音的另一半留在了原片里 —— 存库要恢复原声、去掉链接，否则重放是静音、无音频条的哑视频。 */
  const root = mkdtempSync(join(tmpdir(), 'of-saved-detach-'));
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'v.mp4'), 'mp4');
  writeFileSync(join(root, 'film.html'), `<meta name="viewport" content="width=1920, height=1080">
<section>
  <video id="d" src="assets/v.mp4#t=0,4" at="0" muted data-link="D"></video>
</section>
<section>
  <audio id="ds" src="assets/v.mp4#t=0,4" at="0" data-link="D"></audio>
</section>
`);
  /* 单存视频：恢复原声、去掉链接 —— 从素材库再拿出来的就是普通的含声视频 */
  const path = await saveClip(root, 'd', { name: 'Voice' });
  const clip = JSON.parse(readFileSync(join(saved, 'Voice', 'saved.json'), 'utf8')).clip;
  assert.equal(clip.volume, undefined, 'the saved clip plays its own sound again');
  assert.equal(clip.attrs?.['data-link'], undefined, 'the split link goes (its sound stayed behind in the film)');
  assert.deepEqual(clip.attrs, undefined, 'no empty attrs left behind');
  /* 用户手动静音的片段（音量 0 但无 data-link）不在本签名内：保持静音原样 */
  const taken = await takeSaved(root, path);
  assert.ok('clip' in taken);
  assert.equal(taken.clip.volume, undefined);

  /* 成组存（视频和它的声音都在组里）：静音与链接原样保留，成对重放 */
  await saveGroup(root, ['d', 'ds'], { name: 'Pair' });
  const group = JSON.parse(readFileSync(join(saved, 'Pair', 'saved.json'), 'utf8'));
  const clips = group.clips.map(({ clip }) => clip);
  const video = clips.find((c) => c.sound !== true);
  const sound = clips.find((c) => c.sound === true);
  assert.ok(video && sound, 'the group holds the picture and its sound');
  assert.equal(video.volume, 0, 'paired: the picture stays silent (its own sound clip plays)');
  assert.equal(video.attrs?.['data-link'], 'D', 'paired: the link is kept');
  assert.equal(sound.attrs?.['data-link'], 'D', 'paired: the sound keeps the link too');
});

test('a clip the person muted by hand stays silent in the library: it is no detached video', async () => {
  /* 手动静音（volume 0 但无 data-link）不在 isDetachedVideo 的签名内：存库不改它的音量，
     否则一个故意静音的片段从库里拿出来就自己出了声。 */
  const root = mkdtempSync(join(tmpdir(), 'of-saved-muted-'));
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'v.mp4'), 'mp4');
  writeFileSync(join(root, 'film.html'), `<meta name="viewport" content="width=1920, height=1080">
<section>
  <video id="m" src="assets/v.mp4#t=0,4" at="0" muted></video>
</section>
`);
  /* 单存：音量原样保留，仍是 0 */
  await saveClip(root, 'm', { name: 'Silent' });
  const clip = JSON.parse(readFileSync(join(saved, 'Silent', 'saved.json'), 'utf8')).clip;
  assert.equal(clip.volume, 0, 'muted by hand: it plays silent from the library too');
  assert.deepEqual(clip.attrs, undefined, 'no link was there, none is kept');

  /* 成组存，组里只有它自己（无 data-link）：同样不恢复原声 */
  await saveGroup(root, ['m'], { name: 'Lone' });
  const clips = JSON.parse(readFileSync(join(saved, 'Lone', 'saved.json'), 'utf8')).clips.map(({ clip }) => clip);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].volume, 0, 'alone in a group: its silence is kept too');
});

test('a place in the library is named from saved/', () => {
  assert.equal(libraryRel('saved'), '');
  assert.equal(libraryRel('saved/a/b.png'), 'a/b.png');
  assert.throws(() => libraryRel('assets/a.png'), /a place in Saved/);
  assert.throws(() => libraryRel(7), /a place in Saved/);
});

test('a clip brought from another project: its page and what it loads copied in under its project\'s name, once', async () => {
  const from = project();
  const root = mkdtempSync(join(tmpdir(), 'of-saved-into-'));
  const clip = { src: 'pages/title.html', overrides: [{ at: '#t', t: [24, 24] }] };
  const { clip: brought } = await bringClip(root, from, clip, 'Launch: v2');
  assert.deepEqual(brought, { ...clip, src: 'pasted/Launch-v2/pages/title.html' });
  for (const f of ['pages/title.html', 'pages/title.css', 'pages/inset.html', 'assets/logo.png']) assert.ok(existsSync(join(root, 'pasted/Launch-v2', f)), f);
  for (const f of ['pages/other.html', 'assets/unused.png', 'film.html']) assert.ok(!existsSync(join(root, 'pasted/Launch-v2', f)), `${f} is not the clip's`);
  /* changed here since: brought again, it is used as it is */
  writeFileSync(join(root, 'pasted/Launch-v2/pages/title.css'), 'h1 { color: red }');
  await bringClip(root, from, clip, 'Launch: v2');
  assert.equal(readFileSync(join(root, 'pasted/Launch-v2/pages/title.css'), 'utf8'), 'h1 { color: red }');
  await assert.rejects(bringClip(root, from, { src: 'pages/gone.html' }, 'Launch'), /not in its project/);
});

test('the clips of two pages brought from one project: the files of each, under one place for that project', async () => {
  const from = project();
  writeFileSync(join(from, 'pages', 'other.html'), '<!doctype html><img src="../assets/v.mp4"><p>Another clip</p>');
  const root = mkdtempSync(join(tmpdir(), 'of-saved-two-'));
  const one = await bringClip(root, from, { src: 'pages/title.html' }, 'Launch');
  const two = await bringClip(root, from, { src: 'pages/other.html' }, 'Launch');
  assert.deepEqual([one.clip.src, two.clip.src], ['pasted/Launch/pages/title.html', 'pasted/Launch/pages/other.html']);
  for (const f of ['assets/logo.png', 'assets/v.mp4', 'pages/other.html']) assert.ok(existsSync(join(root, 'pasted/Launch', f)), f);
});

test('a filter of OpenFilm\'s library is taken as its layer page under the filter\'s own name', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-saved-filter-'));
  const taken = /** @type {{ clip: { src: string } }} */ (await takeSaved(root, 'openfilm/filters/bw'));
  assert.equal(taken.clip.src, 'saved/openfilm/filters-bw/layer.html');
  assert.ok(existsSync(join(root, 'saved/openfilm/filters-bw/layer.html')));
  /* the layer itself, and a folder of the filters' pictures, are what they are */
  await assert.rejects(takeSaved(root, 'openfilm/filters/nothing-here/deeper'));
});

test('an OpenFilm bundle whose saved.json is gone is written from what it has', async () => {
  const before = process.env.OPENFILM_BUILT_IN_LIBRARY;
  const lib = mkdtempSync(join(tmpdir(), 'of-lib-'));
  mkdirSync(join(lib, 'stickers', 'emoji', 'medal', 'files'), { recursive: true });
  writeFileSync(join(lib, 'stickers', 'emoji.html'), '<!doctype html><p>emoji</p>');
  writeFileSync(join(lib, 'stickers', 'emoji', 'medal', 'files', 'emoji.png'), 'png');
  process.env.OPENFILM_BUILT_IN_LIBRARY = lib;
  try {
    const root = mkdtempSync(join(tmpdir(), 'of-saved-heal-'));
    const taken = /** @type {{ clip: { src: string } }} */ (await takeSaved(root, 'openfilm/stickers/emoji/medal'));
    assert.equal(taken.clip.src, 'saved/openfilm/stickers-emoji-medal/emoji.html');
    assert.ok(existsSync(join(root, taken.clip.src)));
    const about = JSON.parse(readFileSync(join(lib, 'stickers', 'emoji', 'medal', 'saved.json'), 'utf8'));
    assert.deepEqual([about.kind, about.clip.src, about.durationMs], ['clip', 'emoji.html', 3000]);
    assert.ok(existsSync(join(lib, 'stickers', 'emoji', 'medal', 'files', 'emoji.html')));
    /* written once: taken again, it is the same clip */
    const again = /** @type {{ clip: { src: string } }} */ (await takeSaved(root, 'openfilm/stickers/emoji/medal'));
    assert.equal(again.clip.src, taken.clip.src);
  } finally {
    if (before === undefined) delete process.env.OPENFILM_BUILT_IN_LIBRARY; else process.env.OPENFILM_BUILT_IN_LIBRARY = before;
  }
});

/** A project whose clips move by @keyframes in film.html's style. */
function moving(extra = '') {
  const root = mkdtempSync(join(tmpdir(), 'of-saved-moving-'));
  writeFileSync(join(root, 'a.jpg'), 'jpg');
  writeFileSync(join(root, 'film.html'), `<meta name="viewport" content="width=1920, height=1080">
<style>
@keyframes pop { from { scale: 2; } to { scale: 1; } }
@keyframes unused { from { opacity: 0; } to { opacity: 1; } }
${extra}
</style>
<section>
  <img id="one" src="a.jpg#t=0,2" style="animation: pop .5s ease-out both">
  <img id="two" src="a.jpg#t=0,2" at="2">
</section>
`);
  return root;
}

test('saved clips keep the @keyframes they play, and only those', async () => {
  const root = moving();
  const group = await saveGroup(root, ['one', 'two'], { name: 'Moving' });
  const about = JSON.parse(readFileSync(join(saved, 'Moving', 'saved.json'), 'utf8'));
  assert.deepEqual(Object.keys(about.keyframes), ['pop']);
  await saveClip(root, 'one', { name: 'One' });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(saved, 'One', 'saved.json'), 'utf8')).keyframes), ['pop']);
  await saveClip(root, 'two', { name: 'Two' });
  assert.equal(JSON.parse(readFileSync(join(saved, 'Two', 'saved.json'), 'utf8')).keyframes, undefined);

  const taken = await takeSaved(moving(), group);
  assert.deepEqual(Object.keys(taken.keyframes), ['pop']);
  assert.match(taken.clips[0].clip.style, /animation: pop /);
});

test('a saved clip\'s @keyframes never change what the film\'s own clips play', async () => {
  const group = await saveGroup(moving(), ['one'], { name: 'Moving' });
  /* a film with another `pop`: the bundle's takes a name of its own, its clip with it */
  const root = moving();
  writeFileSync(join(root, 'film.html'), readFileSync(join(root, 'film.html'), 'utf8').replace('scale: 2;', 'scale: 3;'));
  const taken = await takeSaved(root, group);
  assert.deepEqual(Object.keys(taken.keyframes), ['pop-2']);
  assert.match(taken.clips[0].clip.style, /animation: pop-2 /);
  assert.match(taken.keyframes['pop-2'], /scale: 2/);
  /* the same `pop` already there: nothing new */
  const same = await takeSaved(moving(), group);
  assert.deepEqual(Object.keys(same.keyframes), ['pop']);
});

test('a renamed @keyframes changes only the name an animation plays, not a property or a url that reads the same', () => {
  const { keyframes, named } = fittedKeyframes({ rotate: 'to { rotate: 1turn; }' }, { rotate: 'to { rotate: -1turn; }' });
  assert.deepEqual(Object.keys(keyframes), ['rotate-2']);
  const clip = named({ src: 'a.jpg', style: 'rotate: 10deg; background: url(rotate.png); animation: rotate 1s both' });
  assert.match(clip.style, /rotate: 10deg/);
  assert.match(clip.style, /url\(rotate\.png\)/);
  assert.match(clip.style, /animation: rotate-2 1s both/);
});

test('a clip\'s own motion keyframes keep their shape when renamed, so they are still read as a clip\'s own', () => {
  const { keyframes, named } = fittedKeyframes({ 'x--scale': 'from { scale: 2; } to { scale: 1; }' }, { 'x--scale': 'from { scale: 3; } to { scale: 1; }' });
  assert.deepEqual(Object.keys(keyframes), ['x-2--scale']);
  assert.match(named({ src: 'a.jpg', style: 'animation: x--scale 1s both' }).style, /animation: x-2--scale 1s both/);
});
