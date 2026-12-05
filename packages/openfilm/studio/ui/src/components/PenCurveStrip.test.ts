import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./PenCurveStrip.tsx', import.meta.url), 'utf8');

test('the pen strip adapts opacity/volume and defaults A/V clips to opacity', () => {
  assert.match(source, /penChannelOf\(clip, keyframes, kind, durationSec\)/);
  assert.match(source, /if \(visual && audible\) return \['opacity', 'volume'\]/);
  assert.match(source, /useState<PenCurveKind>\(choices\[0\] \?\? 'opacity'\)/);
  assert.match(source, /block\.ownAudio/);
});

test('volume drawing uses the remap-aware film/source adapters', () => {
  assert.match(source, /penSecondsAtFilmMs\(block, clip, shown, leftMs \+ x \/ pxPerMs\)/);
  assert.match(source, /penFilmMsAtSecond\(block, clip, shown, point\.at\)/);
  assert.doesNotMatch(source, /channelSecondsOf\(/);
});

test('a freehand stroke is one normalized commit on pointer release', () => {
  assert.match(source, /kind: 'draw'[\s\S]*samples:/);
  assert.match(source, /penStrokePoints\(shown, held\.samples, durationSec, clip\)/);
  assert.match(source, /if \(write && held\.moved\)/);
  assert.equal((source.match(/void commit\(\{ \.\.\.shown, points \}\)/g) ?? []).length >= 1, true);
  assert.doesNotMatch(source, /onCommit\([^)]*samples/);
});

test('Ctrl/⌘ click inserts, point drag commits once, and Escape cancels the active gesture', () => {
  assert.match(source, /event\.ctrlKey \|\| event\.metaKey/);
  assert.match(source, /const value = channelValueAt\(shown, at, clip\)/);
  assert.match(source, /Math\.abs\(point\.y - yOfValue\(value\)\) > HIT/);
  assert.match(source, /insertPenPoint\(shown, shown\.points, at, value, durationSec, clip\)/);
  assert.match(source, /kind: 'drag'[\s\S]*before:/);
  assert.match(source, /movePenPoint\(shown, held\.before, held\.index/);
  assert.match(source, /event\.key === 'Escape'[\s\S]*gesture\.current[\s\S]*cancel\(\)/);
  assert.match(source, /stopImmediatePropagation\(\)/);
});

test('the context menu puts Delete first and interpolation in a submenu; endpoints stay protected', () => {
  assert.match(source, /id: 'delete'[\s\S]*id: 's1'[\s\S]*id: 'ease'[\s\S]*submenu:/);
  assert.match(source, /menu\.index <= 0 \|\| menu\.index >= shown\.points\.length - 1/);
  assert.match(source, /removePenPoint\(shown\.points, menu\.index\)/);
  assert.match(source, /penEasesOf\(shown\)/);
});

test('Delete is consumed by the strip even when the selected endpoint cannot be removed', () => {
  assert.match(source, /event\.preventDefault\(\); event\.stopImmediatePropagation\(\);\s*const next = removePenPoint\(shown\.points, selected\)/);
});
