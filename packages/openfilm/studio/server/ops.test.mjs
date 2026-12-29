import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditError, applyOps } from './ops.mjs';

const film = () => ({
  stage: { w: 1920, h: 1080 },
  tracks: [
    { clips: [{ src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 5, box: { x: 1, y: 2 } }] },
    { clips: [{ src: 'v.mp4', id: 'v', time: [2, 8] }] },
    { clips: [{ src: 's.wav', id: 's', volume: 0.5 }] },
  ],
});
const ids = (f) => f.tracks.map((t) => t.clips.map((c) => c.id));

test('props: fields as film.html writes them (defaults not written, times to the millisecond)', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [
    { clip: 'b', prop: 'at', value: 6.00000001 },
    { clip: 'v', prop: 'start', value: 0 },
    { clip: 'v', prop: 'end', value: null },
    { clip: 's', prop: 'volume', value: 1 },
    { clip: 'a', prop: 'speed', value: 1 },
    { clip: 'a', prop: 'box', value: { x: 10, y: 0 } },
  ] }]);
  assert.equal(f.tracks[0].clips[1].at, 6);
  assert.equal(f.tracks[1].clips[0].time, undefined, 'start 0 and no end: no time');
  assert.equal(f.tracks[2].clips[0].volume, undefined);
  assert.deepEqual(f.tracks[0].clips[0].box, { x: 10, y: 0 });
});

test('props: track flags, moves planned against the clips (a batch of moves lands where each was sent), track order', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [
    { clip: 'a', prop: 'locked', value: true },
    { clip: 'b', prop: 'track', value: 1 },
    { clip: 'a', prop: 'track', value: { insert: 0 } },
  ] }]);
  assert.deepEqual(ids(f), [['a'], ['v', 'b'], ['s']], 'track 0 emptied and went; a on a new track at the top');
  const o = applyOps(film(), [{ op: 'props', edits: [{ clip: 'a', prop: 'trackOrder', value: { from: 0, to: 2 } }] }]);
  /* a page asked under the sound track stays above it: Studio keeps pictures above sounds (settleTracks) */
  assert.deepEqual(ids(o), [['v'], ['a', 'b'], ['s']]);
  const l = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'hidden', value: true }] }]);
  assert.equal(l.tracks[1].hidden, true);
  assert.throws(() => applyOps(film(), [{ op: 'props', edits: [{ clip: 'gone', prop: 'at', value: 1 }] }]), EditError);
});

test('split into halves the timeline worked out: deep copies, the right one named <id>-b', () => {
  const f = applyOps(film(), [{ op: 'split', clip: 'b', left: { end: 2 }, right: { at: 7, start: 2 } }]);
  const [, l, r] = f.tracks[0].clips;
  assert.deepEqual([l.id, l.time, r.id, r.at, r.time], ['b', [0, 2], 'b-b', 7, [2]]);
  l.box.x = 9;
  assert.deepEqual(r.box, { x: 1, y: 2 }, 'the halves share nothing');
  /* the right half takes the id asked for when it is free and well formed */
  const named = applyOps(film(), [{ op: 'split', clip: 'b', left: { end: 2 }, right: { at: 7, start: 2 }, rightId: 'b-right' }]);
  assert.equal(named.tracks[0].clips[2].id, 'b-right');
  const taken = applyOps(film(), [{ op: 'split', clip: 'b', left: { end: 2 }, right: { at: 7, start: 2 }, rightId: 'b' }]);
  assert.equal(taken.tracks[0].clips[2].id, 'b-b');
});

test('a split carries a switched-off animation to both halves, its frames under each half’s own name', () => {
  const switched = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ src: 'v.html', id: 'v', time: [0, 4], style: 'animation: v--translate 4s linear both; --kf-off-scale: v--scale 4s linear both' }] }],
    keyframes: {
      'v--translate': '0% { translate: 0px 0px } 100% { translate: 100px 0px }',
      'v--scale': '0% { scale: 1 } 100% { scale: 2 }',
    },
  };
  const f = applyOps(switched, [{ op: 'split', clip: 'v', left: { end: 2 }, right: { at: 2, start: 2 } }]);
  const [left, right] = f.tracks[0].clips;
  assert.match(left.style, /--kf-off-scale: v--scale 4s linear both/, 'the left half keeps the switch and the timing');
  assert.match(right.style, /--kf-off-scale: v-b--scale 2s linear both/, 'the right half names its own keyframes');
  assert.doesNotMatch(right.style, /animation: [^;]*v-b--scale/, 'still switched off: no animation entry');
  assert.ok(f.keyframes['v-b--scale'] && f.keyframes['v-b--translate'], 'both bodies exist under the right half’s name');
  assert.equal(f.keyframes['v--scale'], '0% { scale: 1 } 100% { scale: 2 }', 'the left half’s frames are untouched');
});

test('volumeCurve: a split rebases both halves to their source trims', () => {
  const curve = [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 2, gainDb: -6, interp: 'easeOut' }, { at: 4, gainDb: 3 }];
  const f = applyOps({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ src: 'a.wav', id: 'a', time: [0, 4], volumeCurve: curve }] }] },
    [{ op: 'split', clip: 'a', at: 2, time: [0, 2], restTime: [2, 4] }]);
  const [left, right] = f.tracks[0].clips;
  assert.equal(left.volumeCurve[0].at, 0);
  assert.ok(left.volumeCurve.at(-1).at < 2);
  assert.equal(right.volumeCurve[0].at, 0);
  assert.equal(right.volumeCurve[0].gainDb, -6);
  assert.equal(right.volumeCurve[0].interp, 'easeOut');
  assert.ok(right.volumeCurve.at(-1).at < 2);
});

test('volumeCurve: a trim rebases the existing curve and rejects a curve past the new end', () => {
  const curve = [{ at: 0, gainDb: 0, interp: 'hold' }, { at: 2, gainDb: -6 }, { at: 4, gainDb: 3 }];
  const base = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ src: 'a.wav', id: 'a', time: [0, 4], volumeCurve: curve }] }] };
  const head = applyOps(structuredClone(base), [{ op: 'props', edits: [{ clip: 'a', prop: 'start', value: 1 }] }]);
  assert.equal(head.tracks[0].clips[0].volumeCurve[0].at, 0);
  assert.equal(head.tracks[0].clips[0].volumeCurve[0].gainDb, 0);
  assert.equal(head.tracks[0].clips[0].volumeCurve[0].interp, 'hold');
  const tail = applyOps(structuredClone(base), [{ op: 'props', edits: [{ clip: 'a', prop: 'end', value: 3 }] }]);
  assert.ok(tail.tracks[0].clips[0].volumeCurve.at(-1).at < 3);
  assert.throws(() => applyOps(structuredClone(base), [{ op: 'props', edits: [{ clip: 'a', prop: 'end', value: 3 }, { clip: 'a', prop: 'volumeCurve', value: curve }] }]), EditError);
});

test('insert: a copy of a clip, after a clip, on a new track, or on the last track of its kind', () => {
  const pasted = applyOps(film(), [{ op: 'insert', from: 'v', at: 12, track: 1 }]);
  assert.deepEqual(pasted.tracks[1].clips.map((c) => [c.id, c.at, c.time]), [['v', undefined, [2, 8]], ['v-2', 12, [2, 8]]]);
  const after = applyOps(film(), [{ op: 'insert', clip: { src: 'c.html' }, after: 'a' }]);
  assert.deepEqual(ids(after)[0], ['a', 'c', 'b']);
  const fresh = applyOps(film(), [{ op: 'insert', clip: { src: 'x.wav' }, at: 3, track: { insert: 1 } }]);
  /* the sound track opened between the pages and the footage lands in the sound band instead (settleTracks) */
  assert.deepEqual(ids(fresh), [['a', 'b'], ['v'], ['x'], ['s']]);
  const kind = applyOps(film(), [{ op: 'insert', clip: { src: 'y.wav' }, at: 3 }]);
  assert.deepEqual(ids(kind)[2], ['s', 'y']);
});

test('insert: a copy carries the clip\'s effect chain and audio fields, in their order, as a chain of its own', () => {
  const fx = { effects: [
    { id: 'e1', effectId: 'adjust.brightness', params: { amount: 0.3 } },
    { id: 'e2', effectId: 'blur.gaussian', enabled: false, params: { radius: 8, quality: 'high' } },
    { id: 'e3', effectId: 'perspective.stroke', enabled: true, params: { width: 2, color: '#ff0000' } },
  ] };
  const film = () => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [
    { src: 'assets/v.mp4', id: 'v', time: [0, 4], fx, channelVolume: { left: 0.25, right: 1 }, panner: { balance: -0.4, mode: 'pan' } },
  ] }] });
  const f = applyOps(film(), [{ op: 'insert', from: 'v', at: 6, track: 0 }]);
  const [source, copy] = f.tracks[0].clips;
  assert.deepEqual(copy.fx, fx, 'the chain, every effect');
  assert.deepEqual(copy.fx.effects.map((e) => e.id), ['e1', 'e2', 'e3'], 'in the order the chain has it');
  assert.deepEqual(copy.fx.effects.map((e) => e.enabled), [undefined, false, true], 'on and off as they were');
  assert.deepEqual(copy.channelVolume, { left: 0.25, right: 1 });
  assert.deepEqual(copy.panner, { balance: -0.4, mode: 'pan' });
  assert.notEqual(copy.fx, source.fx, 'its own chain, not the same object');
  copy.fx.effects[0].params.amount = 0.9;
  assert.equal(source.fx.effects[0].params.amount, 0.3, 'changing the copy never changes the clip copied');
});

test('insert: a clip put in whole (a clipboard from another project, a library) keeps its fields; an old clip gains none', () => {
  const fx = { effects: [{ id: 'e1', effectId: 'adjust.contrast', params: { amount: -0.2 } }] };
  const clip = { src: 'assets/w.mp4', id: 'w', time: [0, 4], fx, channelVolume: { left: 1, right: 0 }, panner: { balance: 0.5, mode: 'balance' } };
  const added = applyOps(film(), [{ op: 'insert', clip, at: 2, track: 1 }]).tracks[1].clips.find((c) => c.id === 'w');
  assert.deepEqual([added.fx, added.channelVolume, added.panner], [fx, clip.channelVolume, clip.panner]);
  /* an old film's clip has none: its copy has none either, and no key invented for it */
  const copy = applyOps(film(), [{ op: 'insert', from: 'v', at: 12, track: 1 }]).tracks[1].clips.find((c) => c.id === 'v-2');
  for (const field of ['fx', 'channelVolume', 'panner']) assert.ok(!(field in copy), field);
});

test('insert: a clip put back by its id that is there already is not put there twice', () => {
  const back = applyOps(film(), [{ op: 'insert', clip: { src: 'b.html', id: 'b', at: 5 }, track: 0 }]);
  assert.deepEqual(ids(back), ids(film()));
  /* another clip that took the id meanwhile: the one put back gets an id of its own */
  const other = applyOps(film(), [{ op: 'insert', clip: { src: 'x.wav', id: 'b' }, at: 3, track: 2 }]);
  assert.deepEqual(ids(other)[2], ['s', 'x']);
});

test('links: `link` writes data-link among the attributes a clip keeps, and takes it away; a copy gets its own or none', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'link', value: 'v' }, { clip: 's', prop: 'link', value: 'v' }] }]);
  assert.deepEqual(f.tracks[1].clips[0].attrs, { 'data-link': 'v' });
  const kept = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'link', value: null }] }]);
  assert.equal(kept.tracks[1].clips[0].attrs, undefined, 'no attributes left: none written');
  const pasted = applyOps(structuredClone(f), [{ op: 'insert', from: 'v', at: 12, track: 1, link: null }, { op: 'insert', from: 's', at: 12, track: 2, link: 'v-copy' }]);
  assert.deepEqual(pasted.tracks[1].clips.map((c) => c.attrs?.['data-link'] ?? null), ['v', null]);
  assert.deepEqual(pasted.tracks[2].clips.map((c) => c.attrs?.['data-link']), ['v', 'v-copy']);
  /* a split's right half takes a link of its own */
  const split = applyOps(structuredClone(f), [{ op: 'split', clip: 'v', left: { end: 5 }, right: { at: 3, start: 5, link: 'v-b' } }]);
  assert.deepEqual(split.tracks[1].clips.map((c) => [c.id, c.attrs?.['data-link']]), [['v', 'v'], ['v-b', 'v-b']]);
});

test('component properties: `props` writes data-props beside a link, takes it away, and a copy of the clip has them too', () => {
  const list = JSON.stringify([{ name: 'Title', type: 'text', at: '#title' }]);
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'a', prop: 'props', value: list }, { clip: 'a', prop: 'link', value: 'a' }] }]);
  assert.deepEqual(f.tracks[0].clips[0].attrs, { 'data-props': list, 'data-link': 'a' });
  const copy = applyOps(structuredClone(f), [{ op: 'insert', from: 'a', at: 20, track: 0, link: null }]);
  assert.equal(copy.tracks[0].clips.at(-1).attrs?.['data-props'], list, 'every clip of the page offers the same properties');
  const gone = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'a', prop: 'props', value: null }] }]);
  assert.deepEqual(gone.tracks[0].clips[0].attrs, { 'data-link': 'a' });
});

test('props: clips that moved in time are written in the order they play', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'a', prop: 'at', value: 8 }] }]);
  assert.deepEqual(ids(f)[0], ['b', 'a']);
});

test('fade: kept as the clip\'s own entry of its overrides, beside a page\'s element tweaks; null removes it, [0, 0] marks a hard overlap', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [
    { clip: 'v', prop: 'fade', value: [0.5, 0.25000001] },
    { clip: 'b', prop: 'overrides', value: [{ at: '#t', text: 'Hi' }] },
  ] }, { op: 'props', edits: [{ clip: 'b', prop: 'fade', value: [0, 1] }] }]);
  assert.deepEqual(f.tracks[1].clips[0].overrides, [{ fade: [0.5, 0.25] }]);
  assert.deepEqual(f.tracks[0].clips[1].overrides, [{ fade: [0, 1] }, { at: '#t', text: 'Hi' }]);
  const off = applyOps(f, [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: null }, { clip: 'b', prop: 'fade', value: null }] }]);
  assert.equal(off.tracks[1].clips[0].overrides, undefined);
  assert.deepEqual(off.tracks[0].clips[1].overrides, [{ at: '#t', text: 'Hi' }]);
  const hard = applyOps(f, [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [0, 0] }] }]);
  assert.deepEqual(hard.tracks[1].clips[0].overrides, [{ fade: [0, 0] }], 'an explicit zero fade survives as the hard-overlap marker');
  assert.throws(() => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [-1, 0] }] }]), EditError);
});

test('fadeCurve: rides beside its fade in the clip\'s own entry; a fade write keeps it, a curve write keeps the fade, removing the fade takes it, a split keeps each side', () => {
  const shaped = () => applyOps(film(), [{ op: 'props', edits: [
    { clip: 'v', prop: 'fade', value: [0.5, 0.5] },
    { clip: 'v', prop: 'fadeCurve', value: [0.5, -0.25] },
  ] }]);
  const f = shaped();
  assert.deepEqual(f.tracks[1].clips[0].overrides, [{ fade: [0.5, 0.5], curve: [0.5, -0.25] }]);
  /* a length drag writes the fade alone: the curve that shapes it stays */
  const resized = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [0.75, 0.25] }] }]);
  assert.deepEqual(resized.tracks[1].clips[0].overrides, [{ fade: [0.75, 0.25], curve: [0.5, -0.25] }]);
  /* a curve write keeps the fade: it is the required field of the entry */
  const bent = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'fadeCurve', value: [0, 1] }] }]);
  assert.deepEqual(bent.tracks[1].clips[0].overrides, [{ fade: [0.5, 0.5], curve: [0, 1] }]);
  /* [0, 0] is linear: the key is not written at all */
  const straight = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'fadeCurve', value: [0, 0] }] }]);
  assert.deepEqual(straight.tracks[1].clips[0].overrides, [{ fade: [0.5, 0.5] }]);
  /* removing the fade leaves no curve behind */
  const off = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: null }] }]);
  assert.equal(off.tracks[1].clips[0].overrides, undefined);
  /* a curve with no fade to shape, and a curve out of its −1…1, are refused */
  assert.throws(() => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'fadeCurve', value: [0.5, 0] }] }]), EditError);
  assert.throws(() => applyOps(film(), [{ op: 'props', edits: [
    { clip: 'v', prop: 'fade', value: [0.5, 0] }, { clip: 'v', prop: 'fadeCurve', value: [0, 2] },
  ] }]), EditError);
  /* a field this version does not know survives a fade write */
  const doc = film();
  doc.tracks[1].clips[0].overrides = [{ fade: [0.5, 0], later: 1 }];
  assert.deepEqual(applyOps(doc, [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [1, 0] }] }]).tracks[1].clips[0].overrides,
    [{ fade: [1, 0], later: 1 }]);
  /* a split: each half keeps the side of the curve it plays, the other side straight (absent when 0) */
  const split = applyOps(structuredClone(f), [{ op: 'split', clip: 'v', left: { end: 5 }, right: { at: 3, start: 5 } }]);
  assert.deepEqual(split.tracks[1].clips.map((c) => c.overrides), [
    [{ fade: [0.5, 0], curve: [0.5, 0] }],
    [{ fade: [0, 0.5], curve: [0, -0.25] }],
  ]);
  /* the `set` field path writes the curve into the own entry too, and null takes it back to linear */
  const set = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [0.5, 0] }] },
    { op: 'set', clip: 'v', field: 'fadeCurve', value: [0.25, 0] }]);
  assert.deepEqual(set.tracks[1].clips[0].overrides, [{ fade: [0.5, 0], curve: [0.25, 0] }]);
  const unset = applyOps(structuredClone(set), [{ op: 'set', clip: 'v', field: 'fadeCurve', value: null }]);
  assert.deepEqual(unset.tracks[1].clips[0].overrides, [{ fade: [0.5, 0] }]);
});

test('fade: a split leaves the fade in on the left half and the fade out on the right; a trim shorter than both fits them in', () => {
  const faded = () => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [1, 2] }] }]);
  const f = applyOps(faded(), [{ op: 'split', clip: 'v', left: { end: 5 }, right: { at: 3, start: 5 } }]);
  const [l, r] = f.tracks[1].clips;
  assert.deepEqual([l.overrides, r.overrides], [[{ fade: [1, 0] }], [{ fade: [0, 2] }]]);
  const g = applyOps(faded(), [{ op: 'split', clip: 'v', at: 3, time: [2, 5], restTime: [5, 8] }]);
  assert.deepEqual(g.tracks[1].clips.map((c) => c.overrides), [[{ fade: [1, 0] }], [{ fade: [0, 2] }]]);
  /* 6 s trimmed to 1.5 s: 1 + 2 shortened alike to 0.5 + 1 */
  const t = applyOps(faded(), [{ op: 'props', edits: [{ clip: 'v', prop: 'end', value: 3.5 }] }]);
  assert.deepEqual(t.tracks[1].clips[0].overrides, [{ fade: [0.5, 1] }]);
});

test('a page that offers its clip\'s length is told it after every edit: an insert, a trim, a split', () => {
  const props = JSON.stringify([{ name: 'Text', type: 'text', at: '.t' }, { name: 'Length', type: 'var', var: '--clip-length' }]);
  const clip = { src: 'text.html', id: 'w', time: [0, 3], attrs: { 'data-props': props }, overrides: [{ fade: [0.2, 0] }, { at: ':root', style: { '--color': 'red' } }] };
  const f = applyOps(film(), [{ op: 'insert', clip, at: 10, track: 0 }]);
  const w = (v) => v.tracks.flatMap((t) => t.clips).filter((c) => c.src === 'text.html');
  assert.deepEqual(w(f)[0].overrides, [{ fade: [0.2, 0] }, { at: ':root', style: { '--color': 'red', '--clip-length': '3s' } }]);
  const trimmed = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: w(f)[0].id, prop: 'end', value: 4.25 }] }]);
  assert.equal(w(trimmed)[0].overrides[1].style['--clip-length'], '4.25s');
  const split = applyOps(structuredClone(trimmed), [{ op: 'split', clip: w(trimmed)[0].id, left: { end: 1 }, right: { at: 11, start: 1 } }]);
  /* the right half's page runs from 1 s to 4.25 s of its own time: it goes out at 4.25 s, its end */
  assert.deepEqual(w(split).map((c) => c.overrides.at(-1).style['--clip-length']), ['1s', '4.25s']);
  /* a page that does not offer it is left as it is */
  const other = applyOps(film(), [{ op: 'insert', clip: { src: 'x.html', id: 'x', time: [0, 2] }, at: 12, track: 0 }]);
  assert.equal(other.tracks[0].clips.find((c) => c.id === 'x').overrides, undefined);
});

test('keyframes: set by name; a cut clip\'s right half and a copy move by keyframes of their own; unused ones go', () => {
  const style = 'animation: v--scale 4s linear both';
  const moving = () => applyOps(film(), [
    { op: 'props', edits: [{ clip: 'v', prop: 'style', value: style }] },
    { op: 'keyframes', set: { 'v--scale': '0% { scale: 1 } 100% { scale: 2 }', fade: 'to { opacity: 0 }' } },
  ]);
  const f = moving();
  assert.deepEqual(f.keyframes, { 'v--scale': '0% { scale: 1 } 100% { scale: 2 }', fade: 'to { opacity: 0 }' });
  /* cut 1 s in: the right half starts where the left was then */
  const cut = applyOps(moving(), [{ op: 'split', clip: 'v', left: { end: 3 }, right: { at: 1, start: 3 }, rightId: 'v2' }]);
  const right = cut.tracks[1].clips[1];
  assert.equal(right.style, 'animation: v2--scale 3s linear both');
  assert.equal(cut.keyframes['v2--scale'], '0% { scale: 1.25 } 100% { scale: 2 }');
  assert.equal(cut.keyframes['v--scale'], f.keyframes['v--scale']);
  /* a copy has its own */
  const copy = applyOps(moving(), [{ op: 'insert', from: 'v', at: 12, track: 1 }]);
  assert.equal(copy.tracks[1].clips[1].style, 'animation: v-2--scale 4s linear both');
  assert.equal(copy.keyframes['v-2--scale'], f.keyframes['v--scale']);
  /* the clip gone, its keyframes go; others stay */
  const gone = applyOps(moving(), [{ op: 'remove', clip: 'v' }]);
  assert.deepEqual(gone.keyframes, { fade: 'to { opacity: 0 }' });
  assert.throws(() => applyOps(film(), [{ op: 'keyframes', set: { 'bad name': 'x' } }]), EditError);
});

test('motion: a clip\'s keyframes by property, written as its animations and the film\'s @keyframes', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'motion', value: { opacity: [{ t: 0, v: 0 }, { t: 0.5, v: 1, ease: 'ease-out' }] } }] }]);
  assert.equal(f.tracks[1].clips[0].style, 'animation: v--opacity 0.5s linear both');
  assert.equal(f.keyframes['v--opacity'], '0% { opacity: 0 } 100% { opacity: 1; animation-timing-function: cubic-bezier(0, 0, 0.58, 1) }');
  const none = applyOps(f, [{ op: 'props', edits: [{ clip: 'v', prop: 'motion', value: null }] }]);
  assert.equal(none.tracks[1].clips[0].style, undefined);
  assert.deepEqual(none.keyframes, {});
});

test('caption tracks: put in at a place, known by their file, kept though they hold no clips, taken out by their file', () => {
  const zh = { src: 'captions/zh.vtt', kind: 'captions', srclang: 'zh', label: 'Captions' };
  const f = applyOps(film(), [{ op: 'captions', at: 0, captions: zh }]);
  assert.deepEqual(f.tracks[0], { clips: [], captions: zh });
  /* an edit that empties another track drops that one; the caption track stays */
  const g = applyOps(f, [{ op: 'remove', clip: 's' }]);
  assert.equal(g.tracks.length, 3);
  assert.deepEqual(g.tracks[0].captions, zh);
  assert.throws(() => applyOps(g, [{ op: 'captions', at: 1, captions: zh }]), (e) => e instanceof EditError && /already/.test(e.message));
  assert.throws(() => applyOps(g, [{ op: 'captions', at: 1, captions: { src: 'x.srt' } }]), EditError);
  const h = applyOps(g, [{ op: 'uncaptions', src: 'captions/zh.vtt' }]);
  assert.deepEqual(ids(h), [['a', 'b'], ['v']]);
});

test('effect presets: a project root field, shape-checked, leaving the tracks alone', () => {
  const presets = {
    version: 1,
    items: [{ id: 'p1', name: 'Look', effects: [{ effectId: 'adjust.contrast', enabled: true, params: { amount: 20 } }] }],
  };
  const before = film();
  const f = applyOps(before, [{ op: 'fxPresets', presets }]);
  assert.deepEqual(f.fxPresets, presets);
  assert.deepEqual(f.tracks, before.tracks);
  /* the value is copied, not the caller's object */
  assert.notEqual(f.fxPresets, presets);
  /* an empty list is what delete writes: filmHtml turns it into absence */
  assert.deepEqual(applyOps(f, [{ op: 'fxPresets', presets: { version: 1, items: [] } }]).fxPresets, { version: 1, items: [] });
  assert.throws(() => applyOps(f, [{ op: 'fxPresets', presets: { items: [] } }]), (e) => e instanceof EditError && e.kind === 'invalid');
  assert.throws(() => applyOps(f, [{ op: 'fxPresets', presets: { version: 1, items: [{ id: 'p', name: '', effects: [] }] } }]), EditError);
});

test('volumeCurve: set writes the whole curve, null takes it away (the constant volume is back), a bad one is refused', () => {
  const curve = [{ at: 0, gainDb: 0 }, { at: 4, gainDb: -6 }];
  const f = applyOps(film(), [{ op: 'set', clip: 's', field: 'volumeCurve', value: curve }]);
  assert.deepEqual(f.tracks[2].clips[0].volumeCurve, curve);
  assert.equal(f.tracks[2].clips[0].volume, 0.5, 'the constant stays as the base the curve stands in front of');
  const off = applyOps(f, [{ op: 'set', clip: 's', field: 'volumeCurve', value: null }]);
  assert.equal(off.tracks[2].clips[0].volumeCurve, undefined);
  assert.equal(off.tracks[2].clips[0].volume, 0.5, 'deleting the curve falls back to the constant');
  /* the same through a props batch (the inspector's path) */
  const p = applyOps(film(), [{ op: 'props', edits: [{ clip: 's', prop: 'volumeCurve', value: curve }] }]);
  assert.deepEqual(p.tracks[2].clips[0].volumeCurve, curve);
  assert.throws(() => applyOps(film(), [{ op: 'set', clip: 's', field: 'volumeCurve', value: [{ at: 1, gainDb: 0 }, { at: 2, gainDb: 0 }] }]),
    (e) => e instanceof EditError && e.kind === 'invalid' && /volumeCurve first point has to be at 0/.test(e.message));
  assert.throws(() => applyOps(film(), [{ op: 'set', clip: 's', field: 'volumeCurve', value: [{ at: 0, gainDb: 0 }, { at: 1, gainDb: 40 }] }]),
    (e) => e instanceof EditError && /volumeCurve\[1\] gainDb/.test(e.message));
});

test('panCurve: a split rebases both halves, the trim rebases the curve, set writes it and null takes it away', () => {
  const curve = [{ at: 0, value: -1, interp: 'hold' }, { at: 2, value: 0, interp: 'easeOut' }, { at: 4, value: 1 }];
  const f = applyOps({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ src: 'a.wav', id: 'a', time: [0, 4], panCurve: curve }] }] },
    [{ op: 'split', clip: 'a', at: 2, time: [0, 2], restTime: [2, 4] }]);
  const [left, right] = f.tracks[0].clips;
  assert.equal(left.panCurve[0].at, 0);
  assert.equal(left.panCurve[0].value, -1);
  assert.ok(left.panCurve.at(-1).at < 2);
  assert.equal(right.panCurve[0].at, 0);
  assert.equal(right.panCurve[0].value, 0);
  assert.equal(right.panCurve[0].interp, 'easeOut');
  assert.ok(right.panCurve.at(-1).at < 2);

  /* a linear curve: a trim's new head takes the value the line has there, the rule of that segment kept */
  const linear = [{ at: 0, value: -1 }, { at: 2, value: 0, interp: 'hold' }, { at: 4, value: 1 }];
  const base = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ src: 'a.wav', id: 'a', time: [0, 4], panCurve: linear }] }] };
  const head = applyOps(structuredClone(base), [{ op: 'props', edits: [{ clip: 'a', prop: 'start', value: 1 }] }]);
  assert.equal(head.tracks[0].clips[0].panCurve[0].at, 0);
  assert.equal(head.tracks[0].clips[0].panCurve[0].value, -0.5, 'one second in, the line is halfway from -1 to 0');
  assert.equal(head.tracks[0].clips[0].panCurve[0].interp, undefined, 'the trimmed-in head sits on the linear segment');
  const tail = applyOps(structuredClone(base), [{ op: 'props', edits: [{ clip: 'a', prop: 'end', value: 3 }] }]);
  assert.ok(tail.tracks[0].clips[0].panCurve.at(-1).at < 3);

  const set = applyOps(film(), [{ op: 'set', clip: 's', field: 'panCurve', value: [{ at: 0, value: -1 }, { at: 1, value: 1 }] }]);
  assert.deepEqual(set.tracks[2].clips[0].panCurve, [{ at: 0, value: -1 }, { at: 1, value: 1 }]);
  const off = applyOps(set, [{ op: 'set', clip: 's', field: 'panCurve', value: null }]);
  assert.equal(off.tracks[2].clips[0].panCurve, undefined, 'deleting it falls back to the constant panner');
  assert.throws(() => applyOps(film(), [{ op: 'set', clip: 's', field: 'panCurve', value: [{ at: 1, value: 0 }, { at: 2, value: 0 }] }]),
    (e) => e instanceof EditError && e.kind === 'invalid' && /panCurve first point has to be at 0/.test(e.message));
  assert.throws(() => applyOps(film(), [{ op: 'set', clip: 's', field: 'panCurve', value: [{ at: 0, value: 0 }, { at: 1, value: 2 }] }]),
    (e) => e instanceof EditError && /panCurve\[1\] value/.test(e.message));
});
