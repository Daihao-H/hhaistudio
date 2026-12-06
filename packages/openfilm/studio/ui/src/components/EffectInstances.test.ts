import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const card = read('./effects/EffectCard.tsx');
const panel = read('./effects/EffectChainPanel.tsx');
const param = read('./effects/EffectParamControl.tsx');
const film = read('../editor/use-film.ts');
const project = read('./ProjectView.tsx');
const locales = ['en', 'zh-CN', 'es', 'ja', 'ko'].map((name) => ({
  name, source: read(`../i18n/${name}.ts`),
}));

test('instance labels have an inline editor and commit once through the chain bridge', () => {
  assert.match(card, /data-fx-card-label=\{inst\.label \?\? ''\}/);
  assert.match(card, /data-fx-label=""/);
  assert.match(card, /event\.key === 'Enter'[\s\S]*?commitRename\(\)/);
  assert.match(card, /event\.key === 'Escape'[\s\S]*?setEditingLabel\(false\)/);
  assert.match(card, /onBlur=\{commitRename\}/);
  assert.match(panel, /setLabel\(chain, inst\.id, label\)/);
  assert.match(panel, /const next = setLabel\(chain, inst\.id, label\)/);
  assert.match(panel, /if \(next !== chain\) actions\.commitChain\(loc, next, 'effects\.step\.rename'\)/);
});

test('instance add, toggle, remove and reorder keep their one-commit undo bridges', () => {
  assert.match(panel, /actions\.toggleEffect\(loc, inst\.id\)/);
  assert.match(panel, /actions\.removeEffect\(loc, inst\.id\)/);
  assert.match(panel, /actions\.reorderEffects\(loc, from, to\)/);
  assert.match(panel, /actions\.addEffectAt\?\.\(loc, payload\.effectId, index, preId\)/);
  const commit = film.slice(film.indexOf('const commitChain = useCallback'), film.indexOf('const addEffect = useCallback'));
  assert.match(commit, /void edit\(\[\{ op: 'fields', clip: hit\.id, fields: \{ fx: chainToField\(chain\) \} \}\], label\)/);
  assert.match(film, /removeFx\(getChain\(loc\), instId\), 'effects\.step\.remove'/);
  assert.match(film, /reorderFx\(getChain\(loc\), from, to\), 'effects\.step\.reorder'/);
});

test('animation switches are visible for every animatable parameter and disabled with reasons at boundaries', () => {
  assert.match(card, /animatable: isAnimatableParam\(spec\)/);
  assert.match(param, /const animatable = keyframe\.animatable/);
  assert.match(param, /data-fx-animation=\{keyframe\.count === 0 \? 'empty'/);
  assert.match(param, /disabled=\{disabled \|\| keyframe\.count === 0\}/);
  assert.match(param, /effects\.keyframe\.notAnimatable/);
  assert.match(param, /effects\.keyframe\.noFrames/);
  assert.match(param, /disabled data-fx-animation="blocked"/);
});

test('previous and next select the exact frame time before seeking through the shared store', () => {
  assert.match(card, /keyframes\.onSelect\(spec\.key, neighbors\.prev\.t\)/);
  assert.match(card, /keyframes\.onSeek\(neighbors\.prev\.t\)/);
  assert.match(card, /keyframes\.onSelect\(spec\.key, neighbors\.next\.t\)/);
  assert.match(card, /keyframes\.onSeek\(neighbors\.next\.t\)/);
  assert.match(panel, /setKeyframeSelection\(\{[\s\S]*?\.\.\.\(at != null \? \{ at \} : \{\}\)/);
  assert.match(panel, /sharedSelection\.at != null \? \{ t: sharedSelection\.at \}/);
  assert.match(param, /disabled=\{disabled \|\| !keyframe\.hasPrev\}/);
  assert.match(param, /disabled=\{disabled \|\| !keyframe\.hasNext\}/);
});

test('clearing frames reaches the edit bridge and removes the selected curve time', () => {
  assert.match(param, /data-fx-keyframe-clear=""/);
  assert.match(card, /keyframes\.onClear!\(spec\.key\)/);
  assert.match(panel, /actions\.clearKeyframes\?\.\(loc, inst\.id, key\)/);
  assert.match(film, /clearKeyframesInChain\(chain, instId, key\)/);
  assert.match(film, /if \(next !== chain\) commitChain\(loc, next, 'effects\.step\.keyframe'\)/);
  assert.match(project, /clearKeyframes: film\.fx\.clearKeyframes/);
  assert.match(panel, /sel\.instId === inst\.id && sel\.key === key \? \{ instId: inst\.id, key \}/);
});

test('all five locales provide rename, history and animation-boundary labels', () => {
  for (const { name, source } of locales) {
    assert.match(source, /card:\s*\{[\s\S]*?rename:/, `${name}: rename action`);
    assert.match(source, /step:\s*\{[\s\S]*?rename:[\s\S]*?animation:[\s\S]*?keyframe:/, `${name}: history labels`);
    assert.match(source, /notAnimatable:/, `${name}: blocked reason`);
    assert.match(source, /noFrames:/, `${name}: empty reason`);
  }
});
