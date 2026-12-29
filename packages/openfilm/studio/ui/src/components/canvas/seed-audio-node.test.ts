/*
 * The canvas's Seed Audio entry: a kind of its own (lib/canvas), in the add menu, drawn by the workbench the AI page
 * opens (not a copy of its form), and with no key of its own — a service not connected yet says where to connect it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../../i18n/en.ts';
import { es } from '../../i18n/es.ts';
import { ja } from '../../i18n/ja.ts';
import { ko } from '../../i18n/ko.ts';
import { zhCN } from '../../i18n/zh-CN.ts';

const canvasLib = readFileSync(new URL('../../lib/canvas.ts', import.meta.url), 'utf8');
const menus = readFileSync(new URL('./menus.tsx', import.meta.url), 'utf8');
const nodes = readFileSync(new URL('./nodes.tsx', import.meta.url), 'utf8');
const panels = readFileSync(new URL('./panels.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../library/seed-audio/SeedAudioPanel.tsx', import.meta.url), 'utf8');

/** a word that is there and says something (not an absent leaf read through String()) */
const said = (value: unknown) => typeof value === 'string' && value.trim().length > 0;

test('the canvas knows Seed Audio as a kind that makes a sound, and not as a kind that takes a seed', () => {
  assert.match(canvasLib, /MAKE_KINDS = \[[^\]]*'seed-audio'/);
  assert.match(canvasLib, /'seed-audio': 'audio'/);
  const seeds = /SEED_KINDS = \[([^\]]*)\]/.exec(canvasLib)?.[1] ?? '';
  assert.equal(seeds.includes('seed-audio'), false, 'Seed Audio asks with its own request, which has no --seed');
});

test('the add menu offers Seed Audio, and a node of it has an icon', () => {
  assert.match(menus, /\['note', 'image', 'music', 'video', 'seed-audio', 'upscale', 'model3d', 'blood', 'cut'\]/);
  assert.match(nodes, /'seed-audio': Waves/);
});

test('a Seed Audio node draws the workbench itself, and its result becomes the node', () => {
  assert.match(panels, /import \{ SeedAudioPanel, type SeedAudioMade \} from '\.\.\/library\/seed-audio\/SeedAudioPanel'/);
  assert.match(panels, /data\.make === 'seed-audio'[\s\S]*<SeedAudioMakePanel/);
  assert.match(panels, /<SeedAudioPanel[^>]*stacked/);
  assert.match(panels, /onMade=\{keep\}/);
  assert.match(panels, /board\.setData\(id, \{[\s\S]*?path: made\.path,[\s\S]*?versions:/);
  /* the request stays the workbench's own: the canvas panel does not make a second, generic one */
  assert.doesNotMatch(panels, /api\.make\([^\n]*seed-audio/);
});

test('with no service connected the panel says so and points at Settings; no key is written in the code', () => {
  /* the workbench's own hint and its Settings button, which the canvas panel hands to board.openSettings (Models) */
  assert.match(panel, /t\('seedAudio\.connectHint'\)/);
  assert.match(panel, /onOpenSettings\?\.\('doubao-ark'\)/);
  assert.match(panels, /onOpenSettings=\{\(\) => board\.openSettings\(\)\}/);
  /* no key, and no made-up one: the service's own env var is named by the server, not spelled here */
  assert.doesNotMatch(panels, /ARK_API_KEY/);
  assert.doesNotMatch(panels, /sk-[A-Za-z0-9]{8,}/);
});

test('all five languages name the Seed Audio node, and the missing-service hint', () => {
  for (const [lang, words] of Object.entries({ en, es, ja, ko, zhCN })) {
    const canvas = (words as { canvas: { make: Record<string, unknown>; titles: Record<string, unknown>; noteFor: Record<string, unknown> } }).canvas;
    const seedAudio = (words as { seedAudio: Record<string, unknown> }).seedAudio;
    assert.ok(said(canvas.make['seed-audio']), `${lang}: canvas.make.seed-audio`);
    assert.ok(said(canvas.titles['seed-audio']), `${lang}: canvas.titles.seed-audio`);
    assert.ok(said(canvas.noteFor['seed-audio']), `${lang}: canvas.noteFor.seed-audio`);
    assert.ok(said(seedAudio.connectHint), `${lang}: seedAudio.connectHint`);
    assert.ok(said(seedAudio.connect), `${lang}: seedAudio.connect`);
  }
});
