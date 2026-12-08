/**
 * M3-8: the before/after comparison and the scopes' frame source, as pure functions.
 *
 * What this file pins (TR-M3-8.1):
 *   - the scopes' frame source is the source second the player shows — a retimed clip is read at the frame on screen;
 *   - the look the scopes read is the look the painter puts on the picture, and the "before" side is the committed
 *     style, byte for byte;
 *   - a comparison is a view: reading either side leaves the clip, its parameters and its chain exactly as they were.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './index.ts';
import { EFFECT_IDS } from './defaults.ts';
import {
  COMPARE_VIEWS, compareFrameMs, composedLookOf, otherCompareView, paintedLookOf, scopeFrameMs, type CompareClip,
} from './color-compare.ts';
import { clipSpan, kindOf, sourceAt } from '../../../../../src/film-doc.mjs';
import { chainOf } from './serialize.ts';
import type { EffectChain, EffectInstance } from './model.ts';

const instance = (params: Record<string, number>, extra: Partial<EffectInstance> = {}): EffectInstance => ({
  id: 'e1', effectId: EFFECT_IDS.brightness, params, enabled: true, ...extra,
});
const chain = (params: Record<string, number>, extra: Partial<EffectInstance> = {}): EffectChain => ({
  effects: [instance(params, extra)],
});

/** A time remap of the clip `id`: the film plays 0..4 s of it, the source behind it is 0..8 s. */
const remapOf = (id: string) => ({
  clipId: id, enable: true, interpMode: 'nearest' as const, reverse: false, audioFollow: false,
  keyframes: [
    { id: 'start', outTime: 0, srcTime: 0, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
    { id: 'end', outTime: 4, srcTime: 8, inHandle: { dx: 0, dy: 0 }, outHandle: { dx: 0, dy: 0 }, inType: 'linear' as const, outType: 'linear' as const },
  ],
});

/* a picture clip that starts at film second 2, from source second 10, at twice its speed */
const retimed: CompareClip = { id: 'c1', src: 'clip.mp4', at: 2, time: [10, 20], speed: 2, style: 'opacity: 0.8' };
/* the same clip without a retime */
const plain: CompareClip = { id: 'c1', src: 'clip.mp4', at: 2, time: [10, 20], style: 'opacity: 0.8' };
/* a clip whose time is remapped: the film plays 0..4 s of it, the source behind it is 0..8 s */
const remapped: CompareClip = {
  id: 'r1', src: 'clip.mp4', at: 0, time: [0, 8],
  timeRemap: remapOf('r1'),
};
/* a clip cut out of a source page: it shows the page's own seconds, 0..4 */
const fromPage: CompareClip = {
  id: 'p1', src: 'page.html', at: 0, time: [0, 10],
  attrs: { 'data-source': 'page.html', 'data-origin': '0,4' },
};

test('the scope frame source is the source second the player shows, retime included', () => {
  /* film second 3 is one second into a clip that starts at 2: source 11 unretimed, source 12 at twice the speed */
  assert.equal(compareFrameMs(plain, 3000), 11000);
  assert.equal(compareFrameMs(retimed, 3000), 12000, 'the scope reads the frame on screen, not the unretimed one');
  /* before the clip starts the source reading never goes negative */
  assert.equal(compareFrameMs({ ...plain, at: 5, time: [0, 10] }, 1000), 0);
  assert.equal(compareFrameMs(null, 3000), null, 'no document clip: the caller keeps its own reading');
  assert.equal(compareFrameMs(undefined, 3000), null);
  /* a clip with no retime fields at all still reads as the film second — once the file's own length is known */
  assert.equal(compareFrameMs({ src: 'a.mp4' }, 1500, 30), 1500);
  /* without that length there is no frame to name: the caller keeps its own reading */
  assert.equal(compareFrameMs({ src: 'a.mp4' }, 1500), null,
    'no file length and no trim: the scopes have no frame to read, and say so');
});

test('the scope frame source follows a time remap, as the player does (I-M3-8-01)', () => {
  /* the film plays 4 s of a clip whose source is 8 s: at film second 2 the source second is 4 */
  assert.equal(compareFrameMs(remapped, 2000), 4000, 'the scope reads the frame the remap puts on screen');
  assert.notEqual(compareFrameMs(remapped, 2000), 2000,
    'and not the source second the trim alone would name — that was the gap QA found');
  /* the remap switched off plays the source as it is */
  assert.equal(compareFrameMs({ ...remapped, timeRemap: { ...remapped.timeRemap!, enable: false } }, 2000), 2000);
  /* the first and the last source second are on the remap's own curve */
  assert.equal(compareFrameMs(remapped, 0), 0);
  assert.equal(compareFrameMs(remapped, 4000), 8000);
});

test('the scope frame source stays inside the source page’s own seconds (I-M3-8-01)', () => {
  /* the page holds 0..4 s; the clip is trimmed 0..10 s, so past the page’s end it holds its last frame */
  assert.equal(compareFrameMs(fromPage, 5000), 3999, 'the scope reads the frame the player holds');
  assert.notEqual(compareFrameMs(fromPage, 5000), 5000, 'and not the file’s own second past the page’s end');
  /* inside the page it is the plain reading */
  assert.equal(compareFrameMs(fromPage, 2000), 2000);
});

test('the scope frame source is the player’s own reading, in every shape (I-M3-8-02)', () => {
  /* the player's own span: `src/timeline.mjs:1214`, and its own way out when a clip cannot be timed
     (`src/timeline.mjs:1215-1222`): a sound or a video plays what it has, anything else takes no time.
     This mirror is transcribed from `src/timeline.mjs:1213-1223` (settle), `:1639` (a video's frame) and `:1669`
     (a page's frame) — when the player changes, this mirror must change with it (QA L3-03) */
  const playerFrameMs = (clip: CompareClip, filmMs: number, native?: number): number => {
    const kind = kindOf(clip as { src: string; sound?: boolean });
    let span: ReturnType<typeof clipSpan>;
    try {
      span = clipSpan(clip as never, native as never, 'the player');
    } catch {
      const n = typeof native === 'number' && native > 0 ? native : undefined;
      span = n !== undefined && (kind === 'sound' || kind === 'video')
        ? clipSpan({ ...clip, time: undefined } as never, n as never, 'the player')
        : { from: 0, to: 0, speed: 1, length: 0 };
    }
    const at = typeof clip.at === 'number' ? clip.at : 0;
    return Math.max(0, Math.round(sourceAt(span, filmMs / 1000 - at, clip as never, native as never) * 1000));
  };

  /* the shapes a clip can have in a film: a video, a sound, a page with a duration, a page without one, a still */
  const shapes = [
    { name: 'video', base: { src: 'a.mp4' }, native: 30, time: [10, 20] },
    { name: 'sound', base: { src: 'a.mp4', sound: true }, native: 30, time: [10, 20] },
    { name: 'page with a duration', base: { src: 'p.html' }, native: 10, time: [0, 10] },
    { name: 'page without a duration', base: { src: 'p.html' }, native: undefined, time: [0, 10] },
    { name: 'still', base: { src: 's.png' }, native: undefined, time: [0, 4] },
  ] as const;
  /* what can be on a clip: nothing, a speed, a speed curve, a time remap */
  const timings = [
    { name: 'plain', extra: {} },
    { name: 'at twice its speed', extra: { speed: 2 } },
    { name: 'on a speed curve', extra: { speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 3 }] } },
    { name: 'on a time remap', extra: { timeRemap: remapOf('x') } },
  ] as const;
  /* the playhead's places: the start, inside, and past the end of a clip */
  const moments = [0, 1000, 2000, 3000, 5000, 10000];

  let cells = 0;
  for (const shape of shapes) {
    for (const timing of timings) {
      for (const withTrim of [true, false]) {
        const clip: CompareClip = { at: 0, ...shape.base, ...timing.extra } as CompareClip;
        if (withTrim) clip.time = shape.time;
        for (const moment of moments) {
          const mine = compareFrameMs(clip, moment, shape.native);
          const theirs = playerFrameMs(clip, moment, shape.native);
          assert.equal(mine, theirs,
            `${shape.name}, ${timing.name}, ${withTrim ? 'trimmed' : 'untrimmed'}, at ${moment} ms: `
            + `the scopes read ${mine}, the player reads ${theirs}`);
          cells += 1;
        }
      }
    }
  }
  assert.ok(cells >= 240, `every shape was read (${cells} readings)`);

  /* the readings themselves, so the comparison above cannot pass on two wrong readings that agree */
  const video: CompareClip = { src: 'a.mp4' };
  assert.equal(compareFrameMs(video, 1000, 30), 1000, 'an untrimmed video: the film second');
  assert.equal(compareFrameMs({ ...video, speed: 2 }, 1000, 30), 2000, 'untrimmed and twice as fast');
  assert.equal(compareFrameMs({ ...video, speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 3 }] }, 1000, 30), 1718,
    'untrimmed on a speed curve: the curve puts its own second on screen');
  assert.equal(compareFrameMs({ ...video, timeRemap: remapOf('x') }, 3000, 30), 6000,
    'untrimmed on a time remap: the remap puts its own second on screen');
  assert.equal(compareFrameMs({ ...video, time: [10, 20], at: 2 }, 3000, 30), 11000, 'trimmed: the source second');
  assert.equal(compareFrameMs({ ...video, time: [10, 20], at: 2, speed: 2 }, 3000, 30), 12000, 'trimmed and twice as fast');
  assert.equal(compareFrameMs({ ...video, time: [10, 20], at: 2, timeRemap: remapOf('x') }, 3000, 30), 12000,
    'trimmed and remapped: the remap’s source second is inside the trimmed span');
  assert.equal(compareFrameMs({ src: 'p.html' }, 10000, 10), 9999,
    'a page holds its last frame past its own end');
});

test('a clip the player cannot time takes the player’s own way out (I-M3-8-02)', () => {
  /* a trim that cannot be: the player plays on past it (SKIP_MISSING), so the scope reads the file as it is */
  const badTrim: CompareClip = { src: 'a.mp4', time: [20, 10] };
  assert.equal(compareFrameMs(badTrim, 1000, 30), 1000, 'a trim that ends before it starts: the whole file');
  /* a trim past the file's end: the same way out */
  const pastEnd: CompareClip = { src: 'a.mp4', time: [0, 40] };
  assert.equal(compareFrameMs(pastEnd, 1000, 30), 1000, 'a trim past the file’s end: the whole file');
  assert.equal(compareFrameMs(badTrim, 1000), null, 'and with no file length, no reading at all');
  /* a sound the player cannot time plays what it has, as a video does */
  assert.equal(compareFrameMs({ src: 'a.mp4', sound: true, time: [20, 10] }, 1000, 30), 1000);
  /* a still or a page that cannot be timed takes no time, as on the player */
  assert.equal(compareFrameMs({ src: 's.png' }, 2000), 2000, 'a still takes no time: its own second stands');
  assert.equal(compareFrameMs({ src: 'p.html' }, 2000), 2000, 'a page without a duration takes no time');
});

test('a video whose file length is not known has no frame to read (I-M3-8-02)', () => {
  /* no trim and no length: the player cannot time it either, and the scopes say so rather than name a wrong frame */
  assert.equal(compareFrameMs({ src: 'a.mp4' }, 1000), null);
  assert.equal(compareFrameMs({ src: 'a.mp4', sound: true }, 1000), null);
  /* the remap and the curve are not quietly dropped to make a reading: there is no reading */
  assert.equal(compareFrameMs({ src: 'a.mp4', timeRemap: remapOf('x') }, 1000), null);
  /* a clip that does have a trim is timed by the trim alone, and keeps its remap and its curve */
  assert.equal(compareFrameMs({ src: 'a.mp4', time: [10, 20] }, 1000), 11000, 'the trim’s own source second');
  assert.equal(compareFrameMs({ src: 'a.mp4', time: [10, 20], speed: 2 }, 1000), 12000, 'and its speed');
});

test('a clip the player itself refuses has no frame to name, and nothing is thrown (I-M3-8-03)', () => {
  /* a speed curve beside a time remap: the span builder refuses it (`film-doc.mjs:772`), with the trim and
     without it — the player's way out cannot time it either, so there is no frame on screen to name */
  const both: CompareClip = {
    src: 'a.mp4', at: 0,
    speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 3 }],
    timeRemap: remapOf('x'),
  };
  assert.doesNotThrow(() => compareFrameMs(both, 3000, 30),
    'the scopes are read inside a render: nothing may be thrown at the reader');
  assert.equal(compareFrameMs(both, 3000, 30), null, 'no frame to name: the caller keeps its own reading');

  /* a curve with one point only, and one whose first point is not 0: refused by the span builder alike */
  const onePoint: CompareClip = { src: 'a.mp4', speedCurve: [{ at: 0, speed: 2 }] };
  const notAtZero: CompareClip = { src: 'a.mp4', speedCurve: [{ at: 1, speed: 2 }, { at: 3, speed: 3 }] };
  assert.doesNotThrow(() => compareFrameMs(onePoint, 3000, 30));
  assert.doesNotThrow(() => compareFrameMs(notAtZero, 3000, 30));
  assert.equal(compareFrameMs(onePoint, 3000, 30), null);
  assert.equal(compareFrameMs(notAtZero, 3000, 30), null);

  /* the < 1 ms window the repository’s rounding opened: the player still plays it, the scopes had no frame
     (Q-M3-⑪ L4-01). Asked with the *rounded* length the scopes still answer null — and so does the player, which
     refuses a speed curve that ends past the length it is given; the fix is to hand the scopes the player’s own
     length, and the case below pins that */
  const edge: CompareClip = { src: 'a.mp4', speedCurve: [{ at: 0, speed: 1 }, { at: 10.0102, speed: 2 }] };
  assert.doesNotThrow(() => compareFrameMs(edge, 3000, 10.010));
  assert.equal(compareFrameMs(edge, 3000, 10.010), null,
    'asked with the rounded length: no frame — the player refuses such a clip too');
  /* and the player does refuse it: the same length, the same clip — the player's own check on a speed curve's last
     point (`film-doc.mjs`, `clipSpan`) compares that point with the length it is given */
  assert.throws(() => clipSpan(edge as never, 10.010 as never),
    /speedCurve last point has to be before the clip's source end/,
    'the player refuses the same clip for the same reason — the two agree');
});

test('the scope frame source never throws, whatever the clip says (I-M3-8-03)', () => {
  /* a film can say anything: the editor has to stay standing (as `filmShape` deliberately does), so every one of
     these is asked for and must answer a number or null — never an exception */
  const malformed: readonly CompareClip[] = [
    { src: 'a.mp4', speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 3 }], timeRemap: remapOf('x') },
    { src: 'a.mp4', sound: true, speedCurve: [{ at: 0, speed: 1 }, { at: 2, speed: 3 }], timeRemap: remapOf('x') },
    { src: 'a.mp4', speedCurve: [{ at: 0, speed: 1 }] },
    { src: 'a.mp4', speedCurve: [] },
    { src: 'a.mp4', speedCurve: [{ at: 2, speed: 3 }, { at: 0, speed: 1 }] },
    { src: 'a.mp4', speedCurve: [{ at: 0, speed: 1 }, { at: 99, speed: 3 }] },
    { src: 'a.mp4', time: [10, 20], speedCurve: [{ at: 0, speed: 1 }, { at: 99, speed: 3 }] },
    { src: 'a.mp4', time: [20, 10] },
    { src: 'a.mp4', time: [0, 40] },
    { src: 'a.mp4', time: [10] },
    { src: 'a.mp4', time: [] },
    { src: 'a.mp4', time: [NaN, NaN] },
    { src: 'a.mp4', speed: -1 },
    { src: 'a.mp4', speed: 0 },
    { src: 'a.mp4', speed: NaN },
    { src: 'a.mp4', at: NaN },
    { src: 'a.mp4', at: -5 },
    { src: 'a.mp4', attrs: { 'data-origin': 'nonsense' } },
    { src: 'a.mp4', attrs: { 'data-source': 'p.html' } },
    { src: '' },
    { src: 'a.xyz' },
    { src: 's.png' },
    { src: 'p.html' },
  ];
  for (const clip of malformed) {
    const label = JSON.stringify(clip);
    for (const native of [undefined, 0, 30, NaN]) {
      const what = `${label} with native ${String(native)}`;
      let read: number | null = null;
      assert.doesNotThrow(() => { read = compareFrameMs(clip, 3000, native); }, what);
      assert.ok(read === null || (Number.isFinite(read) && read >= 0), `${what}: ${String(read)}`);
    }
    /* and the same for a film second that is not a number */
    assert.doesNotThrow(() => compareFrameMs(clip, NaN, 30), label);
  }
  /* and for a clip that is not a clip at all */
  assert.doesNotThrow(() => compareFrameMs(undefined, 3000, 30));
  assert.doesNotThrow(() => compareFrameMs(null, 3000, 30));
  assert.equal(compareFrameMs(undefined, 3000, 30), null);
});

test('the scopes read the file’s own length, as the app’s call site reads it (L3-02)', () => {
  /* the app’s one call site takes the block’s own length (the timeline’s `c.native`), else the project’s probe of
     the same file; with that length an untrimmed remapped clip is read at the frame the player shows */
  const remapped: CompareClip = { src: 'a.mp4', at: 0, timeRemap: remapOf('x') };
  assert.equal(scopeFrameMs({ clip: remapped, filmMs: 3000, sourceDurMs: 30000, fallbackMs: 3000 }), 6000,
    'the block’s own length: the frame the remap puts on screen');
  assert.equal(scopeFrameMs({ clip: remapped, filmMs: 1000, sourceDurMs: 30000, fallbackMs: 1000 }), 2000);
  /* a block with no length of its own: the project’s probe of the same file stands in */
  assert.equal(scopeFrameMs({ clip: remapped, filmMs: 3000, probedMs: 30000, fallbackMs: 3000 }), 6000);
  /* the block’s own length comes first */
  assert.equal(scopeFrameMs({ clip: remapped, filmMs: 3000, sourceDurMs: 30000, probedMs: 60000, fallbackMs: 3000 }), 6000);
  /* no length at all: the caller’s own reading stands — and it does not follow the remap either */
  assert.equal(scopeFrameMs({ clip: remapped, filmMs: 3000, fallbackMs: 3000 }), 3000);
  /* a wrong length is not silently accepted: a length of the caller’s own choosing would read another frame */
  assert.notEqual(scopeFrameMs({ clip: remapped, filmMs: 3000, sourceDurMs: 3000, fallbackMs: 3000 }),
    scopeFrameMs({ clip: remapped, filmMs: 3000, sourceDurMs: 30000, fallbackMs: 3000 }),
    'the length decides the frame: a wrong one reads another frame');
});

test('the scopes read the frame of a clip whose speed curve ends inside the < 1 ms window (Q-M3-⑪ L4-01)', () => {
  /* the file's real length is 10.010667 s and the curve's last point is at 10.0102 s: inside the file, but inside the
     window the repository's rounding opened — the length rounded down to whole milliseconds is 10.010 s, and the
     player's own check (`film-doc.mjs`, the speed curve's last point against the length it is given) refuses it */
  const edge: CompareClip = { src: 'a.mp4', speedCurve: [{ at: 0, speed: 1 }, { at: 10.0102, speed: 2 }] };
  const native = 10.010667;
  /* what the player shows: its own span and its own sourceAt, on the file's real length */
  const span = clipSpan(edge as never, native as never, 'the player');
  const playerMs = Math.max(0, Math.round(sourceAt(span, 3, edge as never, native as never) * 1000));
  assert.equal(playerMs, 3498, 'the player reads this frame at film second 3');
  /* the app's one call site: the block's own length, unrounded (`nativeSec`), with the rounded one beside it */
  assert.equal(scopeFrameMs({ clip: edge, filmMs: 3000, nativeSec: native, sourceDurMs: 10010, fallbackMs: 3000 }), playerMs,
    'the scopes read the frame the player shows');
  assert.notEqual(scopeFrameMs({ clip: edge, filmMs: 3000, nativeSec: native, sourceDurMs: 10010, fallbackMs: 3000 }), 3000,
    'and not the caller’s own reading: the curve puts its own second on screen');
  /* with the rounded length alone the clip cannot be timed at all, so the caller’s own reading stands */
  assert.equal(scopeFrameMs({ clip: edge, filmMs: 3000, sourceDurMs: 10010, fallbackMs: 3000 }), 3000,
    'the rounded length alone: no frame to name, so the caller keeps its own reading');
  /* and the unrounded length is preferred over the rounded one wherever both are given */
  assert.equal(scopeFrameMs({ clip: remapped, filmMs: 3000, nativeSec: 30, sourceDurMs: 3000, fallbackMs: 3000 }), 6000,
    'the player’s own length comes first');
});

test('the composed look is the committed style with the chain over it, at the playhead', () => {
  const css = composedLookOf({ ...plain, style: 'filter: saturate(1.2); opacity: 0.8' }, chain({ amount: 50 }));
  assert.ok(css, 'a chain that changes the picture composes');
  assert.ok(css!.includes('brightness(1.5)'), `the chain's adjustment is in it: ${css}`);
  assert.ok(css!.includes('saturate(1.2)'), `the clip's own filter stays: ${css}`);
  assert.ok(css!.includes('opacity: 0.8'), `the clip's own declarations stay: ${css}`);
});

test('a chain that adds nothing composes to null, so the painter puts the committed style back', () => {
  assert.equal(composedLookOf(plain, chain({ amount: 0 })), null, 'a neutral amount paints nothing');
  assert.equal(composedLookOf(plain, chain({ amount: 50 }, { enabled: false })), null, 'a disabled effect paints nothing');
  assert.equal(composedLookOf(plain, { effects: [] }), null, 'an empty chain paints nothing');
});

test('a keyframed chain is read at the source second the playhead names', () => {
  const keyed: EffectChain = {
    effects: [instance({ amount: 0 }, {
      keyframes: { amount: [{ t: 10, value: 0 }, { t: 14, value: 100 }] },
    })],
  };
  /* film second 3 on the unretimed clip is source second 11: a quarter of the way from 0 to 100 */
  const css = composedLookOf(plain, keyed, 3);
  assert.ok(css?.includes('brightness(1.25)'), `the keyframe is sampled at source 11, got ${css}`);
  /* the same film second on the retimed clip is source second 12: half way */
  const fast = composedLookOf(retimed, keyed, 3);
  assert.ok(fast?.includes('brightness(1.5)'), `the retimed clip samples source 12, got ${fast}`);
});

test('the before side is the committed style, byte for byte, and never the composed one', () => {
  const clip: CompareClip = { ...plain, fx: chainToFieldOf(chain({ amount: 50 })) };
  assert.equal(paintedLookOf({ clip, filmMs: 3000, view: 'before', painted: true }), 'opacity: 0.8');
  const after = paintedLookOf({ clip, filmMs: 3000, view: 'after', painted: true });
  assert.ok(after && after.includes('brightness(1.5)'), `the after side is the graded look, got ${after}`);
  assert.notEqual(after, paintedLookOf({ clip, filmMs: 3000, view: 'before', painted: true }));
});

test('the scopes read what the picture shows: no painted chain means the committed style', () => {
  const clip: CompareClip = { ...plain, fx: chainToFieldOf(chain({ amount: 50 })) };
  /* the painter has no look of this clip on screen (it is not the clip in hand): the picture shows the committed style */
  assert.equal(paintedLookOf({ clip, filmMs: 3000, view: 'after', painted: false }), 'opacity: 0.8');
  /* a clip with no chain, or no clip at all */
  assert.equal(paintedLookOf({ clip: plain, filmMs: 3000, view: 'after', painted: true }), 'opacity: 0.8');
  assert.equal(paintedLookOf({ clip: null, filmMs: 3000, view: 'after', painted: true }), null);
  assert.equal(paintedLookOf({ clip: { src: 'a.mp4' }, filmMs: 3000, view: 'before', painted: true }), null);
});

test('switching the comparison changes what is read and nothing else (TR-M3-8.1)', () => {
  const clip: CompareClip = { ...plain, fx: chainToFieldOf(chain({ amount: 50 })) };
  const before = JSON.stringify(clip);
  const fields = Object.keys(clip).sort();
  const read = [paintedLookOf({ clip, filmMs: 3000, view: 'after', painted: true }), paintedLookOf({ clip, filmMs: 3000, view: 'before', painted: true })];
  assert.notEqual(read[0], read[1], 'the two sides differ');
  assert.equal(JSON.stringify(clip), before, 'the clip is exactly as it was');
  assert.deepEqual(Object.keys(clip).sort(), fields, 'no field was added');
  /* the frame source does not move with the view: it does not take one at all */
  assert.equal(compareFrameMs.length, 3,
    'the frame source reads the clip, the film second and the file’s own length, and no view');
  assert.deepEqual([...COMPARE_VIEWS], ['after', 'before']);
  assert.equal(otherCompareView('after'), 'before');
  assert.equal(otherCompareView('before'), 'after');
});

test('a chain written the way the document writes it reads back the same', () => {
  /* the comparison reads the clip's own `fx` field through the same serialiser the document uses */
  const clip: CompareClip = { ...plain, fx: chainToFieldOf(chain({ amount: 50 })) };
  assert.equal(chainOf(clip).effects.length, 1);
  assert.equal(chainOf(clip).effects[0]?.effectId, EFFECT_IDS.brightness);
});

/** The document's own shape for a chain (what `chainToField` writes), so the tests read a clip as film.html holds it. */
function chainToFieldOf(value: EffectChain): { effects: EffectInstance[] } {
  return { effects: value.effects.map((inst) => ({ id: inst.id, effectId: inst.effectId, enabled: inst.enabled, params: inst.params })) };
}
