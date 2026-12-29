import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CROSSFADE_MAX_MS, clampCrossfadeMs, autoCrossfadeFades, clipFade, clipFadeCurve, clipIdFor, clipKind, clipSpan, clipSpanLoose, clipSpeed, effectiveFades, fadeGain, fadeKnots, fadeRamp, filmHtml, fittedFade, kindOf, parseFilm, pictureRect, readFilm, readFilmFile, soundRole, sourceAt, srcHref } from './film-doc.mjs';
import * as filmDoc from './film-doc.mjs';

const film = (clip) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [clip] }] });
const problems = (value) => readFilm(value).problems.join('\n');
/** A film.html of these tracks (each a list of clip elements), with this head. */
const page = (tracks, head = '<meta name="viewport" content="width=1080, height=1920">') =>
  `<!doctype html>\n<html>\n<head>\n${head}\n</head>\n<body>\n${tracks.map((t) => `<section>\n${t.map((c) => `  ${c}\n`).join('')}</section>\n`).join('')}</body>\n</html>\n`;
const said = (text) => readFilmFile(text).problems.join('\n');

test('a film.html reads as its value: the viewport its stage, each section a track, each element a clip', () => {
  const { doc, problems: found } = readFilmFile(page([
    ['<iframe id="hook" src="01-hook.html#t=0,3.5"></iframe>'],
    [
      '<video id="talk" src="assets/source.mp4#t=412.3,428.8" at="75.019" speed="1.08" volume="1.5" class="card wide" style="left: 56px; top: 420px; width: 968px; rotate: -2deg; border-radius: 24px"></video>',
      '<img src="logo.png#t=0,4" at="2" alt="the logo">',
      '<audio src="assets/audio/music/bed.mp3#t=12" muted></audio>',
    ],
  ]));
  assert.deepEqual(found, []);
  assert.deepEqual(doc.stage, { w: 1080, h: 1920 });
  assert.deepEqual(doc.tracks[0].clips, [{ src: '01-hook.html', id: 'hook', time: [0, 3.5] }]);
  assert.deepEqual(doc.tracks[1].clips, [
    { src: 'assets/source.mp4', id: 'talk', at: 75.019, time: [412.3, 428.8], box: { x: 56, y: 420, w: 968, r: -2 }, volume: 1.5, speed: 1.08, class: 'card wide', style: 'border-radius: 24px' },
    { src: 'logo.png', id: 'logo', at: 2, time: [0, 4], attrs: { alt: 'the logo' } },
    { src: 'assets/audio/music/bed.mp3', id: 'bed', time: [12], volume: 0 },
  ]);
});

test('written back, an unchanged film is the same text; a change rewrites only its own element', () => {
  const text = page([
    ['<!-- the opening -->', '<iframe id="hook" src="01-hook.html#t=0,3.5"></iframe>'],
    ['<video id="talk"   src="a.mp4"  class="card"\n         style="left: 0px; top: 0px; width: 100px"></video>', '<audio id="bed" src="bed.mp3"></audio>'],
  ], '<meta name="viewport" content="width=1080, height=1920">\n<style>\n  .card { object-fit: cover; }\n</style>');
  const { value } = readFilmFile(text);
  assert.equal(filmHtml(value, text), text);
  value.tracks[1].clips[1].at = 4;
  const out = filmHtml(value, text);
  assert.ok(out.includes('<video id="talk"   src="a.mp4"  class="card"\n         style="left: 0px; top: 0px; width: 100px"></video>'), 'the clip that did not change keeps its text');
  assert.ok(out.includes('<audio id="bed" src="bed.mp3" at="4"></audio>'));
  assert.ok(out.includes('<!-- the opening -->\n  <iframe id="hook"'), 'a comment stays with the clip after it');
  assert.ok(out.includes('.card { object-fit: cover; }'), 'the head is the file\'s own');
});

test('a clip moved to another track takes its text along; a new track and a new stage are written', () => {
  const text = page([['<img id="a" src="a.png#t=0,2">'], ['<img id="b" src="b.png#t=0,2" at="2">']]);
  const { value } = readFilmFile(text);
  value.tracks[0].clips.push(value.tracks[1].clips.pop());
  value.tracks.push({ clips: [], hidden: true });
  value.stage = { w: 1920, h: 1080 };
  const out = filmHtml(value, text);
  assert.match(out, /<section>\n {2}<img id="a" src="a.png#t=0,2">\n {2}<img id="b" src="b.png#t=0,2" at="2">\n<\/section>\n<section>\n<\/section>\n<section hidden>\n<\/section>/);
  assert.match(out, /<meta name="viewport" content="width=1920, height=1080">/);
  assert.deepEqual(readFilmFile(out).doc.tracks.map((t) => t.clips.length), [2, 0, 0]);
});

test('a clip written without an id gets its name written, so it stays put', () => {
  const text = page([['<audio src="vo/line.m4a"></audio>', '<audio src="vo/line.m4a" at="3"></audio>']]);
  const { value, doc } = readFilmFile(text);
  assert.deepEqual(doc.tracks[0].clips.map((c) => c.id), ['line', 'line-2']);
  assert.match(filmHtml(value, text), /<audio id="line" src="vo\/line.m4a"><\/audio>\n {2}<audio id="line-2" src="vo\/line.m4a" at="3"><\/audio>/);
});

test('a file\'s name may hold any character: src escapes only %, # and ?, and reads back the same path', () => {
  const names = ['assets/a#b.png', 'assets/what?.png', 'assets/100%.png', 'assets/a%20b.png', 'assets/封面，标题！.png', "assets/it's (1) [v2] & co.png"];
  const value = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: names.map((src, i) => ({ id: `c${i}`, src, at: i, time: [0, 1] })) }] };
  const text = filmHtml(value);
  assert.match(text, /src="assets\/a%23b\.png#t=0,1"/);
  assert.match(text, /src="assets\/what%3F\.png#t=0,1"/);
  assert.match(text, /src="assets\/100%25\.png#t=0,1"/);
  assert.match(text, /src="assets\/a%2520b\.png#t=0,1"/);
  assert.match(text, /src="assets\/封面，标题！\.png#t=0,1"/, 'written as it is');
  const { doc, problems: said } = readFilmFile(text);
  assert.deepEqual(said, []);
  assert.deepEqual(doc.tracks[0].clips.map((c) => c.src), names);
  assert.deepEqual(doc.tracks[0].clips.map((c) => c.time), names.map(() => [0, 1]));
});

test('a src written by hand: its escapes are read, a bare % is a %, an address is kept, a # in a name is told', () => {
  const srcs = (els) => readFilmFile(page([els])).doc.tracks[0].clips.map((c) => c.src);
  assert.deepEqual(srcs(['<img src="assets/my%20file.png#t=0,2">', '<img src="assets/100%.png#t=0,2" at="2">', '<img src="assets/%E5%9B%BE.png#t=0,2" at="4">']),
    ['assets/my file.png', 'assets/100%.png', 'assets/图.png']);
  assert.deepEqual(srcs(['<video src="https://x.test/a%20b.mp4"></video>']), ['https://x.test/a%20b.mp4']);
  assert.match(said(page([['<img src="assets/a#b.png#t=0,2">']])), /A # in the file's name is written %23/);
  assert.equal(srcHref('https://x.test/a.mp4?v=1#x'), 'https://x.test/a.mp4?v=1#x');
});

test('a new film is a whole page; a box at 0, 0 is written as one', () => {
  const out = filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [{ clips: [{ src: 'a.mp4', id: 'a', box: { x: 0, y: 0 }, time: [0, 2] }] }] });
  assert.equal(out, '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1080, height=1920">\n</head>\n<body>\n'
    + '<section>\n  <video id="a" src="a.mp4#t=0,2" style="left: 0px; top: 0px"></video>\n</section>\n</body>\n</html>\n');
  assert.deepEqual(readFilmFile(out).doc.tracks[0].clips[0].box, { x: 0, y: 0 });
});

test('the head, body and html tags may be left out, as in any page', () => {
  const { doc, problems: found } = readFilmFile('<meta name="viewport" content="width=640, height=360">\n<section><img src="a.png#t=0,1"></section>\n');
  assert.deepEqual(found, []);
  assert.deepEqual(doc.stage, { w: 640, h: 360 });
  assert.equal(doc.tracks[0].clips[0].src, 'a.png');
  assert.deepEqual(readFilmFile('<section></section>').doc.stage, { w: 1920, h: 1080 }, 'without a viewport, 1920 × 1080');
});

test('every problem is said at once, at its line, with what to write instead', () => {
  const text = page([[
    '<video src="a.mp4" autoplay data-start="2" time="1 4" style="transform: scale(2); left: 10%"></video>',
    '<div>hi</div>',
    '<img src="b.mp4">',
  ]]);
  const found = said(text);
  assert.match(found, /film\.html:8: <video src="a\.mp4">: autoplay is not an attribute of a clip → nothing: the film plays its clips itself/);
  assert.match(found, /data-start is not an attribute of a clip → at="…"/);
  assert.match(found, /time is not an attribute of a clip → the part of the file goes on src as a media fragment: src="a\.mp4#t=2,6"/);
  assert.match(found, /transform would move the clip — a picture is placed by left, top, width, height and rotate/);
  assert.match(found, /left is stage px, like left: 120px — "10%" is not/);
  assert.match(found, /film\.html:9: <div> in a track — a track holds clips/);
  assert.match(found, /film\.html:10: <img src="b\.mp4">: "b\.mp4" is a video, a clip of <video> — <img> is for a still/);
  assert.equal(found.split('\n').length, 7, 'the <div> is said once, not its text and end tag too');
});

test('what says nothing to the film is kept: a track\'s id, class or label, a sound\'s class', () => {
  const text = '<section id="voices" class="vo" aria-label="Voice-over"><audio id="v1" src="vo/1.wav" class="voice" lang="zh"></audio></section>';
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.deepEqual(doc.tracks[0].attrs, { id: 'voices', class: 'vo', 'aria-label': 'Voice-over' });
  assert.deepEqual(doc.tracks[0].clips[0].attrs, { class: 'voice', lang: 'zh' });
  /* a flag changed: the section is written anew, and keeps them */
  value.tracks[0].muted = true;
  assert.match(filmHtml(value, text), /<section id="voices" class="vo" aria-label="Voice-over" muted>/);
  assert.match(said('<section role="list"></section>'), /role is not an attribute of a track/);
});

test('an <audio> of a video file is that video\'s sound alone, its picture a clip of its own', () => {
  const text = page([['<video id="v" src="talk.mp4#t=4,9" at="2" muted></video>'], ['<audio id="v-sound" src="talk.mp4#t=4,9" at="2" speed="1.5"></audio>']]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  const sound = doc.tracks[1].clips[0];
  assert.deepEqual(sound, { src: 'talk.mp4', id: 'v-sound', sound: true, at: 2, time: [4, 9], speed: 1.5 });
  assert.equal(kindOf(sound), 'sound');
  assert.equal(kindOf(doc.tracks[0].clips[0]), 'video');
  assert.equal(filmHtml(value, text), text);
  /* written new, it is an <audio> again */
  assert.match(filmHtml({ stage: { w: 10, h: 10 }, tracks: [{ clips: [sound] }] }), /<audio id="v-sound" src="talk.mp4#t=4,9" at="2" speed="1.5"><\/audio>/);
  assert.match(problems(film({ src: 'a.wav', sound: true })), /sound is true, on a clip of a video file's sound alone/);
});

test('a film runs no script, and holds nothing but tracks of clips', () => {
  assert.match(said(page([[]], '<script>go()</script>')), /film\.html:4: a film runs no script/);
  assert.match(said('<section><video src="a.mp4"><source src="a.webm"></video></section>'), /<video src="a\.mp4"> holds nothing: its file is its own src/);
  assert.match(said('<p>Title</p>'), /<p> — a film's body is its tracks/);
  assert.match(said('<section><video src="a.mp4"></section>'), /<video src="a\.mp4"> has no <\/video>/);
  assert.match(said('<section><video src="a.mp4#start=2"></video></section>'), /src's fragment says which seconds of the file it plays, like src="a\.mp4#t=2,6"/);
  assert.match(said(page([[]], '<style>.card { transition: opacity 1s }</style>')), /film\.html:4: a transition's progress is history/);
  assert.match(said('<section><img src="a.png#t=0,1" style="transition: opacity 1s"></section>'), /a transition's progress is history/);
  assert.equal(said(page([[]], '<style>.card { border-radius: 8px }</style>')), '');
  assert.match(said('<section><iframe src="a.html" volume="0.5"></iframe><img src="b.png#t=0,1" speed="2"></section>'), /a page has no sound: a sound is a clip of its own[\s\S]*a still has no speed/);
});

test('a clip moves by CSS animation on its own time: keyframes in the film\'s style move it on top of its box, never place it', () => {
  const css = '<style>@keyframes push { from { translate: 100vw 0; opacity: 0 } to { translate: 0 0; opacity: 1 } } @keyframes zoom { to { scale: 1.1; rotate: 4deg } }</style>';
  const text = page([['<video src="a.mp4#t=0,4" style="left: 0px; top: 0px; width: 1080px; animation: push .6s ease-out both, zoom var(--clip-length) linear both"></video>']], css);
  assert.equal(said(text), '');
  const { doc } = readFilmFile(text);
  assert.equal(doc.tracks[0].clips[0].style, 'animation: push .6s ease-out both, zoom var(--clip-length) linear both');
  assert.match(said(page([[]], '<style>@keyframes slide { to { left: 200px } }</style>')), /@keyframes slide: left would place the clip — keyframes move a picture with translate/);
  assert.match(said(page([[]], '<style>@keyframes spin { to { transform: rotate(90deg) } }</style>')), /@keyframes spin: transform would place the clip/);
  /* still, a clip is placed only by its box */
  assert.match(said('<section><img src="a.png#t=0,1" style="translate: 10px 0"></section>'), /translate would move the clip/);
});

test('the film\'s keyframes are read, and written back only where they changed', () => {
  const text = page([['<img id="a" src="a.png#t=0,2" style="animation: a--scale 2s linear both">']], '<meta name="viewport" content="width=1080, height=1920">\n<style>\n  .card { border-radius: 8px }\n  @keyframes a--scale { 0% { scale: 1 } 100% { scale: 1.2 } }\n  @keyframes old { to { opacity: 0 } }\n</style>');
  const { value } = readFilmFile(text);
  assert.deepEqual(value.keyframes, { 'a--scale': '0% { scale: 1 } 100% { scale: 1.2 }', old: 'to { opacity: 0 }' });
  /* not said: as the file has them */
  assert.equal(filmHtml({ stage: value.stage, tracks: value.tracks }, text), text);
  const next = filmHtml({ ...value, keyframes: { 'a--scale': '0% { scale: 1 } 100% { scale: 1.5 }', 'a--rotate': '0% { rotate: 0deg } 100% { rotate: 8deg }' } }, text);
  assert.match(next, /\.card \{ border-radius: 8px \}\n  @keyframes a--scale \{ 0% \{ scale: 1 \} 100% \{ scale: 1\.5 \} \}\n  @keyframes a--rotate \{ 0% \{ rotate: 0deg \} 100% \{ rotate: 8deg \} \}\n<\/style>/);
  assert.doesNotMatch(next, /@keyframes old/);
  assert.deepEqual(readFilmFile(next).problems, []);
  /* a film without a <style> gets one */
  const bare = page([['<img id="a" src="a.png#t=0,2">']]);
  assert.match(filmHtml({ ...readFilmFile(bare).value, keyframes: { k: 'to { scale: 2 }' } }, bare), /<style>\n  @keyframes k \{ to \{ scale: 2 \} \}\n<\/style>\n/);
});

test('what the value says wrong is said at the clip\'s line', () => {
  const found = said(page([['<img src="a.png#t=0,2">'], ['<video id="x" src="a.mp4#t=5,2"></video>', '<video id="x" src="b.mp4" speed="101"></video>']]));
  assert.match(found, /film\.html:11: its part of the file \(#t=5,2\) has to end after it starts/);
  assert.match(found, /film\.html:12: speed has to be a number from 0.1 to 100/);
});

test('media fragments: seconds, a start alone, clock times', () => {
  const clip = (src) => readFilmFile(`<section><video src="${src}"></video></section>`).doc.tracks[0].clips[0];
  assert.deepEqual(clip('a.mp4#t=2,6').time, [2, 6]);
  assert.deepEqual(clip('a.mp4#t=2').time, [2]);
  assert.deepEqual(clip('a.mp4#t=,6').time, [0, 6]);
  assert.deepEqual(clip('a.mp4#t=npt:1:02.5,1:10').time, [62.5, 70]);
  assert.equal(clip('a.mp4#t=0').time, undefined);
});

test('fast and slow video and sound clips keep their speed, source trim and duration through a save', () => {
  for (const src of ['a.mp4', 'a.wav']) for (const speed of [0.1, 0.25, 4.25, 8, 16, 50]) {
    const value = film({ src, id: 'fast', at: 2, time: [8, 72], speed });
    assert.equal(problems(value), '');
    const saved = readFilmFile(filmHtml(value));
    assert.deepEqual(saved.problems, []);
    const clip = saved.doc.tracks[0].clips[0];
    assert.equal(clip.speed, speed);
    assert.deepEqual(clip.time, [8, 72]);
    const span = clipSpan(clip, 80);
    assert.equal(span.length, 64 / speed);
    assert.equal(sourceAt(span, 1, clip, 80), 8 + speed);
  }
  for (const speed of [0, 0.09, 100.01, Infinity, NaN]) {
    assert.match(problems(film({ src: 'a.mp4', speed })), /speed has to be a number/);
  }
});

test('speedCurve is validated, rounded to milliseconds and survives a save on video and sound clips', () => {
  const curve = [{ at: 0, speed: 1 }, { at: 1.23456, speed: 4 }, { at: 3, speed: 0.5 }];
  for (const src of ['a.mp4', 'a.wav']) {
    const value = film({ src, id: 'curved', time: [2, 6], speed: 2, speedCurve: curve });
    assert.equal(problems(value), '');
    const saved = readFilmFile(filmHtml(value));
    assert.deepEqual(saved.problems, []);
    assert.deepEqual(saved.doc.tracks[0].clips[0].speedCurve, [{ at: 0, speed: 1 }, { at: 1.235, speed: 4 }, { at: 3, speed: 0.5 }]);
    assert.equal(clipSpeed(saved.doc.tracks[0].clips[0]), 1, 'the curve replaces scalar speed');
  }
  assert.match(problems(film({ src: 'a.html', speedCurve: curve })), /unrecognised field: speedCurve/);
  assert.match(problems(film({ src: 'a.png', speedCurve: curve })), /unrecognised field: speedCurve/);
  const taggedPage = readFilmFile(filmHtml(film({ src: 'a.html' })).replace(/<iframe /, `<iframe speedcurve='${JSON.stringify(curve)}' `));
  assert.match(taggedPage.problems.join('\n'), /page has no speed/);
});

test('speedCurve rejects malformed points, unordered times and a point at the source end', () => {
  const curved = (speedCurve, time = [0, 4]) => problems(film({ src: 'a.mp4', time, speedCurve }));
  assert.match(curved([{ at: 0, speed: 1 }]), /at least 2 points/);
  assert.match(curved([{ at: 1, speed: 1 }, { at: 2, speed: 2 }]), /first point has to be at 0/);
  assert.match(curved([{ at: 0, speed: 1 }, { at: 0, speed: 2 }]), /strictly increasing/);
  assert.match(curved([{ at: 0, speed: 1 }, { at: 2, speed: 2 }, { at: 1, speed: 3 }]), /strictly increasing/);
  assert.match(curved([{ at: 0, speed: 0.09 }, { at: 2, speed: 2 }]), /speed has to be a number from 0.1 to 100/);
  assert.match(curved([{ at: 0, speed: 1 }, { at: 4, speed: 2 }]), /last point has to be before the clip's source end/);
  assert.match(curved([{ at: 0, speed: 1, ease: 'linear' }, { at: 2, speed: 2 }]), /takes at and speed only/);
  assert.match(curved([{ at: 0, speed: 1 }, { at: -1, speed: 2 }]), /at has to be seconds from the source start/);
  assert.match(curved([{ at: 0, speed: 1 }, { at: NaN, speed: 2 }]), /at has to be seconds from the source start/);
  assert.equal(curved([{ at: 0, speed: 1 }, { at: 3.999, speed: 2 }]), '');
});

test('timeRemap persists output-to-source keyframes and drives the shared clip timing', () => {
  const timeRemap = {
    clipId: 'remapped', enable: true, interpMode: 'blend', reverse: false, audioFollow: false,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0.4, dy: 0.1 }, inType: 'linear', outType: 'bezier' },
      { id: 'end', outTime: 2, srcTime: 4, inHandle: { dx: 0.4, dy: 0.1 }, outHandle: { dx: 0, dy: 0 }, inType: 'bezier', outType: 'linear' },
    ],
  };
  const value = film({ src: 'a.mp4', id: 'remapped', time: [1, 5], timeRemap });
  assert.equal(problems(value), '');
  const text = filmHtml(value);
  assert.match(text, /timeremap='/);
  const saved = readFilmFile(text);
  assert.deepEqual(saved.problems, []);
  assert.deepEqual(saved.doc.tracks[0].clips[0].timeRemap, timeRemap);
  assert.equal(filmHtml(saved.value, text), text);
  const clip = saved.doc.tracks[0].clips[0];
  const span = clipSpan(clip, 10);
  assert.equal(span.length, 2);
  assert.equal(sourceAt(span, 0, clip, 10), 1);
  assert.ok(Math.abs(sourceAt(span, 1, clip, 10) - 3) < 1e-4);
  assert.equal(sourceAt(span, 2, clip, 10), 5);
  assert.ok(Math.abs(filmDoc.filmAt(span, 3) - 1) < 1e-4);
  assert.ok(Math.abs(filmDoc.filmAt(span, 5) - 2) < 1e-4);
});

test('timeRemap rejects malformed configuration and never shares a clip with legacy speedCurve', () => {
  const base = {
    clipId: 'a', enable: true, interpMode: 'nearest', reverse: false, audioFollow: false,
    keyframes: [
      { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
      { id: 'end', outTime: 4, srcTime: 4, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear', outType: 'linear' },
    ],
  };
  const remap = (patch) => problems(film({ src: 'a.mp4', time: [0, 4], timeRemap: { ...base, ...patch } }));
  assert.match(remap({ interpMode: 'flow' }), /interpMode/);
  assert.match(remap({ keyframes: [base.keyframes[0]] }), /at least 2/);
  assert.match(remap({ keyframes: [base.keyframes[0], { ...base.keyframes[1], outTime: NaN }] }), /outTime/);
  assert.match(remap({ keyframes: [base.keyframes[0], { ...base.keyframes[1], outType: 'smooth' }] }), /outType/);
  assert.match(problems(film({ src: 'a.mp4', time: [0, 4], speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 2 }], timeRemap: base })), /cannot use both/);
  assert.match(problems(film({ src: 'a.html', timeRemap: base })), /unrecognised field: timeRemap/);
  assert.match(problems(film({ src: 'a.png', timeRemap: base })), /unrecognised field: timeRemap/);
});

test('audioFx keeps an ordered processor chain through film.html round-trips on sound-bearing clips', () => {
  const audioFx = [
    { type: 'eq', params: { bands: [{ type: 'peaking', freq: 1200, q: 1.4, gainDb: 3 }] } },
    { type: 'compressor', params: { thresholdDb: -20, ratio: 3 } },
    { type: 'gate', params: { thresholdDb: -45 } },
    { type: 'limiter', params: { ceilingDb: -1 } },
  ];
  for (const src of ['a.mp4', 'a.wav']) {
    const value = film({ src, id: 'processed', audioFx });
    const text = filmHtml(value);
    assert.match(text, /audiofx='\[\{"type":"eq"/);
    const back = readFilmFile(text);
    assert.deepEqual(back.problems, []);
    assert.deepEqual(back.doc.tracks[0].clips[0].audioFx, audioFx);
    assert.equal(filmHtml(back.value, text), text, 'a second write sees no difference');
  }
  assert.match(problems(film({ src: 'a.html', audioFx })), /unrecognised field: audioFx/);
  assert.match(problems(film({ src: 'a.png', audioFx })), /unrecognised field: audioFx/);
});

test('audioFx rejects unknown processors, malformed nested EQ bands and non-finite parameters', () => {
  const audioFx = (value) => problems(film({ src: 'a.wav', audioFx: value }));
  assert.match(audioFx({ type: 'eq', params: { bands: [] } }), /audioFx: must be a list/);
  assert.match(audioFx([{ type: 'reverb', params: {} }]), /audioFx\[0\]\.type/);
  assert.match(audioFx([{ type: 'eq', params: { bands: [{ type: 'peaking', freq: 1000, q: 1, gainDb: Infinity }] } }]), /audioFx\[0\]\.params\.bands\[0\]\.gainDb/);
  assert.match(audioFx([{ type: 'eq', params: { bands: [{ type: 'unknown', freq: 1000, q: 1, gainDb: 0 }] } }]), /audioFx\[0\]\.params\.bands\[0\]\.type/);
  assert.match(audioFx([{ type: 'eq', params: { bands: [{ type: 'peaking', q: 1, gainDb: 0 }] } }]), /audioFx\[0\]\.params\.bands\[0\]\.freq/);
  assert.match(audioFx([{ type: 'eq', params: { bands: [{ type: 'peaking', freq: null }] } }]), /audioFx\[0\]\.params\.bands\[0\]\.freq/);
  assert.match(audioFx([{ type: 'compressor', params: { ratio: '3:1' } }]), /audioFx\[0\]\.params\.ratio/);
  assert.match(audioFx([{ type: 'limiter', params: { ceilingDb: 0 }, enabled: false }]), /audioFx\[0\]/);
});

test('an old film without audioFx invents no processors and keeps its markup unchanged', () => {
  const text = page([['<audio id="a" src="a.wav" volume="0.5"></audio>']]);
  const { value, doc, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.equal(doc.tracks[0].clips[0].audioFx, undefined);
  assert.equal(filmHtml(value, text), text);
});

test('clipSpan integrates a piecewise-linear speed curve and sourceAt inverts the same mapping', () => {
  const clip = { src: 'a.mp4', time: [2, 6], speed: 9, speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 3 }] };
  const span = clipSpan(clip, 10);
  assert.equal(span.speed, 1);
  assert.deepEqual(span.speedCurve, clip.speedCurve);
  assert.ok(Math.abs(span.length - (Math.log(3) + 2 / 3)) < 1e-12);
  assert.equal(filmDoc.speedAt(span, 0), 1);
  assert.equal(filmDoc.speedAt(span, 1), 2);
  assert.equal(filmDoc.speedAt(span, 2), 3);
  assert.equal(filmDoc.speedAt(span, 4), 3, 'the last rate is held to the source end');
  assert.ok(Math.abs(sourceAt(span, Math.log(2), clip, 10) - 3) < 1e-12);
  assert.ok(Math.abs(filmDoc.filmAt(span, 3) - Math.log(2)) < 1e-12);
  assert.ok(Math.abs(filmDoc.filmAt(span, 3.5) - Math.log(2.5)) < 1e-12);
  assert.ok(Math.abs(filmDoc.filmAt(span, 4) - Math.log(3)) < 1e-12);
  assert.equal(filmDoc.filmAt(span, 2), 0);
  assert.ok(Math.abs(filmDoc.filmAt(span, 6) - span.length) < 1e-12);
  assert.equal(filmDoc.filmAt(span, 7), span.length);
  assert.ok(Math.abs(sourceAt(span, filmDoc.filmAt(span, 3.5), clip, 10) - 3.5) < 1e-12);
  assert.equal(sourceAt(span, 0, clip, 10), 2);
  assert.ok(Math.abs(sourceAt(span, span.length, clip, 10) - 6) < 1e-12);
  assert.equal(sourceAt(span, span.length + 10, clip, 10), 6);
  const playback = filmDoc.speedCurvePlayback(span);
  assert.equal(playback.length, 2);
  assert.ok(Math.abs(playback[0].length - Math.log(3)) < 1e-12);
  assert.ok(Math.abs(playback[1].at - Math.log(3)) < 1e-12);
  assert.equal(playback[1].from, 2);
  assert.equal(playback[1].to, 4);
  assert.equal(playback[1].speed, 3);
});

test('sourceAt advances through a decelerating curve segment and reaches its boundary exactly', () => {
  const clip = { src: 'a.mp4', time: [0, 2], speedCurve: [{ at: 0, speed: 3 }, { at: 1, speed: 1 }] };
  const span = clipSpan(clip, 2);
  const first = Math.log(3) / 2;
  assert.ok(Math.abs(sourceAt(span, 0.4, clip, 2) - 3 * (1 - Math.exp(-0.8)) / 2) < 1e-12);
  assert.ok(Math.abs(sourceAt(span, first, clip, 2) - 1) < 1e-12);
  assert.ok(Math.abs(sourceAt(span, first + 0.1, clip, 2) - 1.1) < 1e-12, 'the final rate holds after the last point');
});

test('a constant speed curve equals scalar speed and an accelerated curve sizes fades on the film', () => {
  const curve = [{ at: 0, speed: 2 }, { at: 3, speed: 2 }];
  const curved = clipSpan({ src: 'a.mp4', time: [0, 8], speedCurve: curve }, 8);
  assert.equal(curved.length, 4);
  assert.equal(sourceAt(curved, 1.5, { src: 'a.mp4' }, 8), 3);
  const fast = { src: 'a.mp4', time: [0, 4], speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 4 }] };
  const length = clipSpan(fast, 4).length;
  assert.match(problems(film({ ...fast, overrides: [{ fade: [length + 0.01, 0] }] })), /fade .* is longer than the clip/);
  assert.equal(problems(film({ ...fast, overrides: [{ fade: [length / 2, length / 2] }] })), '');
  assert.throws(() => clipSpan({ src: 'a.mp4', speedCurve: [{ at: 0, speed: 1 }, { at: 10, speed: 2 }] }, 8, 'curved'), /last point has to be before the clip's source end/);
});

/* ── the value ── */

test('a valid edit comes back with its fields in their written order', () => {
  const doc = parseFilm(film({ overrides: [{ text: 'Hi', at: '#t' }], at: 1, src: 'scenes/a.html', box: { r: 5, w: 480, y: 2, x: 1 } }));
  const clip = doc.tracks[0].clips[0];
  assert.deepEqual(Object.keys(clip), ['src', 'id', 'at', 'box', 'overrides']);
  assert.deepEqual(Object.keys(clip.box), ['x', 'y', 'w', 'r']);
  assert.deepEqual(Object.keys(clip.overrides[0]), ['at', 'text']);
  assert.equal(clip.id, 'a');
});

test('a page has no sound and no speed: its clip takes neither, a video or a sound clip does', () => {
  assert.match(problems(film({ src: 'scenes/a.html', volume: 0.5 })), /"scenes\/a.html": unrecognised field: volume/);
  assert.match(problems(film({ src: 'scenes/a.html', speed: 2 })), /unrecognised field: speed/);
  assert.equal(problems(film({ src: 'a.mp4', volume: 0.5 })), '');
  assert.equal(problems(film({ src: 'c.mp3', volume: 0.5, speed: 2 })), '');
  assert.match(problems(film({ src: 'c.mp3', class: 'x' })), /unrecognised field: class/, 'a sound has no look');
});

test('a clip starts at 0 or later on the film', () => {
  assert.match(problems(film({ src: 'a.mp4', at: -3 })), /at has to be seconds from the film's start/);
  assert.equal(problems(film({ src: 'a.mp4', at: 0 })), '');
});

test('ids: missing ones are named after their source, duplicates refused', () => {
  const value = { stage: { w: 1, h: 1 }, tracks: [{ clips: [{ src: 'assets/audio/vo/line.m4a' }, { src: 'assets/audio/vo/line.m4a' }] }] };
  assert.deepEqual(parseFilm(value).tracks[0].clips.map((c) => c.id), ['line', 'line-2']);
  assert.match(problems({ stage: { w: 1, h: 1 }, tracks: [{ clips: [{ id: 'x', src: 'a.mp4' }, { id: 'x', src: 'b.mp4' }] }] }), /both have the id "x"/);
});

test('the value has only stage and tracks', () => {
  assert.match(readFilm({ tracks: [], subtitles: { language: 'en' } }).problems[0], /is a stage, its tracks, the keyframes its clips move by and the project's\s+effect presets; there is nothing else: subtitles/);
  assert.throws(() => parseFilm({ stage: { w: 0, h: 1 }, tracks: [] }), /^Error: film\.html wants a picture size of positive whole numbers: <meta name="viewport"/);
  assert.deepEqual(parseFilm({ tracks: [] }).stage, { w: 1920, h: 1080 });
});

test('a place (its box) is checked', () => {
  assert.match(problems(film({ src: 'a.mp4', box: { w: 100 } })), /its place needs left and top/);
  assert.match(problems(film({ src: 'a.mp4', box: { x: 0, y: 0, w: 0 } })), /width has to be px above 0/);
  assert.match(problems(film({ src: 'c.mp3', box: { x: 0, y: 0 } })), /unrecognised field: box/);
  assert.equal(problems(film({ src: 'a.mp4', box: { x: -20, y: 30.5, h: 200, r: -15 } })), '');
});

test('clipSpan: trims, speed, stills and pages', () => {
  assert.deepEqual(clipSpan({ src: 'a.mp4', time: [2, 8], speed: 2 }, 10), { from: 2, to: 8, speed: 2, length: 3 });
  assert.deepEqual(clipSpan({ src: 'a.mp4' }, 10), { from: 0, to: 10, speed: 1, length: 10 });
  assert.deepEqual(clipSpan({ src: 'a.png', time: [1, 5] }, undefined), { from: 1, to: 5, speed: 1, length: 4 });
  assert.throws(() => clipSpan({ src: 'a.png', time: [4] }, undefined, 'w'), /a still has no length of its own/);
  assert.throws(() => clipSpan({ src: 'a.mp4', time: [2, 12] }, 10, 'w'), /#t=2,12 ends past the file's length of 10 s/);
  /* a trim to the end, written to the millisecond (65 frames at 30 fps): the file's end, not past it */
  assert.deepEqual(clipSpan({ src: 'a.mp4', time: [0, 2.167] }, 65 / 30), { from: 0, to: 2.167, speed: 1, length: 2.167 });
  assert.equal(clipSpan({ src: 'a.mp4', time: [2.167, 2.167] }, 65 / 30).length, 0);
  assert.throws(() => clipSpan({ src: 'a.mp4', time: [0, 2.168] }, 65 / 30, 'w'), /#t=0,2.168 ends past the file's length/);
  /* a length the timeline reads as 8.063 (whole milliseconds, rounded down), its end written 8.064: 0.8 ms past, the file's end */
  assert.equal(clipSpan({ src: 'a.mp4', time: [0, 8.064] }, 8.0632).to, 8.064);
  assert.equal(clipSpan({ src: 'a.mp4', time: [0, 8.064] }, 8.063991).to, 8.064);
  /* a page without a duration has no end: its #t= is its length, and without one it is said */
  assert.deepEqual(clipSpan({ src: 'p.html', time: [1, 5] }, undefined), { from: 1, to: 5, speed: 1, length: 4 });
  assert.throws(() => clipSpan({ src: 'p.html', time: [1] }, undefined, 'clip "p" (p.html)'), /clip "p" \(p\.html\): this page has no duration, so it has no end of its own/);
  assert.deepEqual(clipSpan({ src: 'p.html' }, 6), { from: 0, to: 6, speed: 1, length: 6 });
  /* a page may run past its end (it holds its last frame), and ignores speed */
  assert.deepEqual(clipSpan({ src: 'p.html', time: [0, 9], speed: 2 }, 6), { from: 0, to: 9, speed: 1, length: 9 });
  assert.equal(sourceAt({ from: 0, to: 9, speed: 1, length: 9 }, 8, { src: 'p.html' }, 6), 6 - 1e-3);
  assert.equal(sourceAt({ from: 2, to: 8, speed: 2, length: 3 }, 1.5, { src: 'a.mp4' }), 5);
  assert.deepEqual(['s/a.html', 'a.mp4', 'b.png', 'c.mp3', 'x.txt'].map(clipKind), ['page', 'video', 'still', 'sound', null]);
});

test('pictureRect: a video or still is its box; a page is fitted whole inside its box, centered', () => {
  const stage = { w: 1920, h: 1080 };
  const portrait = { w: 1080, h: 1920 };
  /* no box: a video or still is the stage (its CSS fits the picture in it); a page is its own size, the stage's when
     it says none */
  assert.deepEqual(pictureRect('video', portrait, stage), { x: 0, y: 0, w: 1920, h: 1080, r: 0 });
  assert.deepEqual(pictureRect('page', { w: 480, h: 320 }, stage), { x: 720, y: 380, w: 480, h: 320, r: 0 });
  assert.deepEqual(pictureRect('page', null, stage), { x: 0, y: 0, w: 1920, h: 1080, r: 0 });
  /* x and y only: its own size there */
  assert.deepEqual(pictureRect('page', { w: 480, h: 320 }, stage, { x: 200, y: 300 }), { x: 200, y: 300, w: 480, h: 320, r: 0 });
  assert.deepEqual(pictureRect('video', portrait, stage, { x: 10, y: 20 }), { x: 10, y: 20, w: 1080, h: 1920, r: 0 });
  /* one of w and h: the other follows the picture's proportions */
  assert.deepEqual(pictureRect('page', { w: 480, h: 320 }, stage, { x: 200, y: 300, w: 960 }), { x: 200, y: 300, w: 960, h: 640, r: 0 });
  assert.deepEqual(pictureRect('video', portrait, stage, { x: 0, y: 0, h: 960 }), { x: 0, y: 0, w: 540, h: 960, r: 0 });
  /* a box of another shape: a video is that box; a page is fitted whole inside it */
  assert.deepEqual(pictureRect('video', portrait, stage, { x: 100, y: 100, w: 1000, h: 960 }), { x: 100, y: 100, w: 1000, h: 960, r: 0 });
  assert.deepEqual(pictureRect('page', { w: 480, h: 320 }, stage, { x: 0, y: 0, w: 480, h: 480 }), { x: 0, y: 80, w: 480, h: 320, r: 0 });
  assert.deepEqual(pictureRect('still', { w: 100, h: 100 }, stage, { x: 10, y: 10, w: 200, h: 100, r: 30 }), { x: 10, y: 10, w: 200, h: 100, r: 30 });
});

/* ── fades: the clip's own entry in overrides ── */

test('fades: any clip takes them, as the overrides entry without at, read to the millisecond and written back alike', () => {
  const text = page([[
    `<video id="v" src="a.mp4#t=0,4" overrides='[{"fade":[0.5,0.25]}]'></video>`,
    `<audio id="s" src="b.mp3#t=1,3" overrides='[{"fade":[0.12345,0]}]'></audio>`,
    `<img id="i" src="c.png#t=0,2" overrides='[{"fade":[0,1]}]'>`,
    `<iframe id="p" src="t.html#t=0,3" overrides='[{"at":"#t","text":"Hi"},{"fade":[0.3,0.3]}]'></iframe>`,
  ]]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  const [v, s, i, p] = doc.tracks[0].clips;
  assert.deepEqual(v.overrides, [{ fade: [0.5, 0.25] }]);
  assert.deepEqual(s.overrides, [{ fade: [0.123, 0] }]);
  assert.deepEqual(clipFade(i), [0, 1]);
  assert.deepEqual(clipFade(p), [0.3, 0.3]);
  assert.equal(clipFade({ src: 'a.mp4' }), null);
  assert.deepEqual(clipFade({ overrides: [{ fade: [0, 0] }] }), [0, 0], 'an explicit zero fade marks an authored hard overlap');
  /* unchanged, the same text; changed, minimal JSON */
  assert.equal(filmHtml(value, text), text);
  value.tracks[0].clips[0].overrides = [{ fade: [1, 0] }];
  assert.ok(filmHtml(value, text).includes(`<video id="v" src="a.mp4#t=0,4" overrides='[{"fade":[1,0]}]'></video>`));
});

test('fades are checked: seconds 0 or more, one entry of the clip\'s own, in + out within its length; element entries stay a page\'s', () => {
  const v = (overrides, more = {}) => problems(film({ src: 'a.mp4', time: [0, 2], overrides, ...more }));
  assert.equal(v([{ fade: [1, 1] }]), '');
  assert.equal(v([{ fade: [0, 0] }]), '');
  assert.match(v([{ fade: [-1, 0] }]), /fade has to be \[in, out\]: seconds, 0 or more/);
  assert.match(v([{ fade: [1] }]), /fade has to be \[in, out\]/);
  /* a key this version does not know is kept and written back, not refused: a film a later Studio wrote still opens */
  assert.equal(v([{ fade: [1, 0], laterShape: { opacity: 0.5 } }]), '');
  assert.equal(v([{ fade: [1, 0], curve: [1, 0] }]), '');
  assert.match(v([{ fade: [1, 0], style: { opacity: 0.5 } }]), /holds fade, curve and manual, not: style/);
  assert.match(v([{ fade: [1, 0], 'no such field': 1 }]), /unrecognised field: no such field/);
  assert.match(v([{ fade: [1, 0], curve: [0, 2] }]), /curve has to be \[in, out\] tensions from -1 to 1/);
  assert.match(v([{ fade: [1, 0], curve: [0, 'x'] }]), /curve has to be \[in, out\] tensions/);
  assert.match(v([{ fade: [1.5, 1] }]), /fade \[1\.5, 1\] is longer than the clip \(2 s\)/);
  /* the length is on the film: at speed 2 a clip of 2 source seconds lasts 1 */
  assert.match(v([{ fade: [0.6, 0.6] }], { speed: 2 }), /longer than the clip \(1 s\)/);
  assert.match(v([{ fade: [0.1, 0] }, { fade: [0, 0.1] }]), /one entry of the clip's own/);
  assert.match(v([{ at: '#t', text: 'x' }]), /at names an element inside a web page; this clip is not one/);
  assert.match(problems(film({ src: 'p.html', time: [0, 3], overrides: [{ at: '#t', fade: [1, 0] }] })), /fade belongs in the clip's own entry/);
  assert.match(problems(film({ src: 'p.html', time: [0, 3], overrides: [{ at: '#t', curve: [1, 0] }] })), /curve belongs in the clip's own entry/);
  /* a length the file does not say (a video to its end) is not checked here: the host fits the fades in */
  assert.equal(problems(film({ src: 'a.mp4', overrides: [{ fade: [30, 30] }] })), '');
  assert.match(said(page([[`<video src="a.mp4#t=0,1" overrides='[{"fade":[1,1]}]'></video>`]])), /^film\.html:8: fade \[1, 1\] is longer than the clip/);
});

test('fadeGain: a straight ramp in and out, fitted to the clip when longer than it', () => {
  assert.equal(fadeGain(0, 4, [1, 2]), 0);
  assert.equal(fadeGain(0.5, 4, [1, 2]), 0.5);
  assert.equal(fadeGain(1.5, 4, [1, 2]), 1);
  assert.equal(fadeGain(3, 4, [1, 2]), 0.5);
  assert.equal(fadeGain(4, 4, [1, 2]), 0);
  assert.equal(fadeGain(2, 4, null), 1);
  /* 3 + 3 in 2 s: each shortened to 1 s */
  assert.equal(fadeGain(0.5, 2, [3, 3]), 0.5);
  assert.equal(fadeGain(1, 2, [3, 3]), 1);
});

test('fadeRamp: 0 is the identity, the ends are pinned, and a tension bends the ramp without breaking its rise', () => {
  for (const u of [0, 0.1, 0.5, 0.9, 1]) assert.equal(fadeRamp(u, 0), u);
  for (const ti of [-1, -0.5, -0.25, 0.25, 0.5, 1]) {
    assert.equal(fadeRamp(0, ti), 0);
    assert.equal(fadeRamp(1, ti), 1);
    let last = -1;
    for (let i = 0; i <= 20; i++) {
      const g = fadeRamp(i / 20, ti);
      assert.ok(g >= last - 1e-12, `ti ${ti} at ${i / 20}`);
      last = g;
    }
  }
  /* the power family u ** (2 ** (2 ti)): ½ at ½, ¼ power at 1, 4th power at −1 */
  assert.equal(fadeRamp(0.5, 1), 0.5 ** 4);
  assert.equal(fadeRamp(0.5, -1), 0.5 ** 0.25);
  /* outside its own 0…1 the ramp is held */
  assert.equal(fadeRamp(-5, 1), 0);
  assert.equal(fadeRamp(5, 1), 1);
});

test('fadeGain: a crossfade\'s two ramps are complements in amplitude, not in power, with one tension mirrored on both sides', () => {
  /* the incoming clip fading in over 2 s, the outgoing one fading out over 2 s: the same u through the overlap */
  const pair = (u, ti) => [
    fadeGain(u * 2, 10, [2, 0], [ti, 0]),
    fadeGain(8 + u * 2, 10, [0, 2], [0, ti]),
  ];
  for (const ti of [0, 0.5, 1, -0.5]) {
    for (let i = 0; i <= 10; i++) {
      const [up, down] = pair(i / 10, ti);
      assert.ok(Math.abs(up + down - 1) < 1e-12, `ti ${ti}, u ${i / 10}: ${up} + ${down}`);
    }
  }
  /* ti = 1 is a fourth-power ramp one way and its complement the other — not the same power applied to both sides */
  const [up, down] = pair(0.5, 1);
  assert.equal(up, 0.5 ** 4);
  assert.equal(down, 1 - 0.5 ** 4);
  assert.ok(Math.abs(fadeRamp(0.5, 1) + fadeRamp(0.5, 1) - 1) > 0.5, 'the two ramps are not the same power sample');
});

test('fadeKnots: straight fades keep their corners, a shaped one is sampled between them on its own side', () => {
  assert.deepEqual(fadeKnots(0, 4, [1, 0.5]), [[0, 0], [1, 1], [3.5, 1], [4, 0]]);
  assert.deepEqual(fadeKnots(0, 4, [0, 0]), [[0, 1], [4, 1]]);
  const shaped = fadeKnots(0, 4, [1, 0.5], [1, 0]);
  assert.ok(shaped.length > 4, 'a shaped ramp is sampled');
  assert.deepEqual(shaped[0], [0, 0]);
  assert.deepEqual(shaped.at(-1), [4, 0]);
  for (let i = 1; i < shaped.length; i++) assert.ok(shaped[i][0] > shaped[i - 1][0], 'knots only move forward');
  const mid = shaped.find(([t]) => Math.abs(t - 0.5) < 1e-9);
  assert.ok(mid && Math.abs(mid[1] - 0.5 ** 4) < 1e-12, 'the sample is the shaped ramp');
  /* only the out side shaped: its own half is sampled, the in side keeps its two corners */
  const out = fadeKnots(0, 4, [1, 0.5], [0, 1]);
  for (const u of out.map(([t]) => t)) assert.ok(u === 0 || u === 1 || u >= 3.5, 'nothing is sampled inside the straight in ramp');
  const q = out.find(([t]) => Math.abs(t - 3.75) < 1e-9);
  assert.ok(q && Math.abs(q[1] - (1 - 0.5 ** 4)) < 1e-12);
});

test('effectiveFades: each entry carries the curve that shapes it; an automatic overlap is always straight', () => {
  const items = [
    { at: 0, end: 4, fade: [0.5, 0.5], curve: [0.5, -0.5] },
    { at: 3, end: 7, fade: [0.5, 0], curve: [0.25, 0] },
  ];
  assert.deepEqual(effectiveFades(items), [
    { in: 0.5, out: 0.5, curve: [0.5, -0.5] },
    { in: 0.5, out: 0, curve: [0.25, 0] },
  ]);
  /* no authored fade: the overlap is the runtime's, and its curve is straight */
  assert.deepEqual(effectiveFades([{ at: 0, end: 4 }, { at: 3, end: 7 }]), [
    { in: 0, out: 1, curve: [0, 0] },
    { in: 1, out: 0, curve: [0, 0] },
  ]);
  assert.deepEqual(fittedFade([3, 3], 2), [1, 1]);
});

test('a fade curve rides in the clip\'s own entry, read beside its fade, checked −1…1, written back alike; an old film reads straight and is not written', () => {
  const text = page([[
    `<iframe id="v" src="a.html#t=0,4" overrides='[{"fade":[1,1]},{"at":"#a","text":"x"}]'></iframe>`,
  ]]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.equal(clipFadeCurve(doc.tracks[0].clips[0]), null, 'no curve in the file: straight');
  assert.equal(filmHtml(value, text), text, 'reading a film without a curve writes nothing back');

  value.tracks[0].clips[0].overrides = [{ fade: [1, 1], curve: [0.5, -0.25] }, { at: '#a', text: 'x' }];
  const written = filmHtml(value, text);
  assert.ok(written.includes(`overrides='[{"fade":[1,1],"curve":[0.5,-0.25]},{"at":"#a","text":"x"}]'`), written);
  const back = readFilmFile(written);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(clipFadeCurve(back.doc.tracks[0].clips[0]), [0.5, -0.25]);
  assert.deepEqual(clipFade(back.doc.tracks[0].clips[0]), [1, 1], 'the fade stays the required field');
});

test('an override field this version does not know is kept as read, and written back where it was', () => {
  const text = page([[
    `<iframe id="v" src="a.html#t=0,4" overrides='[{"fade":[1,1],"futureShape":{"a":1},"tag":"x"},{"at":"#t","text":"Hi","later":2}]'></iframe>`,
  ]]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.deepEqual(doc.tracks[0].clips[0].overrides, [
    { fade: [1, 1], futureShape: { a: 1 }, tag: 'x' },
    { at: '#t', text: 'Hi', later: 2 },
  ]);
  assert.equal(filmHtml(value, text), text);
});

test('autoCrossfadeFades: overlapping clips on one track fade through each other, as long as the overlap', () => {
  /* 后一段压住前一段的尾巴：A 0–4, B 3–7 */
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 4 }, { at: 3, end: 7 }]), [[0, 1], [1, 0]]);
  /* a touch of 0.1 s is not a transition */
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 4 }, { at: 3.9, end: 8 }]), [null, null]);
  /* one that wrote its own fade, or moves, is left as authored */
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 4 }, { at: 3, end: 7, fade: [1, 0] }]), [null, null]);
  /* a hard overlap (⇧ in Studio) writes fade [0,0]: it is authored, so it is not faded through */
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 4 }, { at: 3, end: 7, fade: [0, 0] }]), [null, null]);
  /* an explicit per-side `manual` opts into the new rule: B owns only its fade-in, so A's fade-out is still filled
     over the whole overlap while B's fade-in is left as authored */
  assert.deepEqual(
    autoCrossfadeFades([{ at: 0, end: 4 }, { at: 3, end: 7, fade: [0.5, 0], manual: [true, false] }]),
    [[0, 1], null],
  );
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 4, motion: true }, { at: 3, end: 7 }]), [null, null]);
  /* a clip wholly inside another is a layer over it, not a transition: fading out at the end would be in the wrong place */
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 10 }, { at: 2, end: 5 }]), [null, null]);
  /* a chain, tail to head: each takes the nearest one before it that reaches into it */
  assert.deepEqual(
    autoCrossfadeFades([{ at: 0, end: 4 }, { at: 3, end: 7 }, { at: 6, end: 10 }]),
    [[0, 1], [1, 1], [1, 0]],
  );
  /* a clip alone, or two that only meet end to end, crossfade with nothing */
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 4 }]), [null]);
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 4 }, { at: 4, end: 8 }]), [null, null]);
});

test('CROSSFADE_MAX_MS is one cap for both an overlap and the fade it makes: ten seconds, exported', () => {
  assert.equal(CROSSFADE_MAX_MS, 10_000);
  assert.equal(filmDoc.CROSSFADE_MAX_MS, 10_000, 'the cap is exported, not a literal each caller writes');
  /* the same measure twice over: an automatic crossfade lasts the overlap it comes from */
  assert.deepEqual(autoCrossfadeFades([{ at: 0, end: 12 }, { at: 2, end: 20 }], 0.2), [[0, 10], [10, 0]]);
});

test('clampCrossfadeMs holds an overlap (and its fade) to 0…10 s, both ends included', () => {
  assert.equal(clampCrossfadeMs(0), 0);
  assert.equal(clampCrossfadeMs(1), 1);
  assert.equal(clampCrossfadeMs(9_999), 9_999);
  assert.equal(clampCrossfadeMs(10_000), 10_000, 'the cap includes itself');
  assert.equal(clampCrossfadeMs(10_001), 10_000);
  assert.equal(clampCrossfadeMs(30_000), 10_000);
  assert.equal(clampCrossfadeMs(-1), 0);
  assert.equal(clampCrossfadeMs(-10_000), 0);
  assert.equal(clampCrossfadeMs(0.5), 0.5, 'a length under the cap is left as asked, not rounded');
  /* an endless ask is the cap; what is not a number asks for nothing */
  assert.equal(clampCrossfadeMs(Infinity), 10_000);
  assert.equal(clampCrossfadeMs(-Infinity), 0);
  assert.equal(clampCrossfadeMs(Number.NaN), 0);
  assert.equal(clampCrossfadeMs('500'), 0);
  assert.equal(clampCrossfadeMs(null), 0);
  assert.equal(clampCrossfadeMs(undefined), 0);
  assert.equal(clampCrossfadeMs({}), 0);
});

test('a page\'s size is the px it is laid out at: read from size="WxH", written back as it was, a page\'s alone', () => {
  const text = page([['<iframe id="title" src="title.html#t=0,3" size="1920x1080" style="left: 0px; top: 416px; width: 1080px; height: 608px"></iframe>']]);
  const { doc, value, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.deepEqual(doc.tracks[0].clips[0].size, { w: 1920, h: 1080 });
  assert.equal(filmHtml(value, text), text);
  value.tracks[0].clips[0].size = { w: 1280, h: 720 };
  assert.match(filmHtml(value, text), /<iframe id="title" src="title.html#t=0,3" size="1280x720" style=/);
  assert.match(said(page([['<iframe src="t.html#t=0,3" size="wide"></iframe>']])), /size="1920x1080"/);
  assert.match(said(page([['<video src="a.mp4" size="1920x1080"></video>']])), /a file has its own size/);
  assert.match(problems(film({ src: 't.html', id: 't', time: [0, 3], size: { w: 0, h: 1080 } })), /size is the px/);
  assert.match(problems(film({ src: 't.html', id: 't', time: [0, 3], size: { w: 9000, h: 1080 } })), /up to 8192/);
});

test('soundRole: the nearest folder named for a role decides, then the name, else a voice', () => {
  assert.equal(soundRole('assets/audio/sfx/pop.wav'), 'sfx');
  assert.equal(soundRole('assets/sfx/pop.wav'), 'sfx');
  assert.equal(soundRole('assets/music/bed.mp3'), 'music');
  assert.equal(soundRole('assets/vo/vo1.wav'), 'voice');
  assert.equal(soundRole('assets/sfx/vo/line.wav'), 'voice');
  assert.equal(soundRole('assets/audio/whoosh.wav'), 'sfx');
  assert.equal(soundRole('assets/audio/bed.mp3'), 'music');
  assert.equal(soundRole('assets/audio/pop.wav'), 'voice');
  assert.equal(soundRole('assets/effective/line.wav'), 'voice');
});

test('a clip named after its file has no dashes at its ends, however many there are', () => {
  assert.equal(clipIdFor('assets/--intro--.mp4', []), 'intro');
  assert.equal(clipIdFor('assets/片头.mp4', ['片头']), '片头-2');
  assert.equal(clipIdFor(`a${'-'.repeat(200_000)}b`, []), `a${'-'.repeat(200_000)}b`);
  assert.equal(clipIdFor('----.mp4', []), 'clip');
});

test('an override\'s style takes CSS properties in camelCase and custom properties as CSS names them', () => {
  const page = (style) => film({ src: 't.html', overrides: [{ at: ':root', style }] });
  assert.equal(problems(page({ color: '#fff', '--accent': '#ff5746', '--bar_width2': '640px', '--n': 3 })), '');
  for (const bad of [{ 'font-size': '12px' }, { '-x': '1' }, { '--': '1' }, { '--a b': '1' }, { [`--${'x'.repeat(61)}`]: '1' }]) {
    assert.match(problems(page(bad)), /style has to be at most 24 properties, camelCase or custom/, JSON.stringify(bad));
  }
});

test('an attribute holding JSON (Studio\'s data-props) is written in single quotes, as overrides are, and read back as it was', () => {
  const list = JSON.stringify([{ name: 'It\'s "new" & <bold>', type: 'text', at: 'h1' }]);
  const html = filmHtml(film({ src: 'a.html', id: 'a', attrs: { 'data-props': list, 'data-link': 'a' } }));
  assert.match(html, /data-props='\[\{"name":"It&#39;s \\"new\\" &amp; <bold>","type":"text","at":"h1"\}\]' data-link="a"/);
  const back = readFilmFile(html);
  assert.deepEqual(back.problems, []);
  assert.equal(back.value.tracks[0].clips[0].attrs['data-props'], list);
});

/* FX fields: core only checks the JSON shape and keeps the white-listed fields. Migration, defaults and unknown
   effect ids belong to the UI's serialize.ts (see lib/effects/serialize.test.ts). */
const fxChain = (effectId = 'adjust.brightness') => ({
  effects: [{ id: 'e1', effectId, enabled: true, params: { amount: 20 } }],
});

test('fx, channelVolume and panner round-trip on all four kinds of clip without a second write', () => {
  const clips = [
    { src: 'page.html', id: 'p', fx: fxChain() },
    { src: 'movie.mp4', id: 'v', fx: fxChain('blur.gaussian'), channelVolume: { left: 1, right: 0.5 }, panner: { balance: 0.2, mode: 'pan' } },
    { src: 'still.png', id: 's', fx: fxChain('perspective.stroke') },
    { src: 'bed.mp3', id: 'a', fx: fxChain('adjust.contrast'), channelVolume: { left: 0, right: 0 }, panner: { balance: -0.3, mode: 'balance' } },
  ];
  const text = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips }] });
  assert.match(text, /fx='\{"effects":\[\{"id":"e1"/);
  assert.match(text, /channelvolume='\{"left":1,"right":0\.5\}'/);
  assert.match(text, /panner='\{"balance":0\.2,"mode":"pan"\}'/);
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips, clips);
  assert.equal(filmHtml(back.value, text), text, 'a second write sees no difference');
});

test('an old film without fx reads cleanly, writes byte-for-byte the same, and invents no field', () => {
  const text = page([['<video id="v" src="a.mp4" style="opacity: 0.5"></video>']]);
  const { value, doc, problems: found } = readFilmFile(text);
  assert.deepEqual(found, []);
  assert.equal(doc.tracks[0].clips[0].fx, undefined);
  assert.equal(value.tracks[0].clips[0].channelVolume, undefined);
  assert.equal(filmHtml(value, text), text);
});

test('an unknown effect id is kept as written, with its params and enabled flag', () => {
  const fx = { effects: [{ id: 'u1', effectId: 'vendor.plugin.newEffect', enabled: false, params: { mix: 0.4, mode: 'x' } }] };
  const value = film({ src: 'v.mp4', id: 'v', fx });
  const back = readFilmFile(filmHtml(value));
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.tracks[0].clips[0].fx, fx);
});

test('a malformed fx attribute is reported without stopping the other attributes from being read', () => {
  const text = page([['<video id="v" src="a.mp4" fx="{bad" channelvolume="{bad" class="still-read"></video>']]);
  const found = said(text);
  assert.match(found, /fx is Studio's effect chain, as JSON/);
  assert.match(found, /channelvolume is Studio's channel levels, as JSON/);
  assert.match(problems(film({ src: 'v.mp4', id: 'v', fx: { effects: 'not a list' } })), /fx has to be an object with an effects list/);
});

test('effect presets: a project root field in the head, read back and written only where it changed', () => {
  const presets = {
    version: 1,
    items: [{ id: 'p1', name: 'Look, soft', effects: [{ effectId: 'adjust.contrast', enabled: true, params: { amount: 20 } }] }],
  };
  const value = { stage: { w: 1920, h: 1080 }, tracks: [], fxPresets: presets };
  const text = filmHtml(value);
  assert.match(text, /<meta name="openfilm:fx-presets" content='\{"version":1/);

  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.deepEqual(back.doc.fxPresets, presets);
  /* unchanged, the head is the same text: presets do not churn a save */
  assert.equal(filmHtml(back.value, text), text);
  assert.deepEqual(readFilm(value).doc.fxPresets, presets);
});

test('effect presets: an empty list is absence and takes the head tag away; a malformed one is said', () => {
  const text = page([[]], `<meta name="viewport" content="width=1080, height=1920">\n<meta name="openfilm:fx-presets" content='{"version":1,"items":[{"id":"p1","name":"A","effects":[]}]}'>`);
  const back = readFilmFile(text);
  assert.deepEqual(back.problems, []);
  assert.equal(back.doc.fxPresets.items.length, 1);

  const removed = filmHtml({ ...back.value, fxPresets: { version: 1, items: [] } }, text);
  assert.equal(/openfilm:fx-presets/.test(removed), false);
  /* a value that says nothing about presets leaves the head's alone (an agent rewrite keeps them) */
  assert.match(filmHtml({ ...back.value, fxPresets: undefined }, text), /openfilm:fx-presets/);
  assert.equal(readFilm({ stage: { w: 1, h: 1 }, tracks: [], fxPresets: { version: 1, items: [] } }).doc.fxPresets, undefined);

  const bad = page([[]], `<meta name="viewport" content="width=1080, height=1920">\n<meta name="openfilm:fx-presets" content='{bad'>`);
  assert.match(said(bad), /effect presets are Studio's, as JSON/);
  assert.match(problems({ stage: { w: 1, h: 1 }, tracks: [], fxPresets: { version: 1, items: [{ name: 'no id' }] } }), /effect presets are \{ "version": 1/);
});



test("clipSpanLoose: a trim past its file plays what the file has, and says it clamped", () => {
  /* 叠放后写成 9.697 的片段，文件只有 9.5147:按文件末尾收口,片段留在原位 */
  const dirty = { src: 'screen.mp4', id: 'screen', time: [0, 9.697] };
  assert.throws(() => clipSpan(dirty, 9.5147, 'screen'), /ends past the file's length/);
  const loose = clipSpanLoose(dirty, 9.5147, 'screen');
  assert.equal(loose.clamped, true);
  assert.deepEqual(loose.span, { from: 0, to: 9.5147, speed: 1, length: 9.5147 });
  /* 正常片段原样通过,不被改写 */
  const clean = clipSpanLoose({ src: 'a.mp4', time: [1, 4], speed: 2 }, 10);
  assert.equal(clean.clamped, false);
  assert.deepEqual(clean.span, { from: 1, to: 4, speed: 2, length: 1.5 });
  /* 起点已越过文件末尾:没有可播的部分,仍按错误报出,不当成 0 长片段 */
  assert.throws(() => clipSpanLoose({ src: 'a.mp4', time: [12, 14] }, 10, 'x'), /past the file's length/);
  assert.throws(() => clipSpanLoose({ src: 'a.png', time: [4] }, undefined, 'y'), /a still has no length of its own/);
});

