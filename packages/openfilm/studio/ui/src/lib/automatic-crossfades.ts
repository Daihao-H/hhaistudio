import { applyOps } from '../../../server/ops.mjs';
import { clipFade, clipSpan, kindOf } from '../../../../src/film-doc.mjs';
import type { Film, Op } from '../api.ts';
import { TOUCH_MS, type EditClip, type EditModel } from './timeline-edit.ts';
import { findTransitions, planTransition, type ClipFacts, type FactsOf, type TransitionOpts } from './transitions.ts';

export interface AutomaticCrossfadePlan {
  ops: Op[];
  count: number;
  pieces?: { head: string; rest: string }[];
}

function rebuild(value: Film, model: EditModel, facts: FactsOf, opts: TransitionOpts): { model: EditModel; facts: FactsOf } {
  const sources = new Map<string, { sourceMs: number; still: boolean }>();
  const previous = new Map<string, EditClip>();
  const factsBySrc = new Map<string, ClipFacts>();
  for (const track of model) for (const clip of track.clips) {
    previous.set(clip.id, clip);
    const src = facts(clip.id)?.src;
    if (src && !sources.has(src)) sources.set(src, { sourceMs: clip.sourceMs, still: Boolean(clip.still) });
  }
  for (const track of model) for (const clip of track.clips) {
    const fact = facts(clip.id);
    if (fact?.src && !factsBySrc.has(fact.src)) factsBySrc.set(fact.src, fact);
  }

  const nextFacts = new Map<string, ClipFacts>();
  const nextModel: EditModel = value.tracks.map((track, index) => {
    const clips: EditClip[] = track.clips.map((clip) => {
      const src = clip.src.split('#')[0];
      const before = previous.get(clip.id);
      const source = sources.get(src);
      const sameSrc = factsBySrc.get(src);
      const native = source?.sourceMs ?? before?.sourceMs ?? Infinity;
      const span = clipSpan(clip, Number.isFinite(native) ? native / 1000 : Infinity, clip.id);
      const authoredFade = clipFade(clip);
      const fade = authoredFade ?? [0, 0];
      const fact: ClipFacts = {
        picture: facts(clip.id)?.picture ?? sameSrc?.picture ?? kindOf(clip) !== 'sound',
        fade: [fade[0] * 1000, fade[1] * 1000],
        ...(authoredFade && authoredFade[0] === 0 && authoredFade[1] === 0 ? { hardOverlap: true } : {}),
        src,
        ...(src === opts.whiteSrc || facts(clip.id)?.white || sameSrc?.white ? { white: true } : {}),
        ...(facts(clip.id)?.moveIn ? { moveIn: facts(clip.id)!.moveIn } : {}),
      };
      nextFacts.set(clip.id, fact);
      return {
        id: clip.id,
        startMs: Math.round((clip.at ?? 0) * 1000),
        endMs: Math.round(((clip.at ?? 0) + span.length) * 1000),
        inMs: span.from * 1000,
        speed: span.speed,
        sourceMs: native,
        ...(source?.still ? { still: true } : {}),
        ...(clip.attrs?.['data-link'] ? { link: clip.attrs['data-link'] } : {}),
      };
    }).sort((a, b) => a.startMs - b.startMs);
    return {
      index,
      role: clips.every((clip) => !nextFacts.get(clip.id)!.picture) ? 'audio' : 'video',
      clips,
      ...(track.locked ? { locked: true } : {}),
      ...(track.captions ? { captions: true } : {}),
    };
  });
  return { model: nextModel, facts: (id) => nextFacts.get(id) };
}

function nextCut(model: EditModel, facts: FactsOf, skipped: ReadonlySet<string>): { a: EditClip; b: EditClip } | null {
  const transitioned = new Set<string>();
  for (const tr of findTransitions(model, facts)) {
    transitioned.add(`${tr.a}|${tr.b}`);
    if (tr.rest) transitioned.add(`${tr.a}|${tr.rest}`);
  }
  for (const track of model) {
    if (track.locked || track.captions) continue;
    for (let i = 1; i < track.clips.length; i++) {
      const a = track.clips[i - 1]!;
      const b = track.clips[i]!;
      if (Math.abs(a.endMs - b.startMs) > TOUCH_MS || skipped.has(`${a.id}|${b.id}`) || transitioned.has(`${a.id}|${b.id}`)) continue;
      const fa = facts(a.id);
      const fb = facts(b.id);
      if (!fa || !fb || fa.picture !== fb.picture || fa.hardOverlap || fb.hardOverlap || fa.fade[1] > 0 || fb.fade[0] > 0 || fa.moveIn || fb.moveIn) continue;
      return { a, b };
    }
  }
  return null;
}

export function planAutomaticCrossfades(
  value: Film,
  model: EditModel,
  facts: FactsOf,
  durationMs: number,
  opts: TransitionOpts,
  rippleAtCut?: (model: EditModel, track: number) => boolean,
): AutomaticCrossfadePlan {
  const duration = Math.round(durationMs);
  if (!(duration > 0)) return { ops: [], count: 0 };
  const ops: Op[] = [];
  const pieces: { head: string; rest: string }[] = [];
  const skipped = new Set<string>();
  const limit = model.reduce((sum, track) => sum + track.clips.length, 0);
  let current = value;
  let currentModel = model;
  let currentFacts = facts;
  let count = 0;
  while (count < limit) {
    const cut = nextCut(currentModel, currentFacts, skipped);
    if (!cut) break;
    const key = `${cut.a.id}|${cut.b.id}`;
    const kind = currentFacts(cut.b.id)!.picture ? 'dissolve' : 'crossfade';
    const track = currentModel.find((item) => item.clips.some((clip) => clip.id === cut.a.id))?.index;
    const ripple = rippleAtCut?.(currentModel, track ?? -1) ?? opts.ripple;
    const plan = planTransition(currentModel, currentFacts, kind, { a: cut.a.id, b: cut.b.id }, duration, { ...opts, ripple });
    if ('error' in plan || plan.lapMs == null || plan.lapMs < duration) {
      skipped.add(key);
      continue;
    }
    ops.push(...plan.ops);
    pieces.push(...(plan.pieces ?? []));
    current = applyOps(structuredClone(current), plan.ops as never) as unknown as Film;
    ({ model: currentModel, facts: currentFacts } = rebuild(current, currentModel, currentFacts, opts));
    count++;
  }
  return { ops, count, ...(pieces.length ? { pieces } : {}) };
}
