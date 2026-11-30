import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clipCommands, discSectors, sliderAtSpeed, speedAtSlider, toMenuEntry,
  SPEED_SLIDER_MAX, SPEED_SLIDER_MIN,
  type ClipCommandContext, type ClipCommandDeps, type ClipCommandId,
} from './clip-commands.ts';
import type { TimelineBlock } from './timeline-layout.ts';

/* A clip as these commands see it: the fields they read, and nothing else. A video that carries its own sound, so the
   full six sectors apply; each test narrows it to the kind it is about. */
const clip = (over: Partial<TimelineBlock> = {}): TimelineBlock => ({
  id: 'b1', title: 'clip', startMs: 0, endMs: 4000, kind: 'video', ownAudio: true,
  loc: 'film.html#0.0', clipId: 'c1', src: 'a.mp4',
  anchor: { trimFrom: 0, parentStartMs: 0 },
  ...over,
} as TimelineBlock);

const deps = (log: string[], over: Partial<ClipCommandDeps> = {}): ClipCommandDeps => ({
  duplicate: async (blocks) => { log.push(`duplicate:${blocks.map((b) => b.clipId).join(',')}`); return null; },
  remove: (blocks) => { log.push(`remove:${blocks.map((b) => b.clipId).join(',')}`); },
  toggleSpeed: () => { log.push('speed'); },
  openPicture: (block) => { log.push(`picture:${block.id}`); },
  setSpeed: (blocks, speed) => { log.push(`setSpeed:${speed}:${blocks.length}`); },
  setVolume: (blocks, volume) => { log.push(`setVolume:${volume}:${blocks.length}`); },
  transcribeSubtitles: (block) => { log.push(`subtitle:${block.id}`); },
  cancelTranscription: () => { log.push('cancel'); },
  ...over,
});

const ctx = (over: Partial<ClipCommandContext> = {}): ClipCommandContext => ({
  blocks: [clip()], clicked: clip(), locked: false, values: { speed: 1, volume: 1 },
  ...over,
});

const ids = (cmds: ReturnType<typeof clipCommands>, c: ClipCommandContext) => discSectors(cmds, c).map((cmd) => cmd.id);

test('the disc has six sectors in the fixed order, delete last and red', () => {
  assert.deepEqual(ids(clipCommands(deps([])), ctx()), ['speed', 'volume', 'subtitle', 'picture', 'duplicate', 'remove']);
  const remove = clipCommands(deps([])).find((cmd) => cmd.id === 'remove')!;
  assert.equal(remove.danger, true);
  assert.equal(clipCommands(deps([])).find((cmd) => cmd.id === 'speed')!.labelKey, 'clipDisc.speed', 'the sector says 变速, not the menu row’s edge-drag words');
});

test('settings keeps some sectors away: the rest stay in order, delete still last, none means no disc', () => {
  const cmds = clipCommands(deps([]));
  const order = (enabled: readonly ClipCommandId[]) => discSectors(cmds, ctx(), enabled).map((cmd) => cmd.id);
  assert.deepEqual(order(['remove', 'speed', 'volume']), ['speed', 'volume', 'remove']);
  assert.deepEqual(order(['remove']), ['remove']);
  assert.deepEqual(order([]), []);
  /* the filter and the clip's own `shown` agree: an audio clip keeps only the kept sectors it can show */
  const sound = clip({ kind: 'voice', src: 'v.wav', anchor: { trimFrom: 0, parentStartMs: 0 }, ownAudio: true });
  assert.deepEqual(discSectors(cmds, ctx({ blocks: [sound], clicked: sound }), ['speed', 'volume', 'subtitle', 'picture']).map((cmd) => cmd.id), ['speed', 'volume', 'subtitle']);
});

test('an audio clip has no picture sector; a still has no speed — and the rest re-spread', () => {
  const cmds = clipCommands(deps([]));
  const sound = clip({ kind: 'voice', src: 'v.wav', anchor: { trimFrom: 0, parentStartMs: 0 }, ownAudio: true });
  assert.deepEqual(ids(cmds, ctx({ blocks: [sound], clicked: sound })), ['speed', 'volume', 'subtitle', 'duplicate', 'remove']);
  const still = clip({ ownAudio: false, anchor: { trimFrom: 0, parentStartMs: 0, still: true } });
  assert.deepEqual(ids(cmds, ctx({ blocks: [still], clicked: still })), ['subtitle', 'picture', 'duplicate', 'remove'], 'a picture clip keeps the subtitle sector, greyed: it has no sound');
  /* an MG page shows a picture but plays nothing through: volume, speed and subtitles are not there */
  const page = clip({ kind: 'mg', src: 'page.html', anchor: { parentStartMs: 0 }, ownAudio: false });
  assert.deepEqual(ids(cmds, ctx({ blocks: [page], clicked: page })), ['picture', 'duplicate', 'remove']);
});

test('a caption cue keeps only what the menu keeps for it: duplicate and delete, both refused', () => {
  const cue = clip({ kind: 'caption', cue: { src: 'c.vtt', id: 'u1' }, loc: undefined, clipId: undefined, ownAudio: false });
  const cmds = clipCommands(deps([]));
  assert.deepEqual(ids(cmds, ctx({ blocks: [cue], clicked: cue })), ['duplicate', 'remove']);
  /* both are drawn disabled, as the menu draws them (CUE_MENU keeps the ids, `picked.some(b => b.loc)` disables them) */
  assert.equal(cmds.find((c) => c.id === 'duplicate')!.state(ctx({ blocks: [cue], clicked: cue })).enabled, false);
  /* and the timeline never opens a disc on a cue at all (clipEditable is false for them): see §Timeline wiring */
});

test('a locked track keeps the sectors visible but disabled, with a reason to say', () => {
  const cmds = clipCommands(deps([]));
  const locked = ctx({ locked: true });
  for (const id of ['speed', 'volume', 'subtitle', 'picture', 'duplicate', 'remove'] as const) {
    const cmd = cmds.find((c) => c.id === id)!;
    assert.equal(cmd.state(locked).shown, true, `${id} still drawn`);
    assert.deepEqual(cmd.state(locked), { shown: true, enabled: false, reason: 'locked' });
  }
});

test('a time-remapped clip greys speed with its own reason (SPEC: the two curves are exclusive)', () => {
  const remapped = clip({ timeRemap: { keyframes: [{ id: 'k', outTime: 0, srcTime: 0, outType: 'linear', inType: 'linear' }] } as TimelineBlock['timeRemap'] });
  const speed = clipCommands(deps([])).find((cmd) => cmd.id === 'speed')!;
  assert.deepEqual(speed.state(ctx({ blocks: [remapped], clicked: remapped })), { shown: true, enabled: false, reason: 'time-remap' });
  /* and a speed curve does the same, for its own reason */
  const curved = clip({ speedCurve: [{ at: 0, speed: 2 }] });
  assert.equal(speed.state(ctx({ blocks: [curved], clicked: curved })).reason, 'speed-curve');
});

test('a clip that is not on film.html cannot be duplicated or deleted, as in the menu', () => {
  const loose = clip({ loc: undefined, clipId: undefined });
  const cmds = clipCommands(deps([]));
  assert.deepEqual(cmds.find((c) => c.id === 'duplicate')!.state(ctx({ blocks: [loose], clicked: loose })), { shown: true, enabled: false, reason: 'no-clip' });
  assert.deepEqual(cmds.find((c) => c.id === 'remove')!.state(ctx({ blocks: [loose], clicked: loose })), { shown: true, enabled: false, reason: 'nothing-on-film' });
});

test('the menu row and the disc sector run the same function (A1: one command, two views)', () => {
  const log: string[] = [];
  const cmds = clipCommands(deps(log));
  const duplicate = cmds.find((cmd) => cmd.id === 'duplicate')!;
  const remove = cmds.find((cmd) => cmd.id === 'remove')!;
  const picture = cmds.find((cmd) => cmd.id === 'picture')!;

  const row = toMenuEntry(duplicate, ctx(), { label: '创建副本' });
  assert.equal(row.id, 'duplicate');
  assert.equal(row.disabled, false);
  row.onSelect();
  duplicate.run(ctx());
  assert.deepEqual(log, ['duplicate:c1', 'duplicate:c1'], 'the menu row and the sector are the same call');

  /* delete drops what is not on the film, exactly as `magnetRemove(picked.filter(b => b.loc))` does */
  log.length = 0;
  const mixed = ctx({ blocks: [clip(), clip({ id: 'b2', clipId: 'c2', loc: undefined })] });
  remove.run(mixed);
  assert.deepEqual(log, ['remove:c1']);

  /* the picture sector is a jump, and disabled rows do not run */
  log.length = 0;
  picture.run(ctx({ clicked: clip({ id: 'b9' }) }));
  assert.deepEqual(log, ['picture:b9']);
  const off = toMenuEntry(picture, ctx({ locked: true }), { label: '画面设置', hint: '轨道已锁定' });
  assert.equal(off.disabled, true);
  assert.equal(off.hint, '轨道已锁定');
});

test('a clip with no sound has no subtitle sector to press (it is greyed, and says why)', () => {
  const cmds = clipCommands(deps([]));
  const subtitle = cmds.find((cmd) => cmd.id === 'subtitle')!;
  const mute = clip({ kind: 'video', ownAudio: false });
  assert.deepEqual(subtitle.state(ctx({ blocks: [mute], clicked: mute })), { shown: true, enabled: false, reason: 'no-audio' });
});

test('the subtitle sector makes a transcript, waits while another clip is transcribed, and calls off its own', () => {
  const log: string[] = [];
  const cmds = clipCommands(deps(log));
  const subtitle = cmds.find((cmd) => cmd.id === 'subtitle')!;
  subtitle.run(ctx());
  assert.deepEqual(log, ['subtitle:b1'], 'the sector transcribes the clip it is over');
  /* its own run: the sector is the way to stop it */
  const running = ctx({ transcribing: true });
  assert.equal(subtitle.state(running).enabled, true);
  log.length = 0;
  subtitle.run(running);
  assert.deepEqual(log, ['cancel']);
  /* another clip runs: this disc waits, with the reason */
  assert.deepEqual(subtitle.state(ctx({ subtitleBusy: true })), { shown: true, enabled: false, reason: 'transcribing' });
});

test('panel commands: the value the panel shows, and one write per commit', () => {
  const log: string[] = [];
  const cmds = clipCommands(deps(log));
  const speed = cmds.find((cmd) => cmd.id === 'speed')!;
  const volume = cmds.find((cmd) => cmd.id === 'volume')!;

  assert.equal(speed.value!(ctx()), 1);
  speed.commit!(ctx(), 2);
  speed.run(ctx());
  assert.deepEqual(log, ['setSpeed:2:1', 'speed'], 'the panel writes the speed; the sector click turns the handles on');

  volume.commit!(ctx(), 0.5);
  assert.equal(log.at(-1), 'setVolume:0.5:1');
});

test('the speed slider is logarithmic and round-trips', () => {
  assert.equal(SPEED_SLIDER_MIN, 0.1);
  assert.equal(SPEED_SLIDER_MAX, 100);
  assert.ok(Math.abs(speedAtSlider(0) - 0.1) < 1e-9);
  assert.ok(Math.abs(speedAtSlider(1) - 100) < 1e-9);
  assert.ok(Math.abs(speedAtSlider(1 / 3) - 1) < 0.01, '1× sits a third along');
  for (const t of [0, 0.1, 0.25, 1 / 3, 0.5, 0.75, 1]) {
    assert.ok(Math.abs(sliderAtSpeed(speedAtSlider(t)) - t) < 1e-9, `round trip at ${t}`);
  }
  assert.equal(sliderAtSpeed(0), 0, 'silence clamps to the start rather than -Infinity');
  assert.equal(sliderAtSpeed(1e6), 1, 'and a wild value to the end');
});
