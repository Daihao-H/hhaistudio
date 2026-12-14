/**
 * A file from the media pane put on the timeline without dragging it: its "+" button and Enter, and `,` / `.` from the
 * source viewer (insert / overwrite). The part of the file marked in the source viewer (I and O
 * there), else all of it, as one clip — a video carries its own sound.
 *
 * Where it goes: at the playhead on the targeted track (the track last clicked on the timeline), or without one at
 * the end of the main track (V1) for a picture, of a sound track for a sound (the first with room, else a new one
 * under the others). How, without `,` / `.`: on the main track with the magnet it goes in between at the playhead (as a
 * clip dragged there does); anywhere else it is put down, never cutting what is there — a taken spot is a stack on that
 * same track, which the runtime crossfades when it is a bare overlap. With the automatic crossfade switched off the
 * stack stays and is written as a hard one (`fade [0, 0]`): the clip is not moved to another track either way.
 *
 * The placement itself is lib/timeline/placement's plan (target track, locked refusal, pushes, trims, punches, drop
 * rule); this module only picks which track the person meant, maps a new track to where the document opens it, and
 * hands the plan to placement-ops for the operations film.html takes. The plan's preview travels with the result, so
 * the timeline's band and the write show the same target, mode and number of clips pushed or replaced.
 */
import type { Op } from '../api.ts';
import { assetClipElement, assetClipKindOf, dropDurMsOf, type StageSize } from './asset-timeline.ts';
import type { ResourceDragItem } from './resource-drag';
import { newTrackSide } from './timeline-drag.ts';
import { freshLink, insertPointOn, magnetOn, planRoom, soundTrackFor, type EditMode, type EditModel, type Switches, type TrackDest } from './timeline-edit.ts';
import { snapToFrame } from './timecode.ts';
import { planDrop, planPlacement, TOUCH_MS, type PlacementClip, type PlacementRole, type PlacementTrack } from './timeline/placement.ts';
import { cutsCurvedClip, placementOps, placementPreview, type PlacementPreview } from './timeline/placement-ops.ts';

export type PlaceFile = Pick<ResourceDragItem, 'path' | 'kind' | 'durationMs' | 'endless' | 'reflows' | 'w' | 'h'>;

/** A part of the file, in its own ms (the source viewer's in and out). */
export type SourceRange = { inMs: number; outMs: number };

export interface PlaceSpec extends Partial<Switches> {
  file: PlaceFile;
  range?: SourceRange | null;
  /** The targeted track (film.html index), or null for the role's own default track. */
  target: number | null;
  /** For a sound taken from a picture clip: prefer a free sound track below this film.html track. */
  fromTrack?: number;
  /** Where: the playhead (ms), or `end`, after the last clip of the track it goes on. */
  at: number | 'end';
  /** Insert or overwrite, asked for (the source viewer's keys); `place` for a bare drop; not given, as the switches say. */
  mode?: EditMode | 'place';
  /** A track a drop opens at this film.html index (a release between rows), instead of landing on `target`. */
  openAt?: number | null;
  /** The canvas: a picture of another shape gets a box in its own (asset-timeline assetFitBox). */
  stage?: StageSize | null;
  /** The timeline's "automatic crossfade on drop" switch (lib/timeline-prefs), on unless said off. Off, a stack is
   *  written with an explicit `fade [0, 0]` — it still stays on the track, it just does not fade. */
  autoCrossfade?: boolean;
  /** §7 默认音视频分离（lib/timeline-prefs `detachAudio`）：含音轨的视频放入时间线时拆成静音视频 + 链接音频。 */
  detachAudio?: boolean;
  /** 该视频探测到有音频流；缺省（未探测）不分离——无音轨的视频不得生成空音频（§7.3.5）。 */
  hasAudio?: boolean;
}

export type PlacePlan =
  | { ops: Op[]; track: TrackDest; startMs: number; durMs: number; preview: PlacementPreview }
  | { error: 'not-clip' | 'locked' };

const isSoundTrack = (role: string | undefined) => role === 'audio';

/** The file's name without its extension: the `data-link` stem a detached sound shares with its video. */
function stemOf(src: string): string {
  const name = src.replace(/\\/g, '/').split('/').pop() ?? src;
  return name.replace(/\.[^.]*$/, '') || 'video';
}

/** The clip as film.html takes it: the file, trimmed to the part marked (a still keeps its length). */
function elementOf(file: PlaceFile, range: SourceRange | null | undefined, stage: StageSize | null | undefined): { element: Record<string, unknown>; durMs: number } | null {
  const element = assetClipElement(file, stage);
  if (!element) return null;
  const still = Array.isArray(element.time);
  if (range && range.outMs > range.inMs && !(still && assetClipKindOf(file) === 'video')) {
    return { element: { ...element, time: [Math.round(range.inMs) / 1000, Math.round(range.outMs) / 1000] }, durMs: Math.round(range.outMs) - Math.round(range.inMs) };
  }
  return { element, durMs: dropDurMsOf(file) };
}

/** A clip being put down as a hard stack: the own `overrides` entry gains `fade [0, 0]`, every other key kept. */
function hardStacked(element: Record<string, unknown>): unknown[] {
  const list = Array.isArray(element.overrides) ? element.overrides : [];
  const others = list.filter((entry) => !(entry && typeof entry === 'object' && (entry as { at?: unknown }).at === undefined));
  return [{ fade: [0, 0] }, ...others];
}

/** The track a role's new one opens above / below: the main picture track, or the last sound track. */
function roleAnchor(model: EditModel, role: PlacementRole): number {
  if (role === 'video') {
    const pictures = model.filter((track) => !isSoundTrack(track.role));
    if (pictures.length) return Math.max(...pictures.map((track) => track.index));
    return Math.min(0, ...model.map((track) => track.index));
  }
  const sounds = model.filter((track) => isSoundTrack(track.role));
  if (sounds.length) return Math.max(...sounds.map((track) => track.index));
  return Math.max(-1, ...model.map((track) => track.index));
}

export function placeMedia(model: EditModel, spec: PlaceSpec): PlacePlan {
  const kind = assetClipKindOf(spec.file);
  const made = kind ? elementOf(spec.file, spec.range, spec.stage) : null;
  if (!kind || !made) return { error: 'not-clip' };
  const role: PlacementRole = kind === 'audio' ? 'audio' : 'video';
  const sound = role === 'audio';
  const fits = (trackRole: string | undefined) => (sound ? isSoundTrack(trackRole) : !isSoundTrack(trackRole));
  const targeted = spec.target != null ? model.find((track) => track.index === spec.target) : undefined;
  const endOf = (index: number) => Math.max(0, ...(model.find((track) => track.index === index)?.clips ?? []).map((clip) => clip.endMs));

  /* ── which track the person meant ── */
  /** An existing film.html track, or the index a new one opens at. */
  let trackIndex: number | null = null;
  let opened: number | null = spec.openAt ?? null;
  if (opened == null) {
    if (sound && spec.fromTrack != null) {
      /* a sound taken off a picture: a free sound track below its own first */
      const from = spec.at === 'end' ? 0 : snapToFrame(spec.at);
      const dest = soundTrackFor(model, { startMs: from, endMs: from + made.durMs }, spec.fromTrack);
      if (typeof dest === 'number') trackIndex = dest;
      else opened = dest.insert;
    } else if (targeted && fits(targeted.role)) {
      trackIndex = targeted.index;
    } else if (sound) {
      const allSounds = model.filter((track) => isSoundTrack(track.role));
      const sounds = allSounds.filter((track) => !track.locked);
      /* every sound track locked: never a silent new one (the same rule the plan keeps) */
      if (allSounds.length && !sounds.length) return { error: 'locked' };
      if (spec.at === 'end' && sounds.length) {
        /* at the end of a sound track: the first with any sound, or the first */
        trackIndex = (sounds.find((track) => track.clips.length) ?? sounds[0]!).index;
      } else {
        const from = spec.at === 'end' ? 0 : snapToFrame(spec.at);
        const dest = soundTrackFor(model, { startMs: from, endMs: from + made.durMs }, spec.fromTrack ?? -1);
        if (typeof dest === 'number') trackIndex = dest;
        else opened = dest.insert;
      }
    } else {
      /* the main track: the lowest picture track (V1), film.html's last picture track */
      const pictures = model.filter((track) => !isSoundTrack(track.role));
      const lowest = pictures.at(-1);
      if (lowest) trackIndex = lowest.index;
      else opened = 0;
    }
  }

  /* ── where and how ── */
  let startMs = spec.at === 'end' ? (trackIndex != null ? endOf(trackIndex) : 0) : Math.max(0, snapToFrame(spec.at));
  const switches = { magnet: Boolean(spec.magnet), linkage: Boolean(spec.linkage) };
  /* on the main track with the magnet: in between, where the playhead is (before or after the clip under it).
     §4.1：明确重叠的落位仍是 place（同轨堆叠 + 自动交叉淡化），磁吸的插入只落在空白时间上；
     落点整段盖住/含入某段（重排）、以及起点对齐且更长（无头压尾几何）仍按磁吸插入（timeline-edit tailOverlapOn 同一判定）。 */
  const landsFree = trackIndex == null || !(model.find((track) => track.index === trackIndex)?.clips ?? [])
    .some((c) => c.startMs < startMs + made.durMs - TOUCH_MS && c.endMs > startMs + TOUCH_MS
      && startMs > c.startMs + TOUCH_MS && startMs + made.durMs > c.endMs + TOUCH_MS);
  const mode: EditMode | 'place' = spec.mode ?? (magnetOn(model, trackIndex, switches.magnet) && landsFree ? 'insert' : 'place');
  if (!spec.mode && mode === 'insert' && trackIndex != null) startMs = insertPointOn(model, trackIndex, startMs, startMs);

  /* ── the plan ── */
  const tracks: PlacementTrack[] = model.map((track) => ({
    index: track.index,
    role: isSoundTrack(track.role) ? 'audio' : 'video',
    ...(track.locked ? { locked: true } : {}),
  }));
  /* a new track is not in the model yet: it takes the clip with nothing there to push or cut */
  if (opened != null && !tracks.some((track) => track.index === opened)) tracks.push({ index: opened, role });
  const clips: PlacementClip[] = model.flatMap((track) => track.clips.map((clip) => ({
    id: clip.id,
    track: track.index,
    startMs: clip.startMs,
    endMs: clip.endMs,
    inMs: clip.inMs,
    speed: clip.speed,
    ...(clip.still ? { still: true } : {}),
  })));
  const atMs = Math.round(startMs);
  const durationMs = Math.max(1, made.durMs);
  /* a new track is the target too: it takes the clip with nothing there to push or cut */
  const targetTrack = opened ?? trackIndex;
  /* a bare drop lies over what is on the track (planDrop): the automatic crossfade switch no longer picks the track,
     only whether the overlap is left bare (the runtime fades it) or marked as a hard stack */
  const result = mode === 'place'
    ? planDrop({ tracks, clips, role, atMs, durationMs, targetTrack, allowAutoCrossfade: spec.autoCrossfade !== false })
    : planPlacement({ tracks, clips, role, mode, atMs, durationMs, targetTrack });
  if (!result.ok) return { error: result.reason === 'locked' ? 'locked' : 'not-clip' };
  const plan = result.plan;
  /* the switch off: the clip keeps the track and is born hard-stacked (`fade [0, 0]`, SPEC §overrides) */
  const stacks = typeof plan.track === 'number' && clips.some((clip) => clip.track === plan.track
    && clip.startMs < plan.startMs + plan.durationMs - TOUCH_MS && clip.endMs > plan.startMs + TOUCH_MS);
  let element = spec.autoCrossfade === false && stacks
    ? { ...made.element, overrides: hardStacked(made.element) }
    : made.element;

  /* a new track opens where the document opens one beside the role's own (newTrackSide), not at the plan's placeholder */
  const createdIndex = opened ?? (typeof plan.track === 'object' ? newTrackSide(roleAnchor(model, role), role) : null);
  const track: TrackDest = opened != null ? { insert: opened } : typeof plan.track === 'number' ? plan.track : { insert: createdIndex! };

  /* ── §7 默认音视频分离 ──
     含音轨的视频（hasAudio 是探测结论，未探测不拆，§7.3.5）拆成静音视频 + 链接音频：同一 `data-link`、
     同一 at / time / speed，随本条 placeMedia 的 op 批次一次写入（一个撤销步）。声音轨由 soundTrackFor
     挑——A1 或最近的兼容音轨，允许同轨裸重叠（自动交叉淡化接管，§7.6），无兼容轨才开新轨。 */
  const detach = spec.detachAudio === true && spec.hasAudio === true && role === 'video';
  let soundOp: Op | null = null;
  if (detach) {
    const link = freshLink(model, stemOf(String(element.src ?? spec.file.path)));
    element = {
      ...element,
      volume: 0,
      attrs: { ...((element.attrs as Record<string, unknown> | undefined) ?? {}), 'data-link': link },
    };
    soundOp = {
      op: 'insert',
      clip: {
        src: String(element.src ?? spec.file.path),
        sound: true,
        at: Math.round(plan.startMs) / 1000,
        ...(Array.isArray(element.time) ? { time: element.time as [number, number] } : {}),
        ...(typeof element.speed === 'number' ? { speed: element.speed } : {}),
        attrs: { 'data-link': link },
      },
      track: soundTrackFor(model, { startMs: plan.startMs, endMs: plan.startMs + made.durMs }, typeof track === 'number' ? track : 0),
    };
  }

  /* a clip whose timing is a speed curve or a remap cannot be cut by the scalar plan: the timeline's own room keeps it */
  const base: Op[] = cutsCurvedClip(model, plan) && typeof track === 'number'
    ? [
        { op: 'insert', clip: element as never, at: Math.round(plan.startMs) / 1000, track } as Op,
        ...planRoom(model, [{ track, startMs: plan.startMs, endMs: plan.startMs + made.durMs }], { mode: plan.mode === 'overwrite' ? 'overwrite' : 'insert', ...switches }).ops,
      ]
    : placementOps(plan, element, createdIndex);
  const ops = soundOp ? [...base, soundOp] : base;
  const preview = placementPreview(plan, createdIndex);
  return { ops, track, startMs: plan.startMs, durMs: made.durMs, preview };
}
