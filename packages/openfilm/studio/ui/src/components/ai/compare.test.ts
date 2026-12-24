/**
 * 前后对比: the divider itself, and where the canvas puts it.
 *
 * The slider is the same one the AI page used to draw (and that the make node's panel still draws): two pictures one
 * over the other with a divider between them. What is checked here too is the canvas's own way in — an upscaled or
 * edited picture is compared on its node, against the picture it was made from, with a switch that says which is
 * shown; the switch is one for the whole canvas and is remembered (components/canvas/compare.ts).
 *
 * There is no browser here: what is drawn is read as it is written.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const near = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const slider = read('CompareSlider.tsx');
const nodes = near('canvas/nodes.tsx');
const compare = near('canvas/compare.ts');
const panels = near('canvas/panels.tsx');

test('two pictures are compared one over the other, with a divider that can be dragged and moved with the keys', () => {
  assert.match(slider, /data-ai-compare-slider/);
  /* both pictures are drawn, one over the other */
  assert.equal((slider.match(/<img/g) ?? []).length, 2);
  /* the upper one is cut to the side of the divider */
  assert.match(slider, /clipPath/);
  assert.match(slider, /inset\(/);
  /* the divider is dragged with the pointer and moved with the keys */
  assert.match(slider, /onPointerDown/);
  assert.match(slider, /ArrowLeft/);
  assert.match(slider, /ArrowRight/);
});

test('the canvas compares on the node: what was made, against what it was made from', () => {
  /* the node draws the slider itself, so the two can be looked at without leaving the canvas */
  assert.match(nodes, /import \{ CompareSlider \} from '\.\.\/ai\/CompareSlider';/);
  assert.match(nodes, /<CompareSlider before=\{before!\} after=\{after!\}/);
  /* an upscaled clip is compared as two clips that play together */
  assert.match(nodes, /import \{ CompareVideo \} from '\.\.\/ai\/CompareVideo';/);
  assert.match(nodes, /<CompareVideo before=\{before!\} after=\{after!\}/);
  assert.match(nodes, /kind === 'video'/);
  /* the switch sits on the card, in the canvas, and says which of the two is shown */
  assert.match(nodes, /data-canvas-compare=\{on \? 'on' : 'off'\}/);
  assert.match(nodes, /onClick=\{\(event\) => \{ event\.stopPropagation\(\); setOn\(!on\); \}\}/);
  /* the picture before is the one wired in, the picture after is what the node made */
  assert.match(nodes, /const sourcePicture = data\.make === 'image' \? board\.inputs\(id\)\.find\(\(i\) => i\.media === 'image' && i\.path\)\?\.path : undefined;/);
  assert.match(nodes, /const sourceInput = data\.tool === 'upscale' \? board\.inputs\(id\)\.find\(\(i\) => i\.path && \(i\.media === 'image' \|\| i\.media === 'video'\)\) : undefined;/);
  assert.match(nodes, /const after = data\.make === 'image' \? mediaUrl\(board, data\.path\) : undefined;/);
  assert.match(nodes, /const after = data\.tool === 'upscale' && !mesh \? mediaUrl\(board, data\.path, resultKind\) : undefined;/);
  /* a node with only one picture has nothing to compare: the switch is not drawn, and nothing claims it */
  assert.match(nodes, /const comparable = Boolean\(before && after\);/);
  /* the webp/png a job writes may not be in the file list yet: the made-file route is asked for it then */
  assert.match(nodes, /api\.canvasMadeFile\(board\.projectId, \{ path, make, at: 0 \}\)/);
});

test('the switch is one for the whole canvas, and the choice is kept', () => {
  assert.match(compare, /const KEY = 'openfilm\.canvas\.compare';/);
  assert.match(compare, /localStorage\.setItem\(KEY, on \? '1' : '0'\)/);
  /* before there is a choice of their own the comparison is what is shown: a thing made from a picture is judged
     against that picture */
  assert.match(compare, /stored === null \? true : stored === '1'/);
  /* every node hears it, so one switch turns them all */
  assert.match(compare, /for \(const listener of listeners\) listener\(on\);/);
});

test('the make node panel keeps its own comparison too, for the picture it is set to make', () => {
  assert.match(panels, /<CompareSlider before=\{urlOfPicture\(pictureInputs\[0\]\.path\)!\}/);
  assert.match(panels, /canvas\.make\.compareShow/);
});
