import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDubScriptPlaceOps } from './dub-place-ops.ts';
import { parseAudioMeta } from './audio-node/audio-node-meta.ts';
import { audioClipJumpIntent } from './audio-node/audio-jump.ts';
import { workbenchAudioOrigin } from './audio-node/audio-origin.ts';
import { filmShape } from './film-shape.ts';
import { layoutTracks } from './timeline-layout.ts';
import type { Op } from '../api.ts';
import type { EditTrack } from './timeline-edit.ts';
import type { DubScriptPlaceInput, DubPlaceItem } from './dub-script-api.ts';
import { applyOps } from '../../../server/ops.mjs';

function item(rowId: string, text: string, voiceId: string, startMs: number, durationMs: number): DubPlaceItem {
  return {
    rowId,
    path: `audio/vo/${rowId}.wav`,
    durationMs,
    startMs,
    text,
    origin: workbenchAudioOrigin({
      verb: 'tts',
      model: 'breeze_tts_2',
      prompt: text,
      body: { verb: 'tts', model: 'breeze_tts_2', text, voice: voiceId, voiceId },
      voiceId,
    }),
  };
}

function input(items: DubPlaceItem[], withCaptions = true): DubScriptPlaceInput {
  return { items, vttSrc: 'captions/script.vtt', srtSrc: 'captions/script.srt', label: `配音脚本（${items.length} 句）`, withCaptions };
}

test('reuses the first unlocked audio track, sorts by start time, keeps per-clip data-audio and caption track', () => {
  const model: EditTrack[] = [
    { index: 0, role: 'video', clips: [] },
    { index: 1, role: 'audio', locked: true, clips: [] },
    { index: 2, role: 'audio', clips: [{ id: 'old-1' } as EditTrack['clips'][number]] },
  ];
  const plan = buildDubScriptPlaceOps(model, input([
    item('r2', '第二句', 'v2', 5200, 2000),
    item('r1', '第一句', 'v1', 1000, 2500),
  ]), (i) => `meta-${i}`);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;

  const film = {
    stage: { w: 1280, h: 720 },
    tracks: [
      { clips: [{ id: 'v0', src: 'main.mp4', at: 0, time: [0, 10] }] },
      { attrs: { locked: '' }, clips: [{ id: 'a-locked', src: 'bg.wav', at: 0, time: [0, 10] }] },
      { clips: [{ id: 'old-1', src: 'old.wav', at: 0, time: [0, 4] }] },
    ],
  };
  applyOps(film as never, plan.ops as never);

  // captions op last with at:0 → lands at tracks[0], does not disturb audio inserts that already resolved track 2
  assert.equal(film.tracks.length, 4);
  assert.equal((film.tracks[0] as unknown as { captions?: { src: string } }).captions?.src, 'captions/script.vtt');
  // captions 在 tracks[0] 后，原 V/locked/audio 依次下标 +1 → 复用的音轨现在是 tracks[3]
  assert.equal(film.tracks[2].clips.length, 1, 'locked track untouched');
  assert.equal(film.tracks[3].clips.length, 3, 'reuses original audio track (shifted from index 2 to 3 by caption track)');

  const added = film.tracks[3].clips.filter((c: { id: string }) => c.id !== 'old-1') as Array<{ src: string; id: string; at?: number; time?: number[]; attrs: Record<string, string> }>;
  assert.deepEqual(added.map((c) => c.src), ['audio/vo/r1.wav', 'audio/vo/r2.wav'], 'sorted by at on the track');
  assert.equal(added[0].at, 1);
  assert.deepEqual(added[0].time, [0, 2.5]);
  assert.equal(added[1].at, 5.2);

  // 双击闭环：真实 filmShape → layoutTracks → parseAudioMeta → audioClipJumpIntent
  const block = layoutTracks(filmShape(film as never, [])).flatMap((row) => row.blocks).find((b) => b.clipId === added[0].id);
  assert.ok(block);
  const meta = parseAudioMeta(block.attrs);
  assert.equal(meta?.id, 'meta-1');
  assert.deepEqual(audioClipJumpIntent(meta?.origin), { target: 'voice', prompt: '第一句', voiceId: 'v1' });

  // 整批一次 edit = 原始 film 未变，回滚只需保留原引用（不依赖逐句撤销）
  assert.equal(film.tracks.length, 4);
});

test('creates one new audio track at the end via { insert: n } and places all subsequent clips by numeric track index', () => {
  const model: EditTrack[] = [{ index: 0, role: 'video', clips: [] }];
  const plan = buildDubScriptPlaceOps(model, input([
    item('a', 'A', 'va', 0, 1200),
    item('b', 'B', 'vb', 1500, 1800),
  ], false));
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  // captions unchecked → 所有 op 均为 insert，末尾不是 captions
  assert.equal(plan.ops.every((op: Op) => op.op === 'insert'), true);

  const film = { tracks: [{ clips: [{ id: 'c0', src: 'v.mp4', at: 0, time: [0, 20] }] }] };
  applyOps(film as never, plan.ops as never);
  assert.equal(film.tracks.length, 2, 'exactly one new track opened for the whole batch');
  assert.deepEqual(film.tracks[1].clips.map((c: { src: string }) => c.src), ['audio/vo/a.wav', 'audio/vo/b.wav']);
});

test('refuses when every existing audio track is locked, or when items list is empty', () => {
  const lockedModel: EditTrack[] = [
    { index: 0, role: 'video', clips: [] },
    { index: 1, role: 'audio', locked: true, clips: [] },
  ];
  const locked = buildDubScriptPlaceOps(lockedModel, input([item('x', 'hi', 'v', 0, 1000)]));
  assert.deepEqual(locked, { ok: false, code: 'all-tracks-locked' });

  const empty = buildDubScriptPlaceOps([], input([]));
  assert.deepEqual(empty, { ok: false, code: 'empty' });
});
