import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../server/ops.mjs';
import { autoCrossfadeFades, clampCrossfadeMs, CROSSFADE_MAX_MS } from '../../../../src/film-doc.mjs';
import { layoutTracks, type TimelineFilm } from './timeline-layout.ts';
import { stackShiftMs } from './crossfade-place.ts';
import {
  linkedIds,
  planDetachAudio,
  planMove,
  soundTrackFor,
  type EditClip,
  type EditModel,
  type EditPlan,
  type EditTrack,
} from './timeline-edit.ts';
import type { Clip, Op } from '../api.ts';

/*
 * 《时间线交互整改任务执行书》阶段 A 回归基线（SPEC：docs/HHAIStudio_时间线交互整改任务执行书.md）。
 *
 * 这里锁的是"完整用户结果"（执行书 §2.5、§10），不是操作是否生成：
 *   · 同轨重叠必须保持同轨、同一水平行，并走 film-doc.autoCrossfadeFades 的真实交叉淡化；
 *   · 主轨磁吸不得把普通重叠落位变成插入/闭合/推轨（§4.1、§6.2.4）；
 *   · film.html <section> 数与时间线轨道身份必须一致（CF-04）；
 *   · 音视频 data-link 组同步移动，分离音频允许在 A1 裸重叠（§7.6）。
 *
 * 每个用例把全部验收条件收集成 issues 一次性断言：失败信息即"当前实测行为"，
 * 供阶段 B/C/D 的工程师按条件逐条对表，而不是只看到第一条失败。
 */

/** 收集一个用例的全部未满足条件；测试末尾统一断言，失败信息列出每一条实测偏差。 */
function verdict(issues: string[]): void {
  assert.equal(issues.length, 0, issues.length ? `未满足的验收条件：\n  - ${issues.join('\n  - ')}` : '');
}
function ok(issues: string[], cond: boolean, msg: string): void {
  if (!cond) issues.push(msg);
}

type Spec = [id: string, startS: number, endS: number, more?: Partial<EditClip>];
const clip = ([id, s, e, more]: Spec): EditClip => ({
  id, startMs: s * 1000, endMs: e * 1000, inMs: 0, speed: 1, sourceMs: 600_000, ...more,
});
const model = (...tracks: (Spec[] | { role?: EditTrack['role']; clips: Spec[] })[]): EditTrack[] => tracks.map((t, index) => (
  Array.isArray(t)
    ? { index, clips: t.map(clip) }
    : { index, clips: t.clips.map(clip), ...(t.role ? { role: t.role } : {}) }
));

type FilmClip = { id: string; src: string; at?: number; time?: number[]; sound?: boolean; speed?: number; volume?: number; attrs?: Record<string, string> };
type FilmValue = { tracks: { clips: FilmClip[] }[] };

/** film.html 的值：音频轨的片段带 sound:true，链接写 attrs['data-link']，音量按 volumes 表写。 */
function filmOf(m: EditModel, volumes: Readonly<Record<string, number>> = {}): FilmValue {
  return {
    tracks: m.map((t) => ({
      clips: t.clips.map((c) => ({
        id: c.id,
        src: `${c.id}.mp4`,
        ...(t.role === 'audio' ? { sound: true } : {}),
        ...(c.startMs ? { at: c.startMs / 1000 } : {}),
        time: [c.inMs / 1000, (c.inMs + (c.endMs - c.startMs) * c.speed) / 1000],
        ...(c.link ? { attrs: { 'data-link': c.link } } : {}),
        ...(volumes[c.id] != null ? { volume: volumes[c.id] } : {}),
      })),
    })),
  };
}

const sec = (n: number) => Math.round(n * 1000) / 1000;
/** 计划写回 film.html 后的每个轨：[id, 起点, 终点]（秒），按播放顺序。空计划（无任何写入）即 film 原样。 */
function after(m: EditModel, plan: { ops: Op[] }): [string, number, number][][] {
  return filmAfter(m, plan.ops).map((t) => t
    .map((c): [string, number, number] => {
      const at = c.at ?? 0;
      const [from = 0, to = 0] = c.time ?? [];
      return [c.id, sec(at), sec(at + (to - from) / (c.speed ?? 1))];
    })
    .sort((a, b) => a[1] - b[1]));
}
/** 计划写回后的 film.html 值（ops 为空 = 这次拖动什么都没写）。 */
function filmAfter(m: EditModel, ops: Op[], volumes: Readonly<Record<string, number>> = {}): FilmClip[][] {
  const film = ops.length ? applyOps(filmOf(m, volumes) as never, ops as never) as unknown as FilmValue : filmOf(m, volumes);
  return film.tracks.map((t) => t.clips);
}

/** 计划里是否把任何片段送去了新轨（film.html 要开 <section>）或写了插入类操作。 */
function opensTrack(plan: EditPlan): string {
  const reasons: string[] = [];
  for (const op of plan.ops) {
    if (op.op === 'insert' && op.track != null && typeof op.track === 'object') reasons.push(`insert 到新轨 {insert:${op.track.insert}}`);
    if (op.op === 'props') {
      for (const e of op.edits) {
        if (e.prop === 'track' && e.value != null && typeof e.value === 'object') reasons.push(`${e.clip} 的 track 改到新轨 {insert:${(e.value as { insert: number }).insert}}`);
      }
    }
  }
  for (const [id, placed] of plan.placed) {
    if (placed && typeof placed.track === 'object') reasons.push(`${id} 落到新轨 {insert:${placed.track.insert}}`);
  }
  return reasons.join('；');
}

/** 同轨裸重叠的真实淡化（播放/渲染同源）：一对 [淡入, 淡出]。 */
function autoFades(track: [string, number, number][]): ([number, number] | null)[] {
  return autoCrossfadeFades(track.map(([id, s, e]) => ({ at: s, end: e, ...(id ? {} : {}) })));
}

/* ══ CF-01：普通轨道、磁吸关闭（§10.1）══ */

test('CF-01 磁吸关闭：B 左移压住 A 尾部 → 同轨重叠 + 自动交叉淡化，不新增轨道', () => {
  const m = model([['a', 0, 5], ['b', 5, 10]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -1000, pointerMs: 4500, mode: 'place', magnet: false, linkage: false });
  assert.ok(plan, 'planMove 给出计划');
  const tracks = after(m, plan);
  const issues: string[] = [];
  ok(issues, tracks.length === 1, `film.html <section> 数不变（期望 1，实测 ${tracks.length}）`);
  ok(issues, JSON.stringify(tracks[0]) === '[["a",0,5],["b",4,9]]',
    `A、B 位置与所在轨不变，B 起点为 4 秒（期望 [["a",0,5],["b",4,9]]，实测 ${JSON.stringify(tracks[0])}）`);
  const dest = plan.placed.get('b');
  ok(issues, !!dest && typeof dest.track === 'number', `B 不换轨（placed.track 实测 ${JSON.stringify(dest?.track)}）`);
  ok(issues, !opensTrack(plan), `不生成插入或新轨操作（实测：${opensTrack(plan) || '无'}）`);
  const overlaps = tracks[0]!.length === 2 && tracks[0]![0]![2] > tracks[0]![1]![1];
  ok(issues, overlaps, '4–5 秒形成 1 秒同轨重叠');
  if (overlaps) {
    const fades = autoFades(tracks[0]!);
    ok(issues, JSON.stringify(fades) === '[[0,1],[1,0]]',
      `自动出现两侧淡化曲线（前段淡出 1s、后段淡入 1s，实测 ${JSON.stringify(fades)}）`);
  }
  const fadeProps = plan.ops.flatMap((op) => (op.op === 'props' ? op.edits : [])).filter((e) => e.prop === 'fade');
  ok(issues, fadeProps.length === 0, `不写硬叠 fade [0,0]（实测 ${JSON.stringify(fadeProps)}）`);
  verdict(issues);
});

/* ══ CF-02：V1 主轨磁吸开启（§10.1、§6.2.4：明确的同轨重叠仍优先 place + crossfade）══ */

test('CF-02 V1 主轨磁吸开启：同轨重叠仍 place+crossfade，不插入、不闭合空隙、不推后续素材', () => {
  const m = model([['a', 0, 5], ['b', 5, 10], ['c', 10, 15]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -1000, pointerMs: 4500, mode: 'place', magnet: true, linkage: false });
  assert.ok(plan, 'planMove 给出计划');
  const tracks = after(m, plan);
  const issues: string[] = [];
  ok(issues, tracks.length === 1, `film.html <section> 数不变（期望 1，实测 ${tracks.length}）`);
  const b = tracks[0]?.find(([id]) => id === 'b');
  ok(issues, !!b && b[1] === 4, `B 起点为 4 秒（期望 4，实测 ${b?.[1]}）`);
  const a = tracks[0]?.find(([id]) => id === 'a');
  const c = tracks[0]?.find(([id]) => id === 'c');
  ok(issues, !!a && a[1] === 0 && a[2] === 5, `A 不被插入/重排（期望 [0,5]，实测 ${JSON.stringify(a)}）`);
  ok(issues, !!c && c[1] === 10 && c[2] === 15, `后续无关素材 C 不被推动（期望 [10,15]，实测 ${JSON.stringify(c)}）`);
  ok(issues, !opensTrack(plan), `不进入主轨插入、不开新轨（实测：${opensTrack(plan) || '无'}）`);
  ok(issues, plan.shortMs === 0, `本次移动不执行 closing/ripple（shortMs 期望 0，实测 ${plan.shortMs}）`);
  const bPlaced = plan.placed.get('b');
  ok(issues, !!b && !!bPlaced && bPlaced.startMs / 1000 === b[1],
    `预览与松手提交一致：placed 表达 B 的落点（实测 placed ${bPlaced ? `${bPlaced.startMs / 1000}s` : '无记录'}，写回后 ${b?.[1]}s）`);
  ok(issues, plan.ops.length > 0, `计划有实际写入（实测 ops ${plan.ops.length} 条${plan.ops.length ? '' : '——重叠拖动被磁吸吞成 no-op'}）`);
  if (b && b[1] === 4) {
    const fades = autoFades(tracks[0]!);
    /* 三个片段：A 淡出 1s、B 淡入 1s，C（10–15s，不重叠）不动 → 第三项 null */
    ok(issues, JSON.stringify(fades) === '[[0,1],[1,0],null]', `磁吸开启仍自动交叉淡化（实测 ${JSON.stringify(fades)}）`);
  }
  verdict(issues);
});

/* ══ CF-02b（QA 追加）：指针在前段 A 的前半段时，磁吸插入判定不得把 A 向右推 ══ */

test('CF-02b 指针在 A 前半段：尾部重叠落位仍由真实落点决定，A 不被推向右、B 不被插到 A 头部', () => {
  /* B 左移 1s 压住 A 尾部（落点 4–9s），但手停在 A 的前半段（1.5s）——旧磁吸插入语义会把 B 插到 A 头部（0s）并把 A 整段右推 */
  const m = model([['a', 0, 5], ['b', 5, 10], ['c', 10, 15]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -1000, pointerMs: 1500, mode: 'place', magnet: true, linkage: false });
  assert.ok(plan, 'planMove 给出计划');
  const tracks = after(m, plan);
  const issues: string[] = [];
  ok(issues, JSON.stringify(tracks[0]) === '[["a",0,5],["b",4,9],["c",10,15]]',
    `落位按真实落点（期望 [["a",0,5],["b",4,9],["c",10,15]]，实测 ${JSON.stringify(tracks[0])}）`);
  ok(issues, plan.shortMs === 0, `不执行 closing/ripple（shortMs 期望 0，实测 ${plan.shortMs}）`);
  ok(issues, !opensTrack(plan), `不插入、不换轨、不开新轨（实测：${opensTrack(plan) || '无'}）`);
  if (tracks[0]?.[1]?.[1] === 4) {
    const fades = autoFades(tracks[0]!);
    ok(issues, JSON.stringify(fades) === '[[0,1],[1,0],null]', `仍是同轨自动交叉淡化（实测 ${JSON.stringify(fades)}）`);
  }
  verdict(issues);
});

/* ══ CF-02c（返工·修复 2）：起点对齐且更长不是尾压裸重叠 —— 磁吸按插入/重排走 ══ */

test('CF-02c 起点对齐且更长不是尾压裸重叠：B 从 A 起点插入、A 被右推、无淡化；头压进 A 尾仍是交叉淡化', () => {
  /* B（8–15s，7s 长）落到 A（0–5s）的起点 0s：不存在「头压尾」的几何 —— 用户意图是从这一点起替换，
     按磁吸插入重排，A 整段右推（拍板：起点对齐且更长 = 重排/插入） */
  const m = model([['a', 0, 5], ['b', 8, 15]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -8000, pointerMs: 1000, mode: 'place', magnet: true, linkage: false });
  assert.ok(plan, 'planMove 给出计划');
  const tracks = after(m, plan);
  const issues: string[] = [];
  const a = tracks[0]?.find(([id]) => id === 'a');
  const b = tracks[0]?.find(([id]) => id === 'b');
  ok(issues, tracks.length === 1, `不开新轨（实测 ${tracks.length} 轨）`);
  ok(issues, !!b && b[1] === 0 && b[2] === 7, `B 插到 A 的起点 0s（期望 [0,7]，实测 ${JSON.stringify(b)}）`);
  ok(issues, !!a && a[1] === 7 && a[2] === 12, `A 被整段右推到 7–12s（实测 ${JSON.stringify(a)}）`);
  const fades = autoFades(tracks[0]!);
  ok(issues, fades.every((f) => f === null), `起点对齐无重叠 → 无自动淡化（实测 ${JSON.stringify(fades)}）`);
  verdict(issues);
  /* 对照：B 的头压进 A 的尾（4 > 0+1）仍是尾压裸重叠 → place + 交叉淡化，A 不动（CF-01/02 的几何） */
  const tail = planMove(model([['a', 0, 5], ['b', 5, 10]]), { ids: ['b'], deltaMs: -1000, pointerMs: 4500, mode: 'place', magnet: true, linkage: false });
  assert.ok(tail, 'planMove 给出计划');
  const tailTracks = after(model([['a', 0, 5], ['b', 5, 10]]), tail);
  assert.deepEqual(tailTracks[0], [['a', 0, 5], ['b', 4, 9]], `对照几何仍按尾压落位（实测 ${JSON.stringify(tailTracks[0])}）`);
  assert.deepEqual(autoFades(tailTracks[0]!), [[0, 1], [1, 0]], '对照几何仍自动交叉淡化');
});

/* ══ CF-04：布局与真实轨道一致（§10.1：不得只看截图，必须同时检查文档模型）══ */

const trackRef = (index: number, kind: string) => ({ index, name: kind, kind });
const videoSpan = (id: string, clip: number, startMs: number, durMs: number, inMs = 0) => ({
  key: `film.html#1.${clip}`, src: `assets/footage/${id}.mp4`, startMs, durMs, inMs, sourceDurMs: 600_000,
  loc: `film.html#1.${clip}`, track: trackRef(1, 'video'), clipId: id,
});
const soundSpan = (id: string, clip: number, startMs: number, durMs: number) => ({
  key: `film.html#0.${clip}`, kind: 'voice' as const, src: `assets/footage/${id}.mp4`, startMs, durMs,
  loc: `film.html#0.${clip}`, track: trackRef(0, 'sound'), clipId: id,
});

test('CF-04 布局与真实轨道一致：交叉淡化对子同一显示行，仍显示 V1/A1，无虚假 V2/A2 行', () => {
  /* film.html 只有两轨（A1 上、V1 下），V1 与 A1 各有一对 4–5s 交叉淡化（§10.4 的终态） */
  const doc = {
    stage: { w: 1920, h: 1080 },
    tracks: [
      { kind: 'sound', clips: [
        { src: 'assets/footage/a.mp4', id: 'aS', sound: true, at: 0, time: [0, 5] },
        { src: 'assets/footage/b.mp4', id: 'bS', sound: true, at: 4, time: [0, 5] },
      ] },
      { kind: 'video', clips: [
        { src: 'assets/footage/a.mp4', id: 'a', at: 0, time: [0, 5] },
        { src: 'assets/footage/b.mp4', id: 'b', at: 4, time: [0, 5] },
      ] },
    ],
  };
  const film: TimelineFilm = {
    scenes: [], captions: [], doc,
    sounds: [soundSpan('aS', 0, 0, 5000), soundSpan('bS', 1, 4000, 5000)],
    videos: [videoSpan('a', 0, 0, 5000), videoSpan('b', 1, 4000, 5000)],
  };
  const rows = layoutTracks(film);
  const issues: string[] = [];
  const shape = rows.map((r) => `${r.lane}(docIndex=${r.docIndex},badge=${r.badge ?? '-'}:[${r.blocks.map((b) => b.clipId).join(',')}]）`).join(' / ');
  ok(issues, rows.length === 2, `film.html 两条轨只画两行，无虚假 V2/A2 行（期望 2 行，实测 ${rows.length} 行：${shape}）`);
  const videoRows = rows.filter((r) => r.role !== 'audio');
  const audioRows = rows.filter((r) => r.role === 'audio');
  ok(issues, videoRows.length === 1 && audioRows.length === 1,
    `交叉淡化对子各占一个显示行（视频行 ${videoRows.length} 个、音频行 ${audioRows.length} 个）`);
  if (videoRows.length === 1 && audioRows.length === 1) {
    const [v, s] = [videoRows[0]!, audioRows[0]!];
    ok(issues, v.docIndex === 1 && s.docIndex === 0, `显示行钉在真实 film.html 轨上（V 行 docIndex 期望 1 实测 ${v.docIndex}，A 行期望 0 实测 ${s.docIndex}）`);
    ok(issues, v.badge === 'V1', `视频行仍显示原编号 V1（实测 ${v.badge}）`);
    ok(issues, s.badge === 'A1', `音频行仍显示原编号 A1（实测 ${s.badge}）`);
    ok(issues, v.lane === 'doc-1' && s.lane === 'doc-0',
      `行名不得用追加数字暗示新轨（实测 ${v.lane} / ${s.lane}）`);
    ok(issues, JSON.stringify(v.blocks.map((b) => b.clipId)) === '["a","b"]',
      `V1 一行内画出整对交叉淡化（实测 [${v.blocks.map((b) => b.clipId).join(',')}]）`);
    ok(issues, JSON.stringify(s.blocks.map((b) => b.clipId)) === '["aS","bS"]',
      `A1 一行内画出整对交叉淡化（实测 [${s.blocks.map((b) => b.clipId).join(',')}]）`);
  }
  ok(issues, new Set(rows.map((r) => r.docIndex)).size === doc.tracks.length,
    `film.html 轨道数（${doc.tracks.length}）与时间线轨道身份数一致（实测 ${new Set(rows.map((r) => r.docIndex)).size}）`);
  verdict(issues);
});

/* ══ §10.4 联合端到端（数据层）：链接组整体左移 4s，V1+A1 同轨交叉淡化，film.html 不新增轨道 ══ */

test('联合端到端 §10.4：视频 B 与链接音频 B 同移到 4s，V1/A1 不变且都出现交叉淡化，一次撤销批次', () => {
  /* 已默认分离的状态（阶段 D 之后的数据）：视频静音，各自 data-link。
     Studio 的轨道顺序（settleTracks，V 在上 A 在下）：画面轨在前、声音轨在后 —— 2026-12-29 轨道归一化后改了夹具顺序。 */
  const m: EditModel = model(
    [['a', 0, 5, { link: 'link-a' }], ['b', 5, 10, { link: 'link-b' }]],
    { role: 'audio', clips: [['aS', 0, 5, { link: 'link-a' }], ['bS', 5, 10, { link: 'link-b' }]] },
  );
  const ids = linkedIds(m, ['b']);
  const plan = planMove(m, { ids, deltaMs: -1000, pointerMs: 4500, mode: 'place', magnet: true, linkage: false });
  assert.ok(plan, 'planMove 给出计划');
  assert.deepEqual(ids, ['b', 'bS'], '拖视频 B 时链接组扩展出音频 B');
  const tracks = after(m, plan);
  const issues: string[] = [];
  const shape = tracks.map((t, i) => `轨${i}：${JSON.stringify(t)}`).join(' / ');
  const b = tracks[0]?.find(([id]) => id === 'b');
  const bS = tracks[1]?.find(([id]) => id === 'bS');
  const a = tracks[0]?.find(([id]) => id === 'a');
  const aS = tracks[1]?.find(([id]) => id === 'aS');
  ok(issues, !!b && b[1] === 4, `1. 视频 B 移动到 4 秒（实测 ${JSON.stringify(b)}）`);
  ok(issues, !!bS && bS[1] === 4, `1. 音频 B 应用相同增量移到 4 秒（实测 ${JSON.stringify(bS)}）`);
  ok(issues, !!a && a[2] === 5 && !!aS && aS[2] === 5, `2. A 与音频 A 不动（实测 ${JSON.stringify(a)} / ${JSON.stringify(aS)}）`);
  ok(issues, !!b && b[2] === 9, `2. 视频 B 仍在 V1 且时长/源入点不变（期望 [4,9]，实测 ${JSON.stringify(b)}）`);
  ok(issues, tracks.length === 2, `3. film.html 只有原视频轨和原音频轨，无新增 <section>（期望 2 轨，实测 ${tracks.length} 轨：${shape}）`);
  ok(issues, !opensTrack(plan), `3./4. 不插入、不换轨、不开新轨（实测：${opensTrack(plan) || '无'}）`);
  ok(issues, tracks[0]?.some(([id]) => id === 'b') === true && tracks[1]?.some(([id]) => id === 'bS') === true,
    `4. 音频 B 仍在 A1，没有被分到 A2（实测轨归属：${shape}）`);
  if (b && b[1] === 4 && bS && bS[1] === 4) {
    const vFades = autoFades(tracks[0]!);
    const sFades = autoFades(tracks[1]!);
    ok(issues, JSON.stringify(vFades) === '[[0,1],[1,0]]', `5. V1 在 4–5 秒出现交叉淡化（实测 ${JSON.stringify(vFades)}）`);
    ok(issues, JSON.stringify(sFades) === '[[0,1],[1,0]]', `5. A1 在 4–5 秒出现相同时间的交叉淡化（实测 ${JSON.stringify(sFades)}）`);
  }
  const fadeProps = plan.ops.flatMap((op) => (op.op === 'props' ? op.edits : [])).filter((e) => e.prop === 'fade');
  ok(issues, fadeProps.length === 0, `5. 不写硬叠 fade [0,0]（实测 ${JSON.stringify(fadeProps)}）`);
  ok(issues, plan.ops.length === 1 && plan.ops[0]!.op === 'props',
    `8. 一次操作只生成一个历史步骤（一个 props 批次，实测 ops：${plan.ops.length ? plan.ops.map((op) => op.op).join(',') : '无任何写入——整个拖动被吞掉'}）`);
  const film = filmAfter(m, plan.ops, { a: 0, b: 0 });
  const vols = film.flat().filter((c) => ['a', 'b'].includes(c.id)).map((c) => [c.id, c.volume]);
  ok(issues, JSON.stringify(vols) === '[["a",0],["b",0]]', `6. 视频原声保持静音（无双重原声的数据前提，实测 ${JSON.stringify(vols)}）`);
  const bPlaced = plan.placed.get('b');
  const bSPlaced = plan.placed.get('bS');
  ok(issues, !!b && !!bPlaced && bPlaced.startMs / 1000 === b[1], `预览与提交一致：视频 B（placed ${bPlaced ? bPlaced.startMs / 1000 : '?'}s / 写回 ${b?.[1]}s）`);
  ok(issues, !!bS && !!bSPlaced && bSPlaced.startMs / 1000 === bS[1], `预览与提交一致：音频 B（placed ${bSPlaced ? bSPlaced.startMs / 1000 : '?'}s / 写回 ${bS?.[1]}s）`);
  verdict(issues);
});

/* ══ MAG-01：纯吸附只对齐，不动别人（§10.2）══ */

test('MAG-01 纯吸附：B 对齐 A 尾点，其他素材不动，轨道数不变', () => {
  const m = model([['a', 0, 5], ['b', 6, 11], ['c', 12, 15]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -1000, pointerMs: 5500, mode: 'place', magnet: false, linkage: false });
  assert.ok(plan, 'planMove 给出计划');
  const tracks = after(m, plan);
  const issues: string[] = [];
  ok(issues, tracks.length === 1, `轨道数不变（实测 ${tracks.length}）`);
  ok(issues, JSON.stringify(tracks[0]) === '[["a",0,5],["b",5,10],["c",12,15]]',
    `B 对齐 A 尾点（5s），其余不动（实测 ${JSON.stringify(tracks[0])}）`);
  ok(issues, !opensTrack(plan), `无插入/新轨（实测：${opensTrack(plan) || '无'}）`);
  const fades = autoFades(tracks[0]!);
  ok(issues, fades.every((f) => f === null), `首尾相接不产生淡化（实测 ${JSON.stringify(fades)}）`);
  verdict(issues);
});

/* ══ §5.4.5 / CF-06 边界：200ms 与 10s ══ */

test('边界：重叠不足 200ms 不自动淡化；恰 200ms 淡化；超过 10s 封顶在 10s', () => {
  const issues: string[] = [];
  /* 199ms：一次触碰，不是转场 */
  const short = autoCrossfadeFades([{ at: 0, end: 5 }, { at: 4.801, end: 9.801 }]);
  ok(issues, JSON.stringify(short) === '[null,null]', `重叠 199ms 不自动交叉淡化（实测 ${JSON.stringify(short)}）`);
  /* 恰 200ms：边界上是转场（淡化长度按毫秒对表，避开浮点尾差） */
  const at200 = autoCrossfadeFades([{ at: 0, end: 5 }, { at: 4.8, end: 9.8 }]).map((f) => f && [Math.round(f[0] * 1000), Math.round(f[1] * 1000)]);
  ok(issues, JSON.stringify(at200) === '[[0,200],[200,0]]', `重叠恰 200ms 自动交叉淡化（实测 ${JSON.stringify(at200)}）`);
  /* 12s 重叠：淡在上限 10s，不靠新轨解决 */
  const long = autoCrossfadeFades([{ at: 0, end: 20 }, { at: 8, end: 20 }]);
  ok(issues, JSON.stringify(long) === '[[0,10],[10,0]]', `重叠 12s 的淡化封顶在 10s（实测 ${JSON.stringify(long)}）`);
  ok(issues, CROSSFADE_MAX_MS === 10_000, `自动淡化上限为 10s（CROSSFADE_MAX_MS 实测 ${CROSSFADE_MAX_MS}）`);
  ok(issues, clampCrossfadeMs(10_001) === 10_000 && clampCrossfadeMs(199) === 199,
    `clampCrossfadeMs：上限内原样、超上限夹到 10s（实测 ${clampCrossfadeMs(10_001)}/${clampCrossfadeMs(199)}）`);
  verdict(issues);
});

test('边界：place 模式下超过 10s 的同轨重叠被压回上限，同轨放下，不换轨不拒移', () => {
  const m = model([['a', 0, 30], ['b', 5, 35]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: 5000, pointerMs: 6000, mode: 'place', magnet: false, linkage: false });
  assert.ok(plan, 'planMove 给出计划');
  const tracks = after(m, plan);
  const issues: string[] = [];
  const b = tracks[0]?.find(([id]) => id === 'b');
  ok(issues, tracks.length === 1, `不换轨、不新增 <section>（实测 ${tracks.length} 轨）`);
  ok(issues, !!b && b[1] === 20, `落点右移使重叠恰为上限 10s（B 期望起点 20s，实测 ${b?.[1]}s）`);
  if (b && b[1] === 20) {
    const fades = autoFades(tracks[0]!);
    ok(issues, JSON.stringify(fades) === '[[0,10],[10,0]]', `淡化与重叠同源封顶 10s（实测 ${JSON.stringify(fades)}）`);
  }
  ok(issues, stackShiftMs([{ startMs: 0, endMs: 30_000 }], 10_000, 35_000) === 10_000,
    `stackShiftMs 对 20s 重叠给出 10s 右移（实测 ${stackShiftMs([{ startMs: 0, endMs: 30_000 }], 10_000, 35_000)}）`);
  verdict(issues);
});

/* ══ CF-06：Shift/硬叠路径写显式 fade [0,0]，不误产生自动淡化（§10.1）══ */

test('CF-06 Shift 硬叠：写 fade [0,0]，运行时看到显式 fade 就不再自动交叉淡化', () => {
  const m = model([['a', 0, 5], ['b', 5, 10]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: -1000, pointerMs: 4500, mode: 'place', magnet: false, overlap: true });
  assert.ok(plan, 'planMove 给出计划');
  const tracks = after(m, plan);
  const issues: string[] = [];
  const b = tracks[0]?.find(([id]) => id === 'b');
  ok(issues, tracks.length === 1, `硬叠也在原轨放下，不换轨（实测 ${tracks.length} 轨）`);
  ok(issues, !!b && b[1] === 4, `⇧ 保持用户指定的落点 4s（实测 ${b?.[1]}s）`);
  const fadeProps = plan.ops.flatMap((op) => (op.op === 'props' ? op.edits : [])).filter((e) => e.prop === 'fade');
  ok(issues, JSON.stringify(fadeProps) === '[{"clip":"b","prop":"fade","value":[0,0]}]',
    `硬叠对子写显式 fade [0,0]（实测 ${JSON.stringify(fadeProps)}）`);
  /* 运行时同源规则：显式 [0,0] 把这一对拿出自动淡化 */
  const fades = autoCrossfadeFades([{ at: 0, end: 5 }, { at: 4, end: 9, fade: [0, 0] }]);
  ok(issues, JSON.stringify(fades) === '[null,null]', `硬叠不误产生自动淡化（实测 ${JSON.stringify(fades)}）`);
  verdict(issues);
});

/* ══ AV-01：默认分离生成静音视频 + 链接音频（§10.3）══ */

test('AV-01 默认分离：视频静音并与音频同源同刻链接，落 A1，一个操作批次', () => {
  /* 轨道顺序（settleTracks）：画面轨 V1 在前（0），空的主音轨 A1 在后（1） */
  const m = model([['a', 0, 5]], { role: 'audio', clips: [] });
  const videos: Clip[] = [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 5], speed: 1 }];
  const ops = planDetachAudio(m, videos);
  const issues: string[] = [];
  ok(issues, ops.length >= 1, '生成操作');
  const film = applyOps(filmOf(m) as never, ops as never) as unknown as FilmValue;
  const video = film.tracks[0]?.clips.find((c) => c.id === 'a');
  const sounds = film.tracks[1]?.clips.filter((c) => c.sound) ?? [];
  ok(issues, video?.volume === 0, `视频原声静音（实测 volume=${video?.volume}）`);
  ok(issues, !!video?.attrs?.['data-link'], '视频带 data-link');
  ok(issues, sounds.length === 1, `生成恰好一个音频片段（实测 ${sounds.length}）`);
  const sound = sounds[0];
  ok(issues, !!sound && sound.src === video?.src && sound.sound === true, '音频用同一源文件、sound:true');
  const atOf = (c?: FilmClip) => c?.at ?? 0;
  ok(issues, !!sound && atOf(sound) === atOf(video) && JSON.stringify(sound.time) === JSON.stringify(video?.time),
    `两边 at/time 一致（实测 音频 at=${atOf(sound)} time=${JSON.stringify(sound?.time)}，视频 at=${atOf(video)} time=${JSON.stringify(video?.time)}）`);
  ok(issues, !!sound && sound.attrs?.['data-link'] === video?.attrs?.['data-link'], '二者 data-link 相同');
  const insert = ops.find((op) => op.op === 'insert') as { track: number | { insert: number } } | undefined;
  ok(issues, !!insert && insert.track === 1, `音频落在主音频轨 A1（track 期望 A1 的 1，实测 ${JSON.stringify(insert?.track)}）`);
  verdict(issues);
});

/* ══ AV-06：分离音频同轨重叠（§7.6、§10.3）══ */

test('AV-06 分离音频同轨重叠：两个链接音频都落 A1 并形成交叉淡化，不自动创建 A2', () => {
  /* V1 上两段视频已经交叉淡化（B 在 4–9s），随后对两段视频执行默认分离（画面轨 0 在前，空的主音轨 A1 = 1 在后） */
  const m = model([['a', 0, 5], ['b', 4, 9]], { role: 'audio', clips: [] });
  const videos: Clip[] = [
    { id: 'a', src: 'a.mp4', at: 0, time: [0, 5], speed: 1 },
    { id: 'b', src: 'b.mp4', at: 4, time: [0, 5], speed: 1 },
  ];
  const ops = planDetachAudio(m, videos);
  const issues: string[] = [];
  const film = applyOps(filmOf(m) as never, ops as never) as unknown as FilmValue;
  ok(issues, film.tracks.length === 2, `不自动创建 A2：film.html 仍是两轨（实测 ${film.tracks.length} 轨）`);
  const sounds = film.tracks[1]?.clips.filter((c) => c.sound) ?? [];
  ok(issues, sounds.length === 2, `两个分离音频都在 A1（实测 A1 上 ${sounds.length} 个 sound 片段，各轨：${film.tracks.map((t) => t.clips.filter((c) => c.sound).length).join('/')}）`);
  const inserts = ops.filter((op) => op.op === 'insert') as { track: number | { insert: number } }[];
  ok(issues, inserts.every((op) => op.track === 1),
    `两条 insert 都指向 A1（track 1）（实测 ${JSON.stringify(inserts.map((op) => op.track))}）`);
  if (sounds.length === 2) {
    const [first, second] = [...sounds].sort((x, y) => (x.at ?? 0) - (y.at ?? 0));
    ok(issues, second!.at === 4, `音频 B 与视频 B 同刻落在 4s（实测 at=${second?.at}）`);
    const overlapMs = Math.round(Math.min(first!.at! + 5, second!.at! + 5) * 1000) - Math.round(Math.max(first!.at ?? 0, second!.at ?? 0) * 1000);
    ok(issues, overlapMs === 1000, `音频形成与视频相同的 1s 重叠（实测 ${overlapMs}ms）`);
    const fades = autoFades([['aS', first!.at ?? 0, (first!.at ?? 0) + 5], ['bS', second!.at ?? 0, (second!.at ?? 0) + 5]]);
    ok(issues, JSON.stringify(fades) === '[[0,1],[1,0]]', `A1 复用自动交叉淡化，与视频淡化时长一致（实测 ${JSON.stringify(fades)}）`);
    const links = new Set(sounds.map((c) => c.attrs?.['data-link']));
    ok(issues, links.size === 2, `两个音频各自链接自己的视频（实测 ${links.size} 个不同 link）`);
  }
  const vols = film.tracks.flatMap((t) => t.clips).filter((c) => !c.sound && ['a', 'b'].includes(c.id)).map((c) => c.volume);
  ok(issues, vols.length === 2 && vols.every((v) => v === 0), `两个视频都静音（实测 ${JSON.stringify(vols)}）`);
  verdict(issues);
});

test('AV-06 soundTrackFor：A1 已有音频时，重叠的分离音频仍优先进 A1（允许裸重叠）', () => {
  const m = model({ role: 'audio', clips: [['aS', 0, 5]] }, [['a', 0, 5]]);
  const dest = soundTrackFor(m, { startMs: 4000, endMs: 9000 }, 1);
  const issues: string[] = [];
  ok(issues, dest === 0, `优先进入主音频轨 A1（期望 0，实测 ${JSON.stringify(dest)}）`);
  verdict(issues);
});
