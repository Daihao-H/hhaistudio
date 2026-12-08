/**
 * M3-8's wiring, as the source has it: the before/after comparison is a view in ProjectView, the scopes are given the
 * frame and the look the player's painter really puts on screen, and nothing on that path reaches an edit.
 *
 * `ColorCompare.render.test.ts` says what a browser draws when the toggle is pressed; this file says the wiring the
 * browser cannot show — above all that flipping the comparison has no route to `edit()`, to a committed chain or to
 * any api that is not a read (TR-M3-8.1).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const view = readFileSync(new URL('../ProjectView.tsx', import.meta.url), 'utf8');
const film = readFileSync(new URL('../../editor/use-film.ts', import.meta.url), 'utf8');
const panel = readFileSync(new URL('./ScopesPanel.tsx', import.meta.url), 'utf8');
const compare = readFileSync(new URL('../../lib/effects/color-compare.ts', import.meta.url), 'utf8');

/** Every `<ScopesPanel …` in ProjectView, as the text that follows it. */
const mounts = (): string[] => {
  const out: string[] = [];
  let at = view.indexOf('<ScopesPanel');
  while (at >= 0) {
    out.push(view.slice(at, at + 420));
    at = view.indexOf('<ScopesPanel', at + 1);
  }
  return out;
};

test('the comparison is a view of its own, and it starts on the graded side', () => {
  assert.match(view, /const \[compareView, setCompareView\] = React\.useState<CompareView>\('after'\)/);
  assert.match(view, /import \{ otherCompareView, paintedLookOf, scopeFrameMs, type CompareClip, type CompareView \} from '@\/lib\/effects\/color-compare\.ts'/);
  /* the picture's own toggle: a view of the clip in hand, and nothing to switch when no clip is in hand */
  assert.match(view, /aria-pressed=\{compareView === 'before'\}/);
  assert.match(view, /data-compare-view=\{compareView\}/);
  assert.match(view, /onClick=\{\(\) => setCompareView\(\(view\) => otherCompareView\(view\)\)\}/);
  assert.match(view, /disabled=\{!fxShownLoc\}/);
});

test('the scopes are given the frame the player shows and the look it paints', () => {
  /* the frame: the source second on screen, retime and curve included — not the film second.
     The call site hands the file's own length over (the timeline's `c.native`), as the player holds it: without it
     an untrimmed clip cannot be timed at all. This group pins the *wiring*; the *value* is pinned by
     `color-compare.test.ts`'s `scopeFrameMs` case and by the render fixture, which read the same frame (QA L3-02) */
  assert.match(view, /ms: scopeFrameMs\(\{/);
  assert.match(view, /nativeSec: under\.nativeSec,/);
  assert.match(view, /sourceDurMs: under\.sourceDurMs,/);
  assert.match(view, /probedMs: facts\.get\(under\.src\)\?\.durationMs,/);
  assert.match(view, /fallbackMs: Math\.max\(0, Math\.round\(timeMs - under\.startMs \+ \(under\.inMs \?\? 0\)\)\),/);
  /* the look: what the painter has on that clip right now, on the side the comparison is on */
  assert.match(view, /style: paintedLookOf\(\{ clip: clip as CompareClip \| undefined, filmMs: timeMs, view: compareView, painted \}\)/);
  assert.match(view, /const painted = Boolean\(clip\?\.id\) && selectedBlocks\[0\]\?\.clipId === clip\?\.id;/);
  /* and the picture itself: the before side is painted with no chain at all, paused and while playing */
  assert.match(view, /film\.fx\.previewFx\(fxShownLoc, compareView === 'before' \? null : chain, playing \? undefined : timeMs \/ 1000, playing\)/);
  assert.match(view, /film\.fx\.previewFx\(fxShownLoc, compareView === 'before' \? null : chain, player\.current\.time\(\), true\)/);
});

test('every mount of the panel shows the side the picture shows, and hands the toggle to the view state', () => {
  const all = mounts();
  assert.equal(all.length, 3, 'the workspace pane, the satellite and the floating dialog');
  for (const mount of all) {
    assert.match(mount, /view=\{compareView\}/, `the panel is told the side: ${mount.slice(0, 80)}`);
    assert.match(mount, /\{\.\.\.\(fxShownLoc \? \{ onView: setCompareView \} : \{\}\)\}/, `the toggle is the view state: ${mount.slice(0, 80)}`);
  }
  /* the panel marks what it is reading, so a person (and a test) can see which side and which frame */
  assert.match(panel, /data-scopes-view=\{view\}/);
  assert.match(panel, /data-scopes-frame=\{source \? String\(source\.ms\) : ''\}/);
  assert.match(panel, /data-scopes-side=\{side\}/);
  assert.match(panel, /\{view === 'before' \? <span data-scopes-before-note=""/);
});

test('the before side reads the clip’s own style, never the composed look', () => {
  assert.match(panel, /view\?: CompareView;/);
  assert.match(panel, /onView\?: \(view: CompareView\) => void;/);
  /* the look comes from the one module both the painter and the scopes read */
  assert.match(panel, /import \{ COMPARE_VIEWS, type CompareView \} from '@\/lib\/effects\/color-compare\.ts'/);
  assert.match(panel, /style: source\.style,/);
});

test('flipping the comparison writes nothing: no parameter, no chain, no document (TR-M3-8.1)', () => {
  /* every line that mentions the view — the state and the setter alike, so a write hidden on the setter's own line
     is caught too: none of them edits, commits a chain or calls the server */
  for (const line of view.split('\n')) {
    if (!/compareView/i.test(line)) continue;
    assert.doesNotMatch(line, /\bedit\(|commitChain|onEditOps|chainToField|api\.(?!scopes)/, `the comparison never writes: ${line.trim()}`);
  }
  /* the painter's side: previewing composes a look and hands it to the painter, and never reaches edit() */
  const start = film.indexOf('const previewFx = useCallback');
  assert.ok(start > 0, 'the preview entry is there');
  const block = film.slice(start, film.indexOf('}, [fxClipAt]);', start));
  assert.match(block, /fxPreview\.current\?\.\(loc, composedLookOf\(hit\.clip as unknown as CompareClip, chain, at\), transient\)/);
  assert.match(block, /if \(!chain\) \{ fxPreview\.current\?\.\(loc, null, transient\); return; \}/);
  assert.doesNotMatch(block, /\bedit\(|commitChain|chainToField/, 'a preview is not an edit');
  /* and the shared composer itself is the same one the scopes read */
  assert.match(film, /composedLookOf/);
});

test('the scope’s frame source is the player’s own pair, remap and source page included (I-M3-8-01, I-M3-8-02)', () => {
  /* QA L2-04: this group pins the *way* it is written, so it only guards against "the old way" coming back; the
     behaviour itself is pinned by the shape cases and the matrix in `color-compare.test.ts` and by the render test */
  /* the player's own span and seek: film-doc.mjs's clipSpan + sourceAt — the pair src/timeline.mjs builds and
     seeks with (timeline.mjs:1214 / 1639), so a remapped clip is read at the frame on screen */
  assert.match(compare, /import \{ clipSpan, kindOf, sourceAt \} from '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/src\/film-doc\.mjs'/);
  assert.match(compare, /clipSpan\(/);
  assert.match(compare, /sourceAt\(span, filmSec - at, clip, native\)/);
  /* the file's own length is the player's `c.native` (timeline.mjs:1214), not the trim's end: a clip with no trim
     of its own is timed by the file's length, and a clip whose trim cannot be timed takes the player's way out */
  assert.doesNotMatch(compare, /clipSpan\(clip[^)]*time\?\.\[1\]/, 'the frame is not timed by the trim alone');
  assert.match(compare, /native !== undefined && \(kind === 'sound' \|\| kind === 'video'\)/,
    "the player's own way out when a clip cannot be timed (timeline.mjs:1215-1222)");
  /* and it is that pair, not the keyframe engine's own: the keyframe clock is the grade's, not the frame's */
  assert.doesNotMatch(compare, /const seconds = sourceTimeOf\(clip,/, 'the frame is not read on the keyframe clock');
});
