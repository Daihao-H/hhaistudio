import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOOD_SIZE, bloodFilmOf, bloodParamsOf, bloodQualityOf, MAKE_MEDIA, canvasId, canvasKey, copyOf, emptyHistory, inputsChanged, inputsKey, inputsOf, isStale, makeName, makeRequest, modesFor, nextOrder, readCanvasDoc, redo, remember, reorder, undo, withVersion,
} from './canvas.ts';

test('a board as sent is read node by node: notes and files, and edges between nodes it has', () => {
  assert.deepEqual(readCanvasDoc({
    nodes: [
      { id: 'a', x: 1, y: 2, w: 240, h: 140, text: 'Open on the city' },
      { id: 'b', x: 300, y: 0, path: 'assets/dawn.mp4' },
      { id: 'b', x: 0, y: 0, text: 'twice' },
      { id: 'c', x: 'far', y: 0, text: 'nowhere' },
      { id: 'd', x: 0, y: 0 },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }, { id: 'e2', from: 'a', to: 'gone' }, null],
  }), {
    nodes: [{ id: 'a', x: 1, y: 2, w: 240, h: 140, text: 'Open on the city' }, { id: 'b', x: 300, y: 0, path: 'assets/dawn.mp4' }],
    edges: [{ id: 'e1', from: 'a', to: 'b' }],
  });
  assert.deepEqual(readCanvasDoc(null), { nodes: [], edges: [] });
});

test('two boards that say the same have one key; ids are new each time', () => {
  const doc = { nodes: [{ id: 'a', x: 0, y: 0, text: '' }], edges: [] };
  assert.equal(canvasKey(doc), canvasKey(structuredClone(doc)));
  assert.notEqual(canvasKey(doc), canvasKey({ ...doc, nodes: [{ ...doc.nodes[0]!, x: 1 }] }));
  assert.notEqual(canvasId('n'), canvasId('n'));
  assert.match(canvasId('e'), /^e/);
});

test('a group is read with its color, a node with its group', () => {
  assert.deepEqual(readCanvasDoc({ nodes: [
    { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'Opening', color: 'teal' },
    { id: 'a', x: 10, y: 20, text: 'in it', parent: 'g' },
  ], edges: [] }).nodes, [
    { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'Opening', color: 'gray' },
    { id: 'a', x: 10, y: 20, parent: 'g', text: 'in it' },
  ]);
});

test('undo goes back to the board before each change, redo forward again; a new change ends the redos', () => {
  const a = { nodes: [], edges: [] };
  const b = { nodes: [{ id: 'n', x: 0, y: 0, text: '' }], edges: [] };
  const c = { nodes: [{ id: 'n', x: 5, y: 0, text: '' }], edges: [] };
  let h = remember(emptyHistory(), a);
  h = remember(h, b);
  assert.equal(remember(h, b).past.length, 2, 'the same board twice is one step');
  const back = undo(h, c)!;
  assert.deepEqual(back.doc, b);
  const back2 = undo(back.history, back.doc)!;
  assert.deepEqual(back2.doc, a);
  assert.equal(undo(back2.history, back2.doc), null);
  const fwd = redo(back2.history, back2.doc)!;
  assert.deepEqual(fwd.doc, b);
  assert.deepEqual(redo(fwd.history, fwd.doc)!.doc, c);
  assert.deepEqual(remember(fwd.history, b).future, []);
});

test('a copy is new nodes with their edges between them, a group with what is in it', () => {
  const doc = {
    nodes: [
      { id: 'g', x: 0, y: 0, w: 400, h: 300, group: 'G', color: 'blue' as const },
      { id: 'a', x: 10, y: 20, text: 'a', parent: 'g' },
      { id: 'b', x: 500, y: 0, path: 'assets/b.mp4' },
      { id: 'c', x: 900, y: 0, text: 'c' },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }, { id: 'e2', from: 'b', to: 'c' }],
  };
  const copy = copyOf(doc, new Set(['g', 'b']), { x: 40, y: 40 });
  assert.equal(copy.nodes.length, 3);
  const [g, a, b] = copy.nodes;
  assert.deepEqual({ x: g!.x, y: g!.y, group: g!.group }, { x: 40, y: 40, group: 'G' });
  assert.deepEqual({ x: a!.x, y: a!.y, parent: a!.parent }, { x: 10, y: 20, parent: g!.id }, 'in its copied group, where it was');
  assert.deepEqual({ x: b!.x, path: b!.path }, { x: 540, path: 'assets/b.mp4' });
  assert.ok(copy.nodes.every((n) => !['g', 'a', 'b'].includes(n.id)));
  assert.deepEqual(copy.edges.map((e) => [e.from, e.to]), [[a!.id, b!.id]], 'only the edges between copies');
});

test('a making node is read with what it made; the one shown is one of them, the last when it names none', () => {
  const [n] = readCanvasDoc({ nodes: [{ id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', opts: { sec: 6, frames: true, odd: 1 },
    versions: ['assets/video/a.mp4', 'assets/video/b.mp4', 3], path: 'assets/video/elsewhere.mp4', made: 'k', by: { agent: 'codex', session: 's1' } }], edges: [] }).nodes;
  assert.deepEqual(n, { id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', opts: { sec: 6, frames: true },
    versions: ['assets/video/a.mp4', 'assets/video/b.mp4'], path: 'assets/video/b.mp4', made: 'k', by: { agent: 'codex', session: 's1' } });
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'm', x: 0, y: 0, make: 'hologram' }], edges: [] }).nodes, []);
});

test('what is wired into a node comes in its edges\' order; words and pictures, what a node made too', () => {
  const doc = {
    nodes: [
      { id: 'n1', x: 0, y: 0, text: 'cold blue dawn' },
      { id: 'n2', x: 0, y: 0, text: '  ' },
      { id: 'f1', x: 0, y: 0, path: 'assets/a.png' },
      { id: 'f2', x: 0, y: 0, path: 'assets/x.zip' },
      { id: 'm1', x: 0, y: 0, make: 'image' as const, versions: ['assets/image/b.png'], path: 'assets/image/b.png' },
      { id: 'v', x: 0, y: 0, make: 'video' as const, prompt: 'a slow push in' },
    ],
    edges: [
      { id: 'e1', from: 'f1', to: 'v', order: 1 }, { id: 'e2', from: 'n1', to: 'v', order: 0 }, { id: 'e3', from: 'm1', to: 'v' },
      { id: 'e4', from: 'n2', to: 'v' }, { id: 'e5', from: 'f2', to: 'v' }, { id: 'e6', from: 'v', to: 'n1' },
    ],
  };
  const mediaOf = (p: string) => (p.endsWith('.png') ? 'image' as const : null);
  const inputs = inputsOf(doc, 'v', mediaOf);
  assert.deepEqual(inputs, [{ from: 'n1', text: 'cold blue dawn' }, { from: 'f1', path: 'assets/a.png', media: 'image' }, { from: 'm1', path: 'assets/image/b.png', media: 'image' }]);
  const v = doc.nodes[5] as typeof doc.nodes[5] & { make: 'video' };
  assert.deepEqual(makeRequest(v, inputs, 'push'), {
    verb: 'video', unused: 0,
    args: { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '5', 'input-reference': ['assets/a.png', 'assets/image/b.png'] },
  });
  assert.deepEqual(makeRequest({ ...v, opts: { frames: true, sec: 99, ratio: '9:16' } }, inputs, 'push').args,
    { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '30', 'aspect-ratio': '9:16', 'first-frame': 'assets/a.png', 'last-frame': 'assets/image/b.png' });
  assert.deepEqual(makeRequest({ ...v, make: 'image' }, inputs, 'still').args,
    { out: 'still', prompt: 'cold blue dawn\n\na slow push in', ratio: '16:9', ref: ['assets/a.png', 'assets/image/b.png'] }, 'a picture is made from the pictures wired in');
  /* within what the model makes */
  const heygen = { ratios: ['16:9', '9:16'], seconds: [5, 30] as [number, number], refs: 0, frames: true };
  assert.deepEqual(makeRequest({ ...v, opts: { sec: 4, ratio: '4:3' } }, inputs, 'push', heygen).args,
    { out: 'push', prompt: 'cold blue dawn\n\na slow push in', duration: '5', 'aspect-ratio': '16:9', 'first-frame': 'assets/a.png' },
    'a model that takes no references starts from the first picture');
  assert.deepEqual(makeRequest({ ...v, opts: { mode: 'firstLast' } }, inputs, 'push', heygen).args['last-frame'], 'assets/image/b.png', 'between two frames when asked');
  assert.equal(makeRequest({ ...v, opts: { mode: 'text' } }, inputs, 'push').unused, 2, 'from the words alone, the pictures are left');
  assert.deepEqual(modesFor(heygen), ['text', 'first', 'firstLast']);
  assert.deepEqual(modesFor({ refs: 9, frames: true, voice: true }), ['text', 'omni', 'first', 'firstLast', 'refs']);
  assert.deepEqual(makeRequest({ ...v, opts: { frames: true } }, inputs, 'push', { refs: 1, frames: false }).args['input-reference'], ['assets/a.png'], 'one that takes no frames, references, as many as it takes');
  assert.equal(makeRequest({ ...v, opts: { sec: 7 } }, inputs, 'push', { only: [5, 10] }).args.duration, '5');
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { quality: 'high' } }, inputs, 'still', { refs: 1, qualities: ['low', 'high'] }).args,
    { out: 'still', prompt: 'cold blue dawn\n\na slow push in', ratio: '16:9', quality: 'high', ref: ['assets/a.png'] });
  /* a local H3 clip: the speed/quality toggle reaches the provider as --quality, only when the model offers it */
  const h3 = { ratios: ['16:9'], seconds: [1, 3] as [number, number], qualities: ['quality', 'speed'] };
  assert.equal(makeRequest({ ...v, opts: { quality: 'speed' } }, inputs, 'push', h3).args.quality, 'speed');
  assert.equal(makeRequest({ ...v, opts: { quality: 'quality' } }, inputs, 'push', h3).args.quality, 'quality');
  assert.equal(makeRequest({ ...v, opts: { quality: 'high' } }, inputs, 'push', h3).args.quality, undefined, 'a tier the model does not make is dropped');
  assert.equal(makeRequest({ ...v, opts: { quality: 'speed' } }, inputs, 'push', { seconds: [1, 3] as [number, number] }).args.quality, undefined, 'a model with no tiers gets none');
  assert.equal(makeRequest({ ...v, make: 'image' }, inputs, 'still', { refs: 0 }).unused, 2, 'a model that takes no pictures leaves them');
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { size: '2k', transparent: true } }, [], 'cut', { sizes: ['1k', '2k'], transparent: true }).args,
    { out: 'cut', prompt: 'a slow push in', ratio: '16:9', size: '2k', transparent: 'true' });
  assert.equal(makeRequest({ ...v, make: 'image', opts: { size: '4k', transparent: true } }, [], 'cut', { sizes: ['1k'] }).args.size, undefined, 'only what the model makes');
  assert.equal(makeRequest({ ...v, opts: { size: '1080p' } }, [], 'push', { sizes: ['720p', '1080p'] }).args.resolution, '1080p');
  /* a GIF of so many frames, an SVG, and a picture redrawn where a mask or a markup says, as the model makes them */
  const gpt = { formats: ['png', 'gif', 'svg'], mask: true, markup: true };
  const still = [{ from: 'p', path: 'assets/a.png', media: 'image' as const }];
  assert.deepEqual(makeRequest({ ...v, make: 'image', opts: { format: 'gif', gifFrames: 6, frameMs: 120 } }, [], 'g', gpt).args, { out: 'g', prompt: 'a slow push in', ratio: '16:9', format: 'gif', frames: '6', 'frame-ms': '120' });
  assert.equal(makeRequest({ ...v, make: 'image', opts: { format: 'gif' } }, [], 'g', { refs: 4 }).args.format, undefined, 'only a model that makes GIFs');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { mask: 'assets/mask.png' } }, still, 'r', gpt).args.mask, 'assets/mask.png');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { mask: 'assets/mask.png' } }, [], 'r', gpt).args.mask, undefined, 'a mask goes with the picture it redraws');
  assert.equal(makeRequest({ ...v, make: 'image', opts: { markup: 'assets/m.png' } }, still, 'r', gpt).args.markup, 'assets/m.png');
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'n', x: 0, y: 0, make: 'image', opts: { format: 'gif', gifFrames: 6, mask: 'assets/mask.png' } }], edges: [] }).nodes[0]!.opts, { format: 'gif', gifFrames: 6, mask: 'assets/mask.png' });
  assert.match(makeName({ ...v, prompt: 'A slow push-in, at dawn!' }, 36), /^a-slow-push-in-10$/);
  assert.match(makeName({ ...v, prompt: '黎明' }, 1296), /^video-100$/);
  /* two made in the same moment never share a name (a file each); a preset names it when its words do not */
  assert.notEqual(makeName({ ...v, prompt: '' }, 1296), makeName({ ...v, prompt: '' }, 1296));
  assert.match(makeName({ ...v, prompt: '', preset: 'fullBody' }, 46656), /^full-body-1000$/);
});

test('a node is stale when what it would be asked is not what it made the one shown from', () => {
  const node = { id: 'v', x: 0, y: 0, make: 'image' as const, prompt: 'dawn', path: 'assets/image/a.png', versions: ['assets/image/a.png'] };
  const inputs = [{ from: 'n', text: 'cold' }];
  const made = { ...node, made: inputsKey(node, inputs) };
  assert.equal(isStale(made, inputs), false);
  assert.equal(isStale(made, [{ from: 'n', text: 'warm' }]), true);
  assert.equal(isStale({ ...made, prompt: 'dusk' }, inputs), true);
  /* said on the node only when what is wired in changed: its own words and settings changed, the person knows */
  assert.equal(inputsChanged({ ...made, prompt: 'dusk' }, inputs), false);
  assert.equal(inputsChanged(made, [{ from: 'n', text: 'warm' }]), true);
  assert.equal(inputsChanged({ ...made, made: 'abc' }, [{ from: 'n', text: 'warm' }]), false, 'a key from before, of one part: not said');
  assert.equal(isStale({ ...node }, []), false, 'nothing known it was made from');
});

test('a new edge goes after the others into its node; one can be put first', () => {
  const doc = { nodes: [], edges: [{ id: 'a', from: 'x', to: 'v', order: 0 }, { id: 'b', from: 'y', to: 'v', order: 1 }, { id: 'c', from: 'z', to: 'w' }] };
  assert.equal(nextOrder(doc, 'v'), 2);
  assert.equal(nextOrder(doc, 'w'), 0);
  assert.deepEqual(reorder(doc, 'v', 'b').map((e) => [e.id, e.order]), [['a', 1], ['b', 0], ['c', undefined]]);
});

test('what a node made is its newest version, shown', () => {
  assert.deepEqual(withVersion({ versions: ['a', 'b'], path: 'a', made: 'k1' }, { path: 'c', made: 'k2' }), { versions: ['a', 'b', 'c'], path: 'c', made: 'k2' });
  assert.deepEqual(withVersion({}, { path: 'a', made: 'k' }), { versions: ['a'], path: 'a', made: 'k' });
});

test('图生图带着改动幅度；局部重绘或没接参考图时不带', () => {
  const node = { id: 'n', x: 0, y: 0, make: 'image' as const, prompt: 'a pear', opts: { strength: 0.8 } };
  const pictures = [{ from: 'f1', path: 'assets/a.png', media: 'image' as const }];
  const spec = { ratios: ['1:1'], qualities: ['low'], refs: 1, mask: true };

  const plain = makeRequest(node, pictures, 'r', spec).args;
  assert.deepEqual(plain.ref, ['assets/a.png']);
  assert.equal(plain.strength, '0.8', '接了参考图就带上改动幅度');

  /* 局部重绘时引擎把 denoise 钉在 1，strength 传过去也不起作用，所以干脆不带 */
  const masked = makeRequest({ ...node, opts: { strength: 0.8, mask: 'assets/m.png' } }, pictures, 'r', spec).args;
  assert.equal(masked.mask, 'assets/m.png');
  assert.equal(masked.strength, undefined, '局部重绘不带改动幅度');

  const noRef = makeRequest(node, [], 'r', spec).args;
  assert.equal(noRef.strength, undefined, '没接参考图就不带');
});

test('种子留着（这一版还能再来一遍），并且只给服务端那几类', () => {
  const doc = readCanvasDoc({
    nodes: [
      { id: 'i', x: 0, y: 0, make: 'image', prompt: 'dawn', opts: { seed: 1234 } },
      { id: 'v', x: 0, y: 0, make: 'video', prompt: 'a push', opts: { seed: 1234 } },
      { id: 's', x: 0, y: 0, make: 'sfx', prompt: 'a knock', opts: { seed: 7 } },
    ],
  });
  const image = doc.nodes[0] as typeof doc.nodes[0] & { make: 'image' };
  const video = doc.nodes[1] as typeof doc.nodes[1] & { make: 'video' };
  const sfx = doc.nodes[2] as typeof doc.nodes[2] & { make: 'sfx' };
  /* 种子要留着：换了机器、改了提示词，还能照同一个种子再来一次 */
  assert.equal(image.opts?.seed, 1234);
  assert.equal(video.opts?.seed, 1234);
  assert.equal(sfx.opts?.seed, 7);

  /* 出图、音效与视频的契约里收种子（studio/server/get.mjs 的 VERBS 选项） */
  assert.equal(makeRequest(image, [], 'r').args.seed, '1234');
  assert.equal(makeRequest(sfx, [], 'r').args.seed, '7');
  /* 视频也收种子了（服务端已声明 --seed 并透传给引擎）：给了就传，好让同一个种子给出同一段 */
  assert.equal(makeRequest(video, [], 'r').args.seed, '1234');
  /* 没写种子就是每次随机：不传 */
  assert.equal(makeRequest({ ...image, opts: {} } as typeof image, [], 'r').args.seed, undefined);
  /* 写坏的值不留：超出范围的与小数都不算种子 */
  const bad = readCanvasDoc({ nodes: [{ id: 'i', x: 0, y: 0, make: 'image', opts: { seed: -1 } }] });
  assert.equal((bad.nodes[0] as typeof bad.nodes[0]).opts?.seed, undefined);
});

test('a Seed Audio node reads and writes back as it was, its sound among its versions', () => {
  const raw = {
    nodes: [{
      id: 's', x: 12, y: -8, w: 320, h: 350, make: 'seed-audio', prompt: '', title: 'Intro',
      versions: ['assets/audio/seed-audio/intro.wav'], path: 'assets/audio/seed-audio/intro.wav',
    }],
    edges: [],
  };
  const read = readCanvasDoc(raw);
  assert.deepEqual(read.nodes[0], raw.nodes[0], 'every field of the node is kept');
  assert.equal(MAKE_MEDIA['seed-audio'], 'audio', 'it is drawn as a sound');
  /* read again from what it says: a board kept and opened again is the same board */
  assert.equal(canvasKey(readCanvasDoc(JSON.parse(canvasKey(read)))), canvasKey(read));
  /* a board from before this kind: nothing of it is read as Seed Audio */
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'm', x: 0, y: 0, make: 'video', prompt: 'a push' }], edges: [] }).nodes[0]?.make, 'video');
});

test('a job node (upscale, 3D model) reads back as it was, its own settings and what it made', () => {
  const raw = {
    nodes: [
      { id: 'u', x: 0, y: 0, w: 350, h: 350, tool: 'upscale', toolOpts: { engine: 'relayvsr', scale: 4 }, versions: ['assets/up-2x.png', 'assets/up-4x.png'], path: 'assets/up-4x.png', made: 'assets/dawn.png' },
      /* a mesh is not a project file: it is the task it came from and the file in it */
      { id: 'm', x: 400, y: 0, tool: 'model3d', toolOpts: { faces: 30000, texture: true }, asset: { taskId: 't1', file: 'mesh.glb', kind: 'glb' } },
    ],
    edges: [],
  };
  const read = readCanvasDoc(raw);
  assert.deepEqual(read.nodes, raw.nodes, 'every field of a job node is kept');
  /* read again from what it says: a board kept and opened again is the same board */
  assert.equal(canvasKey(readCanvasDoc(JSON.parse(canvasKey(read)))), canvasKey(read));
  /* values the endpoints do not take are dropped, not carried into a request */
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'x', x: 0, y: 0, tool: 'upscale', toolOpts: { engine: 'other', scale: 3 } }] }).nodes[0], { id: 'x', x: 0, y: 0, tool: 'upscale' });
  /* a job that is not one of the two is not a node */
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'y', x: 0, y: 0, tool: 'paint' }], edges: [] }).nodes, []);
});

test('a film node keeps its template, quality and parameters, and drops what no film would take', () => {
  const raw = {
    nodes: [{
      id: 'f', x: 0, y: 0, tool: 'blood',
      toolOpts: { film: 'celadon', quality: 'final', params: { key_x: -2.5, glaze: 0.7, 'bad name': 1, nope: 'x', deep: null } },
      versions: ['assets/blood/celadon-1.mp4'], path: 'assets/blood/celadon-1.mp4', made: 'film',
    }],
    edges: [],
  };
  const read = readCanvasDoc(raw);
  assert.deepEqual(read.nodes[0], {
    id: 'f', x: 0, y: 0, tool: 'blood',
    toolOpts: { film: 'celadon', quality: 'final', params: { key_x: -2.5, glaze: 0.7 } },
    versions: ['assets/blood/celadon-1.mp4'], path: 'assets/blood/celadon-1.mp4', made: 'film',
  });
  /* 模板与画质有取值域：不在里面的回到默认，不认识的参数名不往后传 */
  assert.deepEqual(readCanvasDoc({ nodes: [{ id: 'g', x: 0, y: 0, tool: 'blood', toolOpts: { film: '../evil', quality: 'insane', params: { a: 1 } } }] }).nodes[0],
    { id: 'g', x: 0, y: 0, tool: 'blood', toolOpts: { params: { a: 1 } } });
  assert.equal(bloodFilmOf(undefined), 'celadon');
  assert.equal(bloodQualityOf({ quality: 'draft' }), 'draft');
  assert.equal(bloodQualityOf({}), 'preview');
  assert.deepEqual(BLOOD_SIZE.draft, { size: '1280x720', fps: 24 });
  assert.deepEqual(bloodParamsOf({ params: { bad: NaN, ok: 2 } }), { ok: 2 });
});
