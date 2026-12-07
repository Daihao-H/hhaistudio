import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import './index.ts';
import {
  CURVES_NOTE_KEY, HSL_NOTE_KEY, HSL_SECONDARY_NOTE_KEY, LOOK_NOTE_KEY, hasFfmpegMapping, ffmpegStepOf, unsupportedReasonOf,
} from './ffmpeg-map.ts';
import { notesAcross, exportAdapterOf } from './export-map.ts';
import { EFFECT_IDS } from './defaults.ts';
import type { EffectChain, EffectInstance } from './model.ts';

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

const inst = (effectId: string, params: Record<string, number> = {}): EffectInstance =>
  ({ id: 'x', effectId, params, enabled: true });

const filterOf = (effectId: string, params?: Record<string, number>): string =>
  ffmpegStepOf(inst(effectId, params))?.filter ?? '';

test('CSS adjustments translate with their own units, as the clip look already does', () => {
  /* brightness(1.2) is eq's additive 0.2 */
  assert.equal(filterOf(EFFECT_IDS.brightness, { amount: 20 }), 'eq=brightness=0.2');
  assert.equal(filterOf(EFFECT_IDS.brightness, { amount: -40 }), 'eq=brightness=-0.4');
  /* contrast(0.5) and saturate(1.5) are multipliers */
  assert.equal(filterOf(EFFECT_IDS.contrast, { amount: -50 }), 'eq=contrast=0.5');
  assert.equal(filterOf(EFFECT_IDS.saturate, { amount: 50 }), 'hue=s=1.5');
  assert.equal(filterOf(EFFECT_IDS.hue, { amount: -30 }), 'hue=h=-30');
  /* grayscale(100%) is a saturation of 0, not a filter of its own */
  assert.equal(filterOf(EFFECT_IDS.grayscale, { amount: 100 }), 'hue=s=0');
  assert.equal(filterOf(EFFECT_IDS.grayscale, { amount: 50 }), 'hue=s=0.5');
});

test('an even blur becomes gblur’s standard deviation, and sharpen the preview’s own kernel strength', () => {
  /* CSS blur radius is twice the standard deviation */
  assert.equal(filterOf(EFFECT_IDS.gaussian, { amount: 10 }), 'gblur=sigma=5');
  assert.equal(filterOf(EFFECT_IDS.sharpen, { amount: 100 }), 'unsharp=5:5:2');
  assert.equal(filterOf(EFFECT_IDS.sharpen, { amount: 25 }), 'unsharp=5:5:0.5');
});

test('out-of-range numbers are clamped to what a filter takes, never passed through raw', () => {
  assert.equal(filterOf(EFFECT_IDS.brightness, { amount: 500 }), 'eq=brightness=1');
  assert.equal(filterOf(EFFECT_IDS.contrast, { amount: -500 }), 'eq=contrast=0');
  assert.equal(filterOf(EFFECT_IDS.hue, { amount: 400 }), 'hue=h=180');
  assert.equal(filterOf(EFFECT_IDS.gaussian, { amount: 0 }), 'gblur=sigma=0.1', 'a filter with a zero sigma is not asked for');
  assert.equal(filterOf(EFFECT_IDS.grayscale, { amount: 140 }), 'hue=s=0');
});

test('E-16: directional blur, vignette and mosaic each map to their own ffmpeg filter', () => {
  assert.equal(filterOf(EFFECT_IDS.directional, { angle: 30, amount: 20 }), 'dblur=angle=30:radius=20');
  assert.equal(filterOf(EFFECT_IDS.mosaic, { size: 16 }), 'pixelize=width=16:height=16');
  /* the lens angle shrinks as the effect grows: 100 is PI/8, 0 is PI/2. M3-7 added the centre and the ellipse's
     ratio to the string; the other three options are ffmpeg's own, so the plan reads them by name. */
  assert.equal(filterOf(EFFECT_IDS.vignette, { amount: 100 }), 'vignette=angle=0.393:x0=w*0.5:y0=h*0.5:aspect=1/1');
  assert.equal(filterOf(EFFECT_IDS.vignette, { amount: 0 }), 'vignette=angle=1.571:x0=w*0.5:y0=h*0.5:aspect=1/1');
});

test('E-16: the new effects clamp their numbers before they reach a filter', () => {
  assert.equal(filterOf(EFFECT_IDS.directional, { angle: 400, amount: -5 }), 'dblur=angle=360:radius=0');
  assert.equal(filterOf(EFFECT_IDS.mosaic, { size: 1 }), 'pixelize=width=2:height=2');
  assert.equal(filterOf(EFFECT_IDS.mosaic, { size: 900 }), 'pixelize=width=64:height=64');
  assert.equal(filterOf(EFFECT_IDS.vignette, { amount: 500 }), 'vignette=angle=0.393:x0=w*0.5:y0=h*0.5:aspect=1/1');
});

test('an instance with no stored parameter reads the registered default, so no second default exists', () => {
  /* every adjustment is neutral at 0, and the step says so rather than guessing */
  assert.equal(filterOf(EFFECT_IDS.brightness), 'eq=brightness=0');
  assert.equal(filterOf(EFFECT_IDS.contrast), 'eq=contrast=1');
  assert.equal(filterOf(EFFECT_IDS.sharpen), 'unsharp=5:5:0');
});

test('M3-1: a primary correction reads as per-channel colorlevels plus an eq tone split', () => {
  assert.equal(hasFfmpegMapping(EFFECT_IDS.colorPrimary), true, 'a capability/plan string exists');
  /* neutral defaults: identity input levels and gamma 1 / gamma_weight 1 (a no-op) */
  assert.equal(
    filterOf(EFFECT_IDS.colorPrimary),
    'colorlevels=rimin=0:rimax=1:gimin=0:gimax=1:bimin=0:bimax=1,eq=gamma=1:gamma_weight=1',
  );
  /* black/white are written to all three channels with ffmpeg's real per-channel option names */
  assert.equal(
    filterOf(EFFECT_IDS.colorPrimary, { blackPoint: 0.1, whitePoint: 0.9 }),
    'colorlevels=rimin=0.1:rimax=0.9:gimin=0.1:gimax=0.9:bimin=0.1:bimax=0.9,eq=gamma=1:gamma_weight=1',
  );
  /* shadow folds into gamma, highlight into gamma_weight */
  assert.equal(
    filterOf(EFFECT_IDS.colorPrimary, { shadow: 100, highlight: 100 }),
    'colorlevels=rimin=0:rimax=1:gimin=0:gimax=1:bimin=0:bimax=1,eq=gamma=1.3:gamma_weight=0.5',
  );
  assert.equal(
    filterOf(EFFECT_IDS.colorPrimary, { shadow: -100, highlight: -100 }),
    'colorlevels=rimin=0:rimax=1:gimin=0:gimax=1:bimin=0:bimax=1,eq=gamma=0.7:gamma_weight=1',
  );
});

test('M3-1: out-of-range primary numbers are clamped before they reach the capability string', () => {
  /* the white cannot fall below the black: 2 / -1 clamp to 0.9 / 0.91, and gamma bounds hold */
  assert.equal(
    filterOf(EFFECT_IDS.colorPrimary, { blackPoint: 2, whitePoint: -1, shadow: 500, highlight: 500 }),
    'colorlevels=rimin=0.9:rimax=0.91:gimin=0.9:gimax=0.91:bimin=0.9:bimax=0.91,eq=gamma=1.3:gamma_weight=0.5',
  );
});

test('the alpha effects have no filter but are baked as CSS; a fixed item is not an export effect at all', () => {
  for (const id of [EFFECT_IDS.dropShadow, EFFECT_IDS.stroke, EFFECT_IDS.innerShadow]) {
    assert.equal(hasFfmpegMapping(id), false, id);
    assert.equal(ffmpegStepOf(inst(id)), null, id);
    /* not a missing effect: E-10b bakes it, and export-map's capability says so (see export-map.test) */
    assert.equal(unsupportedReasonOf(id), 'effects.export.note.unknown', `${id} is not in the unsupported list`);
  }
  /* E-14: the cut-out waits for the matting service, and says so by name */
  assert.equal(hasFfmpegMapping(EFFECT_IDS.cutout), false);
  assert.equal(ffmpegStepOf(inst(EFFECT_IDS.cutout)), null);
  assert.equal(unsupportedReasonOf(EFFECT_IDS.cutout), 'effects.export.note.aiCutout');
  assert.equal(unsupportedReasonOf('vendor.thing'), 'effects.export.note.unknown');
  for (const id of [EFFECT_IDS.fixedMotion, EFFECT_IDS.fixedVolume, EFFECT_IDS.fixedChannelVolume]) {
    assert.equal(hasFfmpegMapping(id), false, 'a clip field is already in the frames');
  }
});

test('a film’s notes are one per effect id, read across every clip (E-10)', () => {
  const one: EffectChain = { effects: [
    { id: 'c1', effectId: EFFECT_IDS.cutout, params: {}, enabled: true },
    { id: 'b1', effectId: EFFECT_IDS.brightness, params: { amount: 10 }, enabled: true },
  ] };
  const two: EffectChain = { effects: [
    { id: 'c2', effectId: EFFECT_IDS.cutout, params: {}, enabled: true },
    { id: 's2', effectId: EFFECT_IDS.dropShadow, params: {}, enabled: true },
  ] };
  /* three cards across two clips are one line in the tray, not three; baked and supported effects never appear */
  assert.deepEqual(notesAcross([one, two]).map((n) => n.effectId), [EFFECT_IDS.cutout]);
  assert.deepEqual(notesAcross([{ effects: [] }, { effects: [] }]), []);
});

test('the dialog, the job, the tray and the server are all wired to those notes', () => {
  const center = source('../../components/export/ExportCenter.tsx');
  assert.match(center, /props\.fxNotes\?\.\(\)/, 'the notes are read off the film when a request is built');
  assert.equal((center.match(/\.\.\.fx\(\)/g) ?? []).length, 6, 'every frame-rendering request carries them (stills and slides too, E-10d)');
  assert.match(center, /\.\.\.fx\(\{ css: false \}\)/, 'an editing project gets the notes only: the XML has no use for the stylesheet');
  const requestOf = (kind: string) => { const at = center.indexOf(`case '${kind}':`); return center.slice(at, center.indexOf("case '", at + 10)); };
  for (const kind of ['audio', 'project', 'subtitles']) assert.doesNotMatch(requestOf(kind), /\.\.\.fx\(/, `${kind} carries no effect payload`);
  const jobs = source('../export-jobs.ts');
  assert.match(jobs, /fxNotes\?: readonly FxEffectNote\[\]/, 'the request takes them');
  assert.match(jobs, /fxNotes\?: FxEffectNote\[\]/, 'the job carries them back');
  assert.match(jobs, /log\?: string\[\]/, 'and the renderer’s lines have somewhere to go');
  const view = source('../../components/ProjectView.tsx');
  assert.match(view, /fxNotes=\{fxExportNotes\}/, 'the document is what they are read from');
  const tray = source('../../components/export/ExportTray.tsx');
  assert.match(tray, /job\.fxNotes\?\.length/, 'a finished export says what it left out');
  assert.match(tray, /whole && job\.log\?\.length/, 'a failed one can be read line by line');
  const server = source('../../../../server/exports.mjs');
  assert.match(server, /! fx: /, 'and the log says it too, in the file’s own record');
  assert.match(server, /keepLog\(rendered\)/, 'a video’s log is kept between the frames done and the file finished');
});

test('M3-2: the colour wheels read as colorbalance with this ffmpeg’s real option names', () => {
  assert.equal(hasFfmpegMapping(EFFECT_IDS.colorWheels), true, 'a capability/plan string exists');
  /* neutral wheels: every channel of every zone is 0, which is colorbalance's own default */
  assert.equal(
    filterOf(EFFECT_IDS.colorWheels),
    'colorbalance=rs=0:gs=0:bs=0:rm=0:gm=0:bm=0:rh=0:gh=0:bh=0',
  );
  /* a red shadow wheel at full strength: hue 0 is the [0.5, -0.5, -0.5] direction at the preview's own 0.5 gain */
  assert.equal(
    filterOf(EFFECT_IDS.colorWheels, { shadowHue: 0, shadowAmount: 100 }),
    'colorbalance=rs=0.25:gs=-0.25:bs=-0.25:rm=0:gm=0:bm=0:rh=0:gh=0:bh=0',
  );
  /* the option names are the ones `ffmpeg -h filter=colorbalance` lists: rs/gs/bs, rm/gm/bm, rh/gh/bh */
  const string = filterOf(EFFECT_IDS.colorWheels, { midHue: 120, midAmount: 50, highHue: 240, highAmount: 80 });
  for (const option of ['rs=', 'gs=', 'bs=', 'rm=', 'gm=', 'bm=', 'rh=', 'gh=', 'bh=']) {
    assert.ok(string.includes(option), `${option} is written`);
  }
  assert.ok(!string.includes('imin='), 'this filter has no input-level options');
});

test('M3-2: out-of-range wheel numbers are clamped before they reach the capability string', () => {
  /* strength is bounded at 100 and the channel shift at colorbalance's own -1…1 */
  const string = filterOf(EFFECT_IDS.colorWheels, { shadowHue: 0, shadowAmount: 500, highHue: 0, highAmount: -20 });
  assert.match(string, /^colorbalance=rs=0\.25:gs=-0\.25:bs=-0\.25:/);
  assert.match(string, /:rh=0:gh=0:bh=0$/, 'a negative strength is floored at 0');
  /* the luma is carried in the step's params, since colorbalance itself cannot express it */
  const step = ffmpegStepOf(inst(EFFECT_IDS.colorWheels, { shadowLuma: 500, midLuma: -500 }));
  assert.equal(step!.params.shadowLuma, 1, 'the luma is clamped to its own range');
  assert.equal(step!.params.midLuma, -1);
});

test('M3-2: the wheel’s registered export adapter stays CSS-baked, never an ffmpeg one', () => {
  /* the capability string above is a plan reading only; the pixels are the preview's own CSS */
  const adapter = exportAdapterOf(EFFECT_IDS.colorWheels);
  assert.equal(adapter.supported, true);
  assert.equal(adapter.baked, 'css', 'cssBaked, not ffmpegExport');
  assert.equal(adapter.toExport(inst(EFFECT_IDS.colorWheels, { shadowLuma: 40 })), null, 'a baked effect writes no filter step');
});

/* ── M3-3: the four grading curves as a capability/plan string ── */

const curveStep = (params: Record<string, string>): { op: string; filter: string; params: Record<string, unknown>; note?: string } => {
  const step = ffmpegStepOf({ id: 'c', effectId: EFFECT_IDS.colorCurves, enabled: true, params })!;
  return { ...step, filter: step.filter ?? '' };
};

test('M3-3: curves read as ffmpeg curves, using m= (never all=) so channels compose first', () => {
  assert.equal(hasFfmpegMapping(EFFECT_IDS.colorCurves), true, 'a capability/plan string exists');
  const neutral = curveStep({});
  assert.equal(neutral.op, 'curves');
  assert.equal(neutral.filter, 'curves=interp=pchip', 'an empty curve writes no channel flag');
  assert.deepEqual(neutral.params, { master: '', red: '', green: '', blue: '' });
  assert.equal(neutral.note, CURVES_NOTE_KEY, 'the step carries the approximation note key');

  const step = curveStep({ master: '0/0 0.5/0.8 1/1', red: '0/0 0.25/0.1 1/1' });
  assert.match(step.filter, /^curves=m='[^']+':r='[^']+':interp=pchip$/,
    'm= and r= are written in order, after the channels');
  assert.ok(!step.filter.includes('all='), 'all= would override r/g/b, not compose after them');
  assert.deepEqual(step.params, {
    master: '0/0 0.5/0.8 1/1', red: '0/0 0.25/0.1 1/1', green: '', blue: '',
  }, 'the raw strings are preserved even where no flag is written');
});

test('M3-3: a hand-edited curve is normalised before it can reach ffmpeg', () => {
  /* a descending x and a duplicate x would make ffmpeg exit hard; the last sample at a duplicate wins */
  const step = curveStep({ master: '1/1 0.5/0.9 0.5/0.1 0/0' });
  assert.ok(step.filter.includes("m='0/0 0.5/0.1 1/1'"), `normalised points reach the filter, got ${step.filter}`);
  /* a malformed curve simply writes no flag, rather than a half-parsed one */
  assert.equal(curveStep({ master: 'garbage' }).filter, 'curves=interp=pchip');
});

test('M3-3: the curves card keeps its CSS-baked export adapter', () => {
  const adapter = exportAdapterOf(EFFECT_IDS.colorCurves);
  assert.equal(adapter.supported, true);
  assert.equal(adapter.baked, 'css', 'cssBaked, not ffmpegExport');
  assert.equal(adapter.toExport({ id: 'c', effectId: EFFECT_IDS.colorCurves, enabled: true, params: {} }), null,
    'a baked effect writes no filter step');
});

test('M3-3: a real ffmpeg accepts the generated curves filter (no exit 127)', { timeout: 60_000 }, () => {
  const ffmpeg = fileURLToPath(new URL('../../../../../../../tools/ffmpeg/bin/ffmpeg.exe', import.meta.url));
  assert.equal(existsSync(ffmpeg), true, 'the bundled ffmpeg is present');
  const filter = curveStep({ master: '0/0 0.5/0.8 1/1', red: '0/0 0.25/0.1 1/1' }).filter;
  const result = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'color=c=black:s=16x16:r=1:d=1', '-vf', filter, '-f', 'null', '-',
  ], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, `ffmpeg must accept ${filter}; stderr: ${result.stderr ?? ''}`);
});

/* ── M3-4: the HSL target as a huesaturation capability/plan string ── */

const hslStep = (params: Record<string, number> = {}): { op: string; filter: string; params: Record<string, unknown>; note?: string } => {
  const step = ffmpegStepOf({ id: 'h', effectId: EFFECT_IDS.colorHsl, enabled: true, params })!;
  return { ...step, filter: step.filter ?? '' };
};

test('M3-4: huesaturation writes an explicit colors= and strength=100, and carries all fourteen numbers', () => {
  assert.equal(hasFfmpegMapping(EFFECT_IDS.colorHsl), true, 'a capability/plan string exists');
  const step = hslStep();
  assert.equal(step.op, 'huesaturation');
  /* strength defaults to 1 in this ffmpeg (not 100) — it must always be written */
  assert.ok(step.filter.includes('strength=100'), `explicit strength, got ${step.filter}`);
  /* colors= must be explicit: ffmpeg's default is ALL colours, which would drop the selection */
  assert.match(step.filter, /colors=[rygcbm]/, `an explicit bucket, got ${step.filter}`);
  assert.ok(!step.filter.includes('colors=a'), 'never the all-colours flag');
  assert.ok(!step.filter.includes('lut3d') && !step.filter.includes('haldclut'),
    'no 3D LUT filters — a bare lut3d silently no-ops and haldclut needs a second input');
  assert.equal(step.note, HSL_SECONDARY_NOTE_KEY, 'M3-5 uses its own note, not M3-4\'s');
  assert.equal(HSL_NOTE_KEY, 'effects.color.hsl.mappingNote', 'the M3-4 note key points at a real nested i18n leaf');
  for (const key of [
    'hueCenter', 'hueWidth', 'hueSoft', 'satMin', 'satMax', 'satSoft', 'strength', 'shiftHue', 'shiftSat',
    'lMin', 'lMax', 'lSoft', 'denoiseLuma', 'denoiseChroma',
  ]) {
    assert.equal(typeof step.params[key], 'number', `${key} survives as a continuous number`);
  }
  assert.equal((step.params as Record<string, unknown>).colors, 'r', 'centre 0 is the red bucket');
});

test('M3-4: the colour bucket comes from hueCenter and the shifts map to ffmpeg units', () => {
  assert.match(hslStep({ hueCenter: 120 }).filter, /colors=g/, 'green centre');
  assert.match(hslStep({ hueCenter: 240 }).filter, /colors=b/, 'blue centre');
  assert.match(hslStep({ hueCenter: 350 }).filter, /colors=r/, 'wrap to red');
  const shifted = hslStep({ shiftHue: 45, shiftSat: -50 });
  assert.match(shifted.filter, /hue=45/, 'hue shift is in degrees');
  assert.match(shifted.filter, /saturation=-0\.5/, 'saturation shift is -1..1');
  /* out-of-range inputs clamp before they reach the filter */
  const clamped = hslStep({ strength: 500, shiftHue: 999, shiftSat: -999 });
  assert.match(clamped.filter, /strength=100/);
  assert.match(clamped.filter, /hue=180/);
  assert.match(clamped.filter, /saturation=-1/);
});

test('M3-4: the HSL card keeps its CSS-baked export adapter', () => {
  const adapter = exportAdapterOf(EFFECT_IDS.colorHsl);
  assert.equal(adapter.supported, true);
  assert.equal(adapter.baked, 'css', 'cssBaked, not ffmpegExport');
  assert.equal(adapter.toExport({ id: 'h', effectId: EFFECT_IDS.colorHsl, enabled: true, params: {} }), null,
    'a baked effect writes no filter step');
});

test('M3-4: a real ffmpeg accepts the generated huesaturation filter (no exit 127)', { timeout: 60_000 }, () => {
  const ffmpeg = fileURLToPath(new URL('../../../../../../../tools/ffmpeg/bin/ffmpeg.exe', import.meta.url));
  assert.equal(existsSync(ffmpeg), true, 'the bundled ffmpeg is present');
  const filter = hslStep({ hueCenter: 120, shiftHue: 20, shiftSat: 15 }).filter;
  const result = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'color=c=black:s=16x16:r=1:d=1', '-vf', filter, '-f', 'null', '-',
  ], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, `ffmpeg must accept ${filter}; stderr: ${result.stderr ?? ''}`);
});

/* ── M3-5: the L band and the export-plan-only denoise ── */

test('M3-5: hqdn3d is written only when denoising is on, with the measured option names', () => {
  assert.ok(!hslStep().filter.includes('hqdn3d'), 'a neutral card writes no denoise filter');
  assert.ok(!hslStep({ denoiseLuma: 0, denoiseChroma: 0 }).filter.includes('hqdn3d'));
  const step = hslStep({ denoiseLuma: 20, denoiseChroma: 8 });
  /* measured from `ffmpeg -h filter=hqdn3d`: luma_spatial and chroma_spatial, both 0..DBL_MAX */
  assert.match(step.filter, /hqdn3d=luma_spatial=20:chroma_spatial=8/, 'the two measured options, in order');
  assert.ok(step.filter.includes('huesaturation='), 'denoise composes after the hue selection, in one -vf');
  assert.ok(!step.filter.includes('feGaussianBlur') && !step.filter.includes('nlmeans') && !step.filter.includes('bm3d'),
    'no fake-preview denoise and no unmeasured filters');
  assert.equal(step.note, HSL_SECONDARY_NOTE_KEY);
});

test('M3-5: the L band and denoise scalars survive in params even though the filter cannot carry them', () => {
  const step = hslStep({
    lMin: 25, lMax: 75, lSoft: 10, denoiseLuma: 30, denoiseChroma: 12, shiftHue: 7,
  });
  assert.equal(step.params.lMin, 25, 'the lightness lower bound is not lost');
  assert.equal(step.params.lMax, 75);
  assert.equal(step.params.lSoft, 10);
  assert.equal(step.params.denoiseLuma, 30);
  assert.equal(step.params.denoiseChroma, 12);
  assert.ok(!step.filter.includes('lMin'), 'the filter honestly carries only the bucket and denoise strengths');
  /* out-of-range denoise clamps before it reaches ffmpeg */
  assert.match(hslStep({ denoiseLuma: 999, denoiseChroma: -999 }).filter, /luma_spatial=100:chroma_spatial=0/);
});

test('M3-5: a real ffmpeg accepts the huesaturation+hqdn3d plan (no exit 127)', { timeout: 60_000 }, () => {
  const ffmpeg = fileURLToPath(new URL('../../../../../../../tools/ffmpeg/bin/ffmpeg.exe', import.meta.url));
  assert.equal(existsSync(ffmpeg), true, 'the bundled ffmpeg is present');
  const filter = hslStep({ hueCenter: 120, shiftHue: 10, denoiseLuma: 20, denoiseChroma: 8 }).filter;
  const result = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'color=c=black:s=16x16:r=1:d=1', '-vf', filter, '-f', 'null', '-',
  ], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, `ffmpeg must accept ${filter}; stderr: ${result.stderr ?? ''}`);
});

/* ── M3-6: the creative look as a vibrance/eq/colorbalance capability string ── */

const lookStep = (params: Record<string, number | string> = {}): {
  op: string; filter: string; params: Record<string, unknown>; note?: string;
} => {
  const step = ffmpegStepOf({ id: 'l', effectId: EFFECT_IDS.lookCreative, enabled: true, params })!;
  return { ...step, filter: step.filter ?? '' };
};

test('M3-6: the look reads as vibrance, eq and colorbalance, with this ffmpeg’s own option names', () => {
  assert.equal(hasFfmpegMapping(EFFECT_IDS.lookCreative), true, 'a capability/plan string exists');
  const step = lookStep({ strength: 100, vibrance: 50, fade: 100, shadowTint: '#ff0000', highlightTint: '#0000ff' });
  assert.equal(step.op, 'look');
  assert.equal(step.note, LOOK_NOTE_KEY, 'the step carries the look’s own approximation note');
  assert.equal(LOOK_NOTE_KEY, 'effects.color.lookMappingNote', 'the note key points at a real i18n leaf');
  /* `intensity` is -2…2 in this ffmpeg: our -100…100 percentage is mapped onto it */
  assert.match(step.filter, /^vibrance=intensity=1,/, 'the vibrance comes first');
  assert.match(step.filter, /,eq=contrast=0\.5,/, 'the fade is eq’s own contrast');
  assert.match(step.filter, /colorbalance=rs=0\.25:gs=-0\.25:bs=-0\.25:rh=-0\.25:gh=-0\.25:bh=0\.25$/);
  /* `rbal`/`gbal`/`bbal` default to 1 in this ffmpeg, not 0: writing them as 0 would throw the colour balance away */
  assert.ok(!step.filter.includes('rbal='), 'the balance options are left at their own default');
  assert.ok(!step.filter.includes('rlum='), 'the luma coefficients are left at their own default');
  assert.ok(!step.filter.includes('alternate='), 'the alternate flag stays false');
});

test('M3-6: every continuous value survives in the step’s params, the two tint colours included', () => {
  const step = lookStep({ strength: 60, vibrance: 25, fade: 30, shadowTint: '#123456', highlightTint: '#abcdef' });
  assert.equal(step.params.strength, 60);
  assert.equal(step.params.vibrance, 25);
  assert.equal(step.params.fade, 30);
  assert.equal(step.params.shadowTint, '#123456', 'the tint colours are carried, not only their numbers');
  assert.equal(step.params.highlightTint, '#abcdef');
  assert.deepEqual(lookStep({ shadowTint: '#808080' }).params.shadows, [0, 0, 0],
    'the neutral grey tints nothing');
  assert.equal(step.params.intensity, 0.3, 'the vibrance is carried as ffmpeg’s own intensity, scaled by the strength');
});

test('M3-6: a neutral look writes no filter at all, and out-of-range numbers are clamped', () => {
  const neutral = lookStep({ strength: 100, vibrance: 0, fade: 0, shadowTint: '#808080', highlightTint: '#808080' });
  assert.equal(neutral.filter, '', 'there is nothing to run');
  assert.equal(neutral.params.intensity, 0);
  assert.equal(neutral.params.contrast, 1);
  /* the strength scales everything: at 0 the look is the picture as it was */
  assert.equal(lookStep({ strength: 0, vibrance: 80, fade: 60 }).filter, '');
  /* and the numbers are clamped before they reach a filter */
  const clamped = lookStep({ strength: 500, vibrance: 500, fade: -20 });
  assert.match(clamped.filter, /vibrance=intensity=2/, 'the intensity stops at ffmpeg’s own maximum');
  assert.equal(clamped.params.contrast, 1, 'a negative fade is no fade');
});

test('M3-6: the Look card keeps its CSS-baked export adapter', () => {
  const adapter = exportAdapterOf(EFFECT_IDS.lookCreative);
  assert.equal(adapter.supported, true);
  assert.equal(adapter.baked, 'css', 'cssBaked, not ffmpegExport');
  assert.equal(adapter.toExport({ id: 'l', effectId: EFFECT_IDS.lookCreative, enabled: true, params: {} }), null,
    'a baked effect writes no filter step');
});

test('M3-6: a real ffmpeg accepts the generated look filter (no exit 127)', { timeout: 60_000 }, () => {
  const ffmpeg = fileURLToPath(new URL('../../../../../../../tools/ffmpeg/bin/ffmpeg.exe', import.meta.url));
  assert.equal(existsSync(ffmpeg), true, 'the bundled ffmpeg is present');
  const filter = lookStep({ strength: 100, vibrance: 40, fade: 30, shadowTint: '#ff0000', highlightTint: '#0000ff' }).filter;
  const result = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'color=c=black:s=16x16:r=1:d=1', '-vf', filter, '-f', 'null', '-',
  ], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, `ffmpeg must accept ${filter}; stderr: ${result.stderr ?? ''}`);
});
