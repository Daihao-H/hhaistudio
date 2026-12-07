import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * E-13 wiring: the pure functions in lib/effects/keyframes.ts are covered by their own test. What this asserts is that
 * the editor really goes through them — a keyframe write is an edit, a preview reads the playhead, the stage repaints a
 * paused keyframed chain, and an export carries the animation all the way into the renderer.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const between = (source: string, from: string, to: string): string => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `${from} is there`);
  const end = source.indexOf(to, start);
  assert.ok(end > start, `${to} follows ${from}`);
  return source.slice(start, end);
};

const useFilm = read('./use-film.ts');
const compare = read('../lib/effects/color-compare.ts');
const panel = read('../components/effects/EffectChainPanel.tsx');
const dock = read('../components/effects/KeyframeDock.tsx');
const stage = read('../components/FilmStageSelect.tsx');
const project = read('../components/ProjectView.tsx');
const center = read('../components/export/ExportCenter.tsx');
const timeline = read('../../../../src/timeline.mjs');
const render = read('../../../../src/render.mjs');
const host = read('../../../../src/host.mjs');
const exports = read('../../../server/exports.mjs');

test('a keyframe write is an edit through the chain helpers, never a raw document poke', () => {
  const writes = between(useFilm, 'const setKeyframe = useCallback', 'const removeKeyframe = useCallback');
  assert.match(writes, /setKeyframeInChain\(chain, instId, key, t, value\)/);
  assert.match(writes, /commitChain\(loc, next, 'effects\.step\.keyframe'\)/);
  const removes = between(useFilm, 'const removeKeyframe = useCallback', 'const record = useCallback');
  assert.match(removes, /removeKeyframeInChain\(chain, instId, key, t\)/);
  assert.match(removes, /commitChain\(loc, next, 'effects\.step\.keyframe'\)/);
});

test('the animation switch is one undoable edit through setParamAnimationInChain', () => {
  const block = between(useFilm, 'const setParamAnimation = useCallback', 'const setKeyframeEasing = useCallback');
  assert.match(block, /setParamAnimationInChain\(chain, instId, key, enabled\)/);
  assert.match(block, /commitChain\(loc, next, 'effects\.step\.animation'\)/);
});

test('the preview evaluates a keyframed chain at the playhead’s source second', () => {
  const preview = between(useFilm, 'const previewFx = useCallback', 'const setKeyframe = useCallback');
  assert.match(preview, /at\?: number/);
  /* M3-8: the editor no longer composes the look itself — it reads the one composer the scopes read too, and that
     composer is where the chain is evaluated at the playhead's source second. */
  assert.match(preview, /composedLookOf\(hit\.clip as unknown as CompareClip, chain, at\)/);
  assert.match(compare, /const shown = typeof at === 'number' && Number\.isFinite\(at\) \? chainAt\(chain, sourceTimeOf\(clip, at\)\) : chain;/);
});

test('the panel writes keyframes at the playhead and previews the chain at that second', () => {
  assert.match(panel, /if \(add\) actions\.setKeyframe\?\.\(loc, inst\.id, key, atSource, value\)/);
  assert.match(panel, /actions\.removeKeyframe\?\.\(loc, inst\.id, key, atSource\)/);
  assert.match(panel, /setKeyframeInChain\(next, instId, key, atSource, value\)/);
  assert.match(panel, /actions\.previewFx\(loc, next, atFilm\)/);
  assert.match(panel, /<KeyframeDock[^>]*onSeek=\{\(sourceT\) => \{[\s\S]*?actions\.seekTo\?\.\(filmTimeOf\(clip, sourceT\)\)/);
});

test('the dock deletes a frame through the same edit the diamond writes', () => {
  assert.match(dock, /onRemove\?: \(t: number\) => void/);
  assert.match(dock, /event\.altKey/);
  assert.match(dock, /onContextMenu/);
  assert.match(panel, /actions\.removeKeyframe\(loc, keySel\.instId, keySel\.key, sourceT\)/);
  assert.match(panel, /onRemove=\{actions\.removeKeyframe \? removeSelectedFrame : undefined\}/);
});

test('the selected chain repaints on commit and paused scrubbing without repainting a static chain every frame', () => {
  assert.match(project, /setKeyframe: film\.fx\.setKeyframe/);
  assert.match(project, /removeKeyframe: film\.fx\.removeKeyframe/);
  assert.match(project, /time: \(\) => player\.current\.time\(\)/);
  /* the slice ends at the playing effect's own dependency line, so the paused effect's one is inside it */
  const repaint = between(project, 'const fxShownLoc =', '}, [fxShownLoc, playing, film.rev, compareView]);');
  assert.match(repaint, /if \(!fxShownLoc\) return;/);
  assert.match(repaint, /const animated = chainHasKeyframes\(chain\);/);
  assert.match(repaint, /if \(playing && animated\) return;/);
  /* M3-8: the before side of the comparison hands the painter no chain at all */
  assert.match(repaint, /previewFx\(fxShownLoc, compareView === 'before' \? null : chain, playing \? undefined : timeMs \/ 1000, playing\)/);
  assert.match(repaint, /\}, \[fxShownLoc, playing \? undefined : timeMs, playing, film\.rev, compareView\]\);/);
  assert.match(project, /fxAnimations=\{fxExportAnimations\}/);
});

test('an animated chain keeps painting while the player runs, without recording a live look', () => {
  const playing = between(project, 'E-13, playing:', '}, [fxShownLoc, playing, film.rev, compareView]);');
  assert.match(playing, /requestAnimationFrame\(paint\)/);
  assert.match(playing, /previewFx\(fxShownLoc, compareView === 'before' \? null : chain, player\.current\.time\(\), true\)/);
  assert.match(playing, /previewFx\(fxShownLoc, null\)/, 'stopping hands the picture back to the committed look');
  assert.match(useFilm, /transient\?: boolean/);
  assert.match(stage, /if \(!transient\) setLookLive/);
});

test('the export request carries the animations beside the patches', () => {
  assert.match(center, /const animations = withCss \? props\.fxAnimations\?\.\(\) \?\? \[\] : \[\];/);
  assert.match(center, /\.\.\.\(animations\.length \? \{ fxAnimations: animations \} : \{\}\)/);
  assert.match(exports, /const fxAnimations = job\.ask\.fxAnimations \?\? \[\];/);
  assert.match(exports, /\.\.\.\(fxAnimations\.length \? \{ fxAnimations \} : \{\}\)/);
});

test('the renderer creates the animations on the clip elements and holds them on the film’s clock', () => {
  assert.match(timeline, /window\.__filmFxAnimations = \(animations\) =>/);
  assert.match(timeline, /c\.el\.animate\(frames, \{ duration: Math\.max\(1, item\.duration \* 1000\), fill: 'both', easing: 'linear' \}\)\.pause\(\)/);
  assert.match(render, /window\.__filmFxAnimations\?\.\(list\), opts\.fxAnimations/);
  assert.match(host, /window\.__filmFxAnimations\?\.\(list\), animations/);
  assert.match(exports, /\.\.\.\(fxAnimations\.length \? \{ animations: fxAnimations \} : \{\}\)/);
});
