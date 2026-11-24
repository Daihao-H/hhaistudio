/**
 * Fixed effects are not written into `fx.effects`: they are the clip's existing box / style / speed / volume / fade /
 * channelVolume / panner. This module reads those fields into the same parameter shape as a standard effect and turns
 * parameter edits back into the existing `props` operations, so undo's JSON diff keeps working without any special
 * case.
 *
 * Units: the cards show dB for every level (volume, and each channel), as an editor does; the document keeps what
 * film-doc says — linear gain for `volume` and for `channelVolume.left/right` (1 = untouched). The two conversions
 * live here, once, and are the only place a dB is turned into a gain.
 */
import type { Op, PropEdit, PropValue } from '../../api.ts';
import { clipFade } from '../../../../../src/film-doc.mjs';
import { declared, withDeclarations } from '../clip-look.ts';
import { filmGainDbToVolume, filmVolumeToGainDb } from '../film.ts';
import { defaultOf } from './defaults.ts';
import { FIXED_IDS, type EffectParamValue, type FixedId } from './model.ts';

export { FIXED_IDS } from './model.ts';

const isObject = (v: unknown): v is Record<string, unknown> =>
  v != null && typeof v === 'object' && !Array.isArray(v);

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

const round = (v: number, digits = 3): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

const same = (a: EffectParamValue | undefined, b: EffectParamValue | undefined): boolean =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b;

/** The level a channel card can show: the volume item's floor and ceiling, in dB. */
export const CHANNEL_DB_MIN = -60;
export const CHANNEL_DB_MAX = 12;

/** A linear gain's ceiling: the same 5× the volume field allows (lib/loudness.ts VOLUME_MAX). */
const GAIN_MAX = 5;

/** dB → linear gain, the document's unit for a channel level. 0 dB is 1 (untouched); the range is clamped. */
export function gainOfDb(db: number): number {
  const clamped = Math.max(CHANNEL_DB_MIN, Math.min(CHANNEL_DB_MAX, Number.isFinite(db) ? db : 0));
  return Math.min(GAIN_MAX, Math.round(10 ** (clamped / 20) * 1000) / 1000);
}

/**
 * Linear gain → dB, one decimal — the step the card's sliders take, so a value set in dB reads back unchanged.
 * Silence (0) has no dB: it reads as the slider's floor rather than as a made-up finite number.
 */
export function dbOfGain(gain: number): number {
  if (!(gain > 0)) return CHANNEL_DB_MIN;
  const db = Math.round(20 * Math.log10(Math.min(gain, GAIN_MAX)) * 10) / 10;
  return Math.max(CHANNEL_DB_MIN, Math.min(CHANNEL_DB_MAX, db));
}

/** Keep a pan position on the −1…1 the field is read as (film-doc validates only that it is finite). */
const clampPan = (v: number): number => Math.max(-1, Math.min(1, v));

/** The clip id an edit targets: the document id when present, else the location string passed by the bridge. */
function targetOf(loc: string, clip: Readonly<Record<string, unknown>>): string {
  return typeof clip.id === 'string' && clip.id ? clip.id : loc;
}

/** Current values of a fixed item, read exclusively from existing clip fields. */
export function fixedParamsOf(clip: Readonly<Record<string, unknown>>, id: string): Record<string, EffectParamValue> {
  switch (id) {
    case FIXED_IDS.motion: {
      const box = isObject(clip.box) ? clip.box : {};
      return {
        x: num(box.x, 0),
        y: num(box.y, 0),
        w: num(box.w, 0),
        h: num(box.h, 0),
        r: num(box.r, 0),
      };
    }
    case FIXED_IDS.opacity: {
      const style = typeof clip.style === 'string' ? clip.style : '';
      const opacity = declared(style, 'opacity');
      const percent = opacity ? num(Number(opacity), 100) * 100 : 100;
      return {
        opacity: round(percent, 1),
        blend: declared(style, 'mix-blend-mode') ?? 'normal',
        mask: declared(style, 'mask-image') ? true : false,
      };
    }
    case FIXED_IDS.speed:
      return { speed: num(clip.speed, 1) };
    case FIXED_IDS.volume: {
      const fade = clipFade(clip as { overrides?: unknown[] }) ?? [0, 0];
      const volume = typeof clip.volume === 'number' ? clip.volume : undefined;
      return {
        gainDb: filmVolumeToGainDb(volume) ?? 0,
        muted: volume === 0,
        fadeIn: round(num(fade[0], 0)),
        fadeOut: round(num(fade[1], 0)),
      };
    }
    case FIXED_IDS.channelVolume: {
      const value = isObject(clip.channelVolume) ? clip.channelVolume : {};
      return { left: dbOfGain(num(value.left, 1)), right: dbOfGain(num(value.right, 1)) };
    }
    case FIXED_IDS.panner: {
      const value = isObject(clip.panner) ? clip.panner : {};
      return {
        balance: clampPan(num(value.balance, 0)),
        mode: value.mode === 'pan' ? 'pan' : 'balance',
      };
    }
    default:
      return {};
  }
}

/** Only the keys the caller actually changed, clamped to what the fixed field can hold. */
function changedPatch(before: Record<string, EffectParamValue>, patch: Record<string, EffectParamValue>): Record<string, EffectParamValue> {
  const out: Record<string, EffectParamValue> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key in before && !same(before[key], value)) out[key] = value;
  }
  return out;
}

/** Translate a fixed-item parameter edit into edits of existing clip fields, or `[]` when nothing changes. */
export function fixedEditsOf(
  loc: string,
  clip: Readonly<Record<string, unknown>>,
  id: string,
  patch: Record<string, EffectParamValue>,
): Op[] {
  const before = fixedParamsOf(clip, id);
  const diff = changedPatch(before, patch);
  if (!Object.keys(diff).length) return [];
  const target = targetOf(loc, clip);
  const edits: PropEdit[] = [];

  if (id === FIXED_IDS.motion) {
    const box = isObject(clip.box) ? clip.box : {};
    const next = {
      x: round(num(diff.x, num(box.x, 0))),
      y: round(num(diff.y, num(box.y, 0))),
      ...(diff.w !== undefined || box.w !== undefined ? { w: round(num(diff.w, num(box.w, 0))) } : {}),
      ...(diff.h !== undefined || box.h !== undefined ? { h: round(num(diff.h, num(box.h, 0))) } : {}),
      ...(diff.r !== undefined || box.r !== undefined ? { r: round(num(diff.r, num(box.r, 0))) } : {}),
    };
    edits.push({ clip: target, prop: 'box', value: next });
  } else if (id === FIXED_IDS.opacity) {
    const style = typeof clip.style === 'string' ? clip.style : '';
    const set: Record<string, string | null> = {};
    if (diff.opacity !== undefined) set.opacity = `${round(num(diff.opacity, 100), 1)}%`;
    if (diff.blend !== undefined) set['mix-blend-mode'] = String(diff.blend);
    /* `mask-image` belongs to clip-mask.ts (fade + shape): P0 reads it, never writes it from here. */
    const next = withDeclarations(style, set);
    if (next !== style) edits.push({ clip: target, prop: 'style', value: next || null });
  } else if (id === FIXED_IDS.speed) {
    const speed = num(diff.speed, 1);
    edits.push({ clip: target, prop: 'speed', value: speed === 1 ? null : round(speed) });
  } else if (id === FIXED_IDS.volume) {
    if (diff.gainDb !== undefined || diff.muted !== undefined) {
      const muted = typeof diff.muted === 'boolean' ? diff.muted : before.muted === true;
      const db = num(diff.gainDb, num(before.gainDb, 0));
      const volume = muted ? 0 : filmGainDbToVolume(db);
      edits.push({ clip: target, prop: 'volume', value: volume === 1 ? null : volume });
    }
    if (diff.fadeIn !== undefined || diff.fadeOut !== undefined) {
      const fadeIn = Math.max(0, num(diff.fadeIn, num(before.fadeIn, 0)));
      const fadeOut = Math.max(0, num(diff.fadeOut, num(before.fadeOut, 0)));
      edits.push({ clip: target, prop: 'fade', value: fadeIn === 0 && fadeOut === 0 ? null : [round(fadeIn), round(fadeOut)] });
    }
  } else if (id === FIXED_IDS.channelVolume) {
    /*
     * Each side is written only when it departs from 1 (the untouched gain); both untouched means the field is
     * removed rather than written as `{left:1,right:1}` — the document's rule is "defaults are not written".
     */
    const beforeGain = isObject(clip.channelVolume) ? clip.channelVolume : {};
    const left = diff.left !== undefined ? gainOfDb(num(diff.left, 0)) : num(beforeGain.left, 1);
    const right = diff.right !== undefined ? gainOfDb(num(diff.right, 0)) : num(beforeGain.right, 1);
    const value = left === 1 && right === 1 ? null : {
      ...(left === 1 ? {} : { left }),
      ...(right === 1 ? {} : { right }),
    };
    edits.push({ clip: target, prop: 'channelVolume', value });
  } else if (id === FIXED_IDS.panner) {
    const beforePan = isObject(clip.panner) ? clip.panner : {};
    const balance = diff.balance !== undefined ? clampPan(num(diff.balance, 0)) : num(beforePan.balance, 0);
    const mode = diff.mode !== undefined
      ? (diff.mode === 'pan' ? 'pan' : 'balance')
      : (beforePan.mode === 'pan' ? 'pan' : 'balance');
    /* centred balance is neutral, but the mode alone is a real setting (pan and balance differ once it leaves the centre) */
    const value = balance === 0 && mode === 'balance' ? null : {
      ...(balance === 0 ? {} : { balance: round(balance, 3) }),
      mode,
    };
    edits.push({ clip: target, prop: 'panner', value });
  }
  return edits.length ? [{ op: 'props', edits }] : [];
}

/** Fixed items whose current value differs from the default (for the badge's "only non-default" group). */
export function nonDefaultFixedOf(clip: Readonly<Record<string, unknown>>): string[] {
  const ids: readonly FixedId[] = [
    FIXED_IDS.motion, FIXED_IDS.opacity, FIXED_IDS.speed,
    FIXED_IDS.volume, FIXED_IDS.channelVolume, FIXED_IDS.panner,
  ];
  return ids.filter((id) => {
    const current = fixedParamsOf(clip, id);
    return Object.entries(current).some(([key, value]) => !same(value, defaultOf(id, key)));
  });
}

/** Whether the given id names a fixed effect (the four picture/timing items and the three audio ones). */
export function isFixedId(id: string): id is FixedId {
  return (Object.values(FIXED_IDS) as readonly string[]).includes(id);
}

/** A plain PropValue guard, exported for the state bridge when it composes its own edits. */
export function isPropValue(v: unknown): v is PropValue {
  return v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean'
    || (Array.isArray(v) && v.every((x) => typeof x === 'number'))
    || isObject(v);
}
