/**
 * Edit points as the transition model the rest of M2 speaks (lib/timeline/transition, plan §4.4).
 *
 * film.html has no transition record: a transition is what two clips' fades and places say (lib/transitions). This
 * module reads those back as `Transition`s bound to the clip on each side of the cut, so a transition has an id, a
 * type, an easing, parameters and a length with a bound — one vocabulary for the timeline's marks, the preview and
 * the export mapping.
 *
 * Two sources of transitions are read, and both are migrated without writing the document:
 *   · one the film authored (a fade on each side, a dip, a move; lib/transitions `findTransitions`);
 *   · a bare overlap the runtime fades itself (film-doc `autoCrossfadeFades`): an older film's automatic crossfade,
 *     found from the clips' places alone. Resizing or removing one writes the fades, so it becomes authored.
 *
 * `durationLimits` mirrors what lib/transitions' resize plan can do with the clips at hand (the incoming clip of an
 * overlap never loses its last `REST_MIN_MS`; a dip takes half of each side), so a dragged handle and the write
 * agree. The preview ramps are the fades the runtime applies; the export mapping is ffmpeg's `xfade`/`acrossfade`.
 *
 * Pure: no DOM, no React, no writes.
 */
import { autoCrossfadeFades } from '../../../../../src/film-doc.mjs';
import { easingToCss } from '../animation/easing.ts';
import { LINEAR_EASING } from '../animation/types.ts';
import { CROSSFADE_MIN_MS } from '../crossfade-place.ts';
import { REST_MIN_MS, findTransitions, type ClipFacts, type FactsOf, type FilmTransition, type FoundKind } from '../transitions.ts';
import type { EditClip, EditModel, EditTrack } from '../timeline-edit.ts';
import type { Transition, TransitionType } from './transition.ts';

/** What a found transition is, in the model's words. */
const TYPE_OF: Record<FoundKind, TransitionType> = {
  dissolve: 'dissolve',
  crossfade: 'crossfade',
  'dip-black': 'dip-black',
  'dip-white': 'dip-white',
  move: 'move',
};

/** A transition on an edit point: the model plus what the timeline needs to place it. Its film.html side (the
    `FilmTransition` fields lib/transitions plans with) keeps every existing call working unchanged. */
export interface EditPointTransition extends Transition, FilmTransition {
  /** The cut: the outgoing clip's end, ms (a dip's fade window straddles it). */
  cutMs: number;
  /** The clip whose row draws the mark (the incoming clip's for an overlap, the outgoing one's for a dip). */
  on: string;
  /** Found from a bare overlap the runtime fades: resizing or removing it writes the fades into the film. */
  auto: boolean;
  /** Both sides are pictures (a dip to white's page is neither). */
  picture: boolean;
  /** A one-track transition's rest: the incoming shot carries on against the cut. */
  rest?: string;
  /** The white page under a dip to white. */
  white?: string;
  /** A move's library slug (`motions/move-<slug>`). */
  move?: string;
}

const clipOf = (model: EditModel, id: string): { clip: EditClip; track: EditTrack } | undefined => {
  for (const track of model) {
    const clip = track.clips.find((one) => one.id === id);
    if (clip) return { clip, track };
  }
  return undefined;
};

const lengthOf = (clip: EditClip): number => clip.endMs - clip.startMs;

/** The model for a transition the film authored. */
function authoredOf(tr: FilmTransition, facts: FactsOf): EditPointTransition {
  const type = TYPE_OF[tr.kind];
  return {
    id: tr.key,
    key: tr.key,
    kind: tr.kind,
    a: tr.a,
    b: tr.b,
    leftClipId: tr.a,
    rightClipId: tr.b,
    startMs: tr.startMs,
    endMs: tr.endMs,
    durationMs: Math.max(0, Math.round(tr.endMs - tr.startMs)),
    type,
    easing: LINEAR_EASING,
    params: {
      cutMs: tr.cutMs,
      ...(tr.rest ? { rest: true } : {}),
      ...(tr.white ? { white: true } : {}),
      ...(tr.move ? { move: tr.move } : {}),
    },
    enabled: true,
    cutMs: tr.cutMs,
    on: tr.on,
    auto: false,
    picture: Boolean(facts(tr.a)?.picture),
    ...(tr.rest ? { rest: tr.rest } : {}),
    ...(tr.white ? { white: tr.white } : {}),
    ...(tr.move ? { move: tr.move } : {}),
  };
}

/** One clip's authored state as film-doc reads a bare overlap: a fade written (even 0/0), a cut move, or neither. */
function autoFadeItem(clip: EditClip, facts: FactsOf): { at: number; end: number; fade: [number, number] | null; motion: boolean } {
  const fact: ClipFacts | undefined = facts(clip.id);
  const authored = fact && (fact.hardOverlap || fact.fade[0] > 0 || fact.fade[1] > 0);
  return {
    at: clip.startMs / 1000,
    end: clip.endMs / 1000,
    fade: authored ? [fact!.fade[0] / 1000, fact!.fade[1] / 1000] : null,
    motion: Boolean(fact?.moveIn),
  };
}

/**
 * The transitions an older film has without saying so: bare overlaps the runtime fades (an automatic crossfade). A
 * picture's takes its linked sound's along, as an authored one does; a pair with any authored fade or a cut move is
 * left to the authored reader.
 */
export function autoTransitionsOf(model: EditModel, facts: FactsOf): EditPointTransition[] {
  const out: EditPointTransition[] = [];
  for (const track of model) {
    const clips = [...track.clips].sort((x, y) => x.startMs - y.startMs);
    const items = clips.map((clip) => autoFadeItem(clip, facts));
    const fades = autoCrossfadeFades(items, CROSSFADE_MIN_MS / 1000);
    for (let i = 1; i < clips.length; i++) {
      const incoming = fades[i];
      if (!incoming || !(incoming[0] > 0)) continue;
      const right = clips[i]!;
      /* the nearest clip before it that reaches into it (film-doc's own rule) */
      let at = -1;
      for (let k = i - 1; k >= 0; k--) if (clips[k]!.endMs > right.startMs) { at = k; break; }
      if (at < 0) continue;
      const left = clips[at]!;
      const fr = facts(right.id);
      if (!fr) continue;
      const fl = facts(left.id);
      if (!fl || Boolean(fl.picture) !== Boolean(fr.picture)) continue;
      const durationMs = Math.round(incoming[0] * 1000);
      if (durationMs <= 0) continue;
      out.push({
        id: `auto:${left.id}|${right.id}`,
        key: `auto:${left.id}|${right.id}`,
        kind: fr.picture ? 'dissolve' : 'crossfade',
        a: left.id,
        b: right.id,
        leftClipId: left.id,
        rightClipId: right.id,
        startMs: right.startMs,
        endMs: left.endMs,
        durationMs,
        type: fr.picture ? 'dissolve' : 'crossfade',
        easing: LINEAR_EASING,
        params: { cutMs: left.endMs, auto: true },
        enabled: true,
        cutMs: left.endMs,
        on: right.id,
        auto: true,
        picture: Boolean(fr.picture),
      });
    }
  }
  /* a picture's transition takes the sounds linked to it along: theirs is part of it, not one of its own */
  const linkOf = new Map<string, string | undefined>();
  for (const track of model) for (const clip of track.clips) linkOf.set(clip.id, clip.link);
  const pictures = out.filter((tr) => tr.picture);
  return out.filter((tr) => tr.picture || !pictures.some((one) =>
    linkOf.get(one.leftClipId) && linkOf.get(one.leftClipId) === linkOf.get(tr.leftClipId)
    && linkOf.get(one.rightClipId) && linkOf.get(one.rightClipId) === linkOf.get(tr.rightClipId)));
}

/** Every transition on the timeline: the authored ones, then the automatic crossfades an older film left bare. */
export function transitionsOf(model: EditModel, facts: FactsOf): EditPointTransition[] {
  return [
    ...findTransitions(model, facts).map((tr) => authoredOf(tr, facts)),
    ...autoTransitionsOf(model, facts),
  ];
}

/** How long a transition may be on this cut, as lib/transitions' resize plan can make it (ms). */
export interface TransitionLimits {
  minMs: number;
  maxMs: number;
  leftMs: number;
  rightMs: number;
}

/**
 * The length bound of the cut a transition sits on. A dip takes half of each side, so its whole window is twice the
 * room the shorter side has; an overlap may run over the outgoing clip and all but `REST_MIN_MS` of the incoming one
 * (a one-track transition's rest included), and no further than the room before the incoming clip on its track.
 */
export function durationLimits(model: EditModel, facts: FactsOf, tr: EditPointTransition): TransitionLimits {
  const left = clipOf(model, tr.leftClipId);
  const right = clipOf(model, tr.rightClipId);
  if (!left || !right) return { minMs: 0, maxMs: 0, leftMs: 0, rightMs: 0 };
  const leftMs = lengthOf(left.clip);
  const rightMs = lengthOf(right.clip);
  const fadeIn = facts(left.clip.id)?.fade[0] ?? 0;
  const fadeOut = facts(right.clip.id)?.fade[1] ?? 0;
  const leftRoom = Math.max(0, leftMs - fadeIn);
  if (tr.type === 'dip-black' || tr.type === 'dip-white') {
    return { minMs: 2, maxMs: 2 * Math.max(0, Math.min(leftRoom, rightMs - fadeOut)), leftMs, rightMs };
  }
  if (tr.rest) {
    const rest = clipOf(model, tr.rest);
    const room = rightMs + (rest ? lengthOf(rest.clip) : 0) - REST_MIN_MS;
    return { minMs: 1, maxMs: Math.max(0, Math.min(leftRoom, room)), leftMs, rightMs };
  }
  /* the incoming clip can move earlier only into the gap before it on its own track */
  const before = right.track.clips
    .filter((clip) => clip.id !== right.clip.id && clip.endMs <= right.clip.startMs + 0.5)
    .reduce((end, clip) => Math.max(end, clip.endMs), 0);
  const now = Math.max(0, left.clip.endMs - right.clip.startMs);
  const room = now + Math.max(0, right.clip.startMs - before);
  return { minMs: 1, maxMs: Math.max(0, Math.min(leftRoom, rightMs - fadeOut, room)), leftMs, rightMs };
}

/** A length kept within the cut's bound; 0 when the cut has no room at all. */
export function clampTransitionDuration(limits: TransitionLimits, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0 || limits.maxMs <= 0) return 0;
  return Math.min(limits.maxMs, Math.max(limits.minMs, Math.round(durationMs)));
}

/** One side of a transition's preview: the fade it runs to the stage (or the sound under it). */
export interface PreviewLayer {
  clipId: string;
  side: 'left' | 'right';
  /** Film ms the ramp starts at. */
  startMs: number;
  fadeInMs: number;
  fadeOutMs: number;
}

/** What the runtime draws for a transition: its window and the ramps each side runs. */
export interface TransitionPreview {
  type: TransitionType;
  easing: string;
  startMs: number;
  endMs: number;
  cutMs: number;
  /** The layers bottom-up: the outgoing clip first. */
  layers: PreviewLayer[];
  /** A move's slug, when it has one (its transform is the preset's, not a fade). */
  move?: string;
}

/**
 * The preview of a transition, in the runtime's own terms: a cross dissolve keeps the outgoing picture whole while
 * the incoming one fades in over it (sounds both fade); an audio crossfade fades both; a dip fades out over the
 * first half and in over the second. A move fades no picture, only the sounds going with it.
 */
export function transitionPreview(tr: EditPointTransition): TransitionPreview {
  const durationMs = Math.max(0, Math.round(tr.durationMs));
  const half = Math.round(durationMs / 2);
  const dip = tr.type === 'dip-black' || tr.type === 'dip-white';
  const startMs = tr.cutMs - (dip ? half : durationMs);
  const endMs = tr.cutMs + (dip ? half : 0);
  const left: PreviewLayer = {
    clipId: tr.leftClipId,
    side: 'left',
    startMs,
    fadeInMs: 0,
    fadeOutMs: dip ? half : tr.picture ? 0 : durationMs,
  };
  const right: PreviewLayer = {
    clipId: tr.rightClipId,
    side: 'right',
    startMs: dip ? tr.cutMs : startMs,
    fadeInMs: dip ? half : tr.picture && tr.type === 'move' ? 0 : durationMs,
    fadeOutMs: 0,
  };
  return {
    type: tr.type,
    easing: easingToCss(tr.easing),
    startMs,
    endMs,
    cutMs: tr.cutMs,
    layers: [left, right],
    ...(tr.move ? { move: tr.move } : {}),
  };
}

/** The ffmpeg `xfade` transition a type is: a dissolve and a crossfade both `fade`, a dip its own page. */
const XFADE_OF: Partial<Record<TransitionType, XfadeName>> = {
  dissolve: 'fade',
  crossfade: 'fade',
  'dip-black': 'fadeblack',
  'dip-white': 'fadewhite',
  wipe: 'wipeleft',
  push: 'slideleft',
  zoom: 'zoomin',
};

/** The ffmpeg `xfade` names a move preset maps to. */
const XFADE_OF_MOVE: Record<string, XfadeName> = {
  'wipe-left': 'wipeleft',
  'wipe-right': 'wiperight',
  'wipe-up': 'wipeup',
  'wipe-down': 'wipedown',
  'push-left': 'slideleft',
  'push-right': 'slideright',
  'zoom-in': 'zoomin',
  'zoom-out': 'zoomout',
};

export type XfadeName =
  | 'fade' | 'fadeblack' | 'fadewhite'
  | 'wipeleft' | 'wiperight' | 'wipeup' | 'wipedown'
  | 'slideleft' | 'slideright' | 'slideup' | 'slidedown'
  | 'zoomin' | 'zoomout';

/** An ffmpeg `xfade`: the incoming clip starts `offsetS` into the joined pair, fading over `durationS`. */
export interface XfadePlan {
  transition: XfadeName;
  durationS: number;
  offsetS: number;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/** Whether the runtime fades the sounds of this transition (pictures keep their own); a move's do. */
export const soundsCrossfade = (tr: EditPointTransition): boolean => !tr.picture || tr.type === 'move';

/**
 * The `xfade` for a transition, given the outgoing clip's length: the incoming clip is joined `duration` before that
 * length ends, so the offset into the pair is what is left of the outgoing clip. Null when ffmpeg has no such
 * transition (a hand-shaped `custom`, a move without a preset).
 */
export function xfadeOf(tr: EditPointTransition, leftMs: number): XfadePlan | null {
  const transition = tr.move ? XFADE_OF_MOVE[tr.move] : XFADE_OF[tr.type];
  const durationMs = Math.max(0, Math.round(tr.durationMs));
  if (!transition || durationMs <= 0) return null;
  return {
    transition,
    durationS: round3(durationMs / 1000),
    offsetS: round3(Math.max(0, leftMs - durationMs) / 1000),
  };
}

/** The filter line joining two pictures: `[0:v][1:v]xfade=transition=fade:duration=0.5:offset=3.5[v]`. */
export function xfadeFilter(plan: XfadePlan, inputs: readonly [string, string] = ['0:v', '1:v'], out = 'v'): string {
  return `[${inputs[0]}][${inputs[1]}]xfade=transition=${plan.transition}:duration=${plan.durationS}:offset=${plan.offsetS}[${out}]`;
}

/** The audio side of a crossfade: `[0:a][1:a]acrossfade=d=0.5:c1=tri:c2=tri[a]`. */
export function acrossfadeFilter(durationS: number, inputs: readonly [string, string] = ['0:a', '1:a'], out = 'a'): string {
  return `[${inputs[0]}][${inputs[1]}]acrossfade=d=${round3(durationS)}:c1=tri:c2=tri[${out}]`;
}
