import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** E-15 wiring: the curve arithmetic is tested in lib/effects/curve.test.ts; this checks the editor really writes it. */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const between = (source: string, from: string, to: string): string => {
  const start = source.indexOf(from);
  assert.ok(start >= 0, `${from} is there`);
  const end = source.indexOf(to, start);
  assert.ok(end > start, `${to} follows ${from}`);
  return source.slice(start, end);
};

const useFilm = read('./use-film.ts');
const panel = read('../components/effects/EffectChainPanel.tsx');
const project = read('../components/ProjectView.tsx');
const editor = read('../components/effects/CurveEditor.tsx');

test('a curve write is one edit, through the same chain helper as a keyframe', () => {
  const write = between(useFilm, 'const setKeyframeEasing = useCallback', 'const record = useCallback');
  assert.match(write, /setEasingInChain\(chain, instId, key, t, easing\)/);
  assert.match(write, /commitChain\(loc, next, 'effects\.step\.curve'\)/);
  assert.equal(write.match(/commitChain\(/g)?.length, 1, 'one commit per write, never a second silent write');
});

test('the curve editor opens on the frame the dock picked and commits its easing', () => {
  assert.match(panel, /<CurveEditor[^>]*onEasing=\{\(easing\) => actions\.setKeyframeEasing\?\.\(loc, selectedInst\.id, keySel\.key, selectedPoint\.t, easing\)\}/s);
  assert.match(panel, /selectedPoints\.find\(\(point\) => Math\.abs\(point\.t - keySel\.t!\) <= 1e-3\)/);
  assert.match(panel, /setKeySel\(\(sel\) => \(sel \? \{ \.\.\.sel, t: sourceT \} : sel\)\)/);
  assert.match(project, /setKeyframeEasing: film\.fx\.setKeyframeEasing/);
});

test('dragging a handle reads and writes through the pure curve helpers', () => {
  assert.match(editor, /const curve = draft \?\? curveOfPoint\(point\);/);
  assert.match(editor, /setDraft\(withHandle\(curve, dragging\.current, x, y\)\)/);
  assert.match(editor, /if \(draft\) onEasing\(\{ curve: draft \}\);/);
  assert.match(editor, /onClick=\{\(\) => \{ setDraft\(null\); onEasing\(\{ ease: name \}\); \}\}/);
});
