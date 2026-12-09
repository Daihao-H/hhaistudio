// The graphic scene channel's contract (M5): what a scene may hold, what it may not, and what the runtime paints
// of it. Every case here is a document that would otherwise be unreadable, a picture that would be drawn wrong, or a
// limit that would be crossed silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GRAPHIC_SCENE_ATTR,
  GRAPHIC_SCENE_LIMITS,
  GRAPHIC_SCENE_VERSION,
  graphicSceneAttr,
  graphicSceneList,
  graphicScenePicture,
  readGraphicScene,
  readGraphicSceneAttr,
  refusalText,
  sceneRefusals,
} from './graphic-scene.mjs';

/** A scene's text: the version and the layers, each with its picture, painted in their own order. */
const sceneText = (layers, version = GRAPHIC_SCENE_VERSION, more = {}) => JSON.stringify({
  version,
  layers: layers.map((layer) => ({ id: layer.id, ...layer })),
  paint: layers.map((_, i) => ({ layer: i })),
  ...more,
});

/** One layer's picture: the runtime's own shape. */
const picture = (at, more = {}) => ({ at, ...more });

test('a scene is read: the version and the layers with their pictures', () => {
  const read = readGraphicScene(sceneText([
    { id: '#title', picture: picture('#title', { style: { color: '#fff' } }) },
    { id: '#logo', picture: picture('#logo', { t: [4, 8] }) },
  ]));
  assert.deepEqual(read.problems, []);
  assert.equal(read.version, GRAPHIC_SCENE_VERSION);
  assert.equal(read.layers.length, 2);
  assert.equal(read.layers[0].id, '#title');
  assert.deepEqual(read.layers[0].picture.style, { color: '#fff' });
});

test('the picture keeps the scene\'s order: the panel\'s order is the order things are drawn in', () => {
  const read = readGraphicScene(sceneText([
    { id: '#under', picture: picture('#under') },
    { id: '#over', picture: picture('#over') },
  ]));
  assert.deepEqual(graphicScenePicture(read).map((one) => one.at), ['#under', '#over']);
});

test('a scene that is not JSON is no scene, and what is wrong is said', () => {
  const read = readGraphicScene('not json at all');
  assert.deepEqual(read.layers, []);
  assert.equal(read.problems.length, 1);
  assert.match(read.problems[0], /JSON/);
});

test('a scene of another version is refused, not read as this one', () => {
  const read = readGraphicScene(sceneText([{ id: '#a', picture: picture('#a') }], 1));
  assert.deepEqual(read.layers, []);
  assert.match(read.problems[0], /version 1/);
});

test('a scene with more layers than the document takes is refused', () => {
  const layers = Array.from({ length: GRAPHIC_SCENE_LIMITS.layers + 1 }, (_, i) => ({ id: `#l${i}`, picture: picture(`#l${i}`) }));
  const read = readGraphicScene(sceneText(layers));
  assert.deepEqual(read.layers, []);
  assert.match(read.problems[0], /layers/);
});

test('a layer without a picture is left out: nothing would be drawn for it', () => {
  const read = readGraphicScene(sceneText([{ id: '#a', picture: picture('#a') }, { id: '#b' }]));
  assert.equal(read.layers.length, 1);
  assert.equal(read.layers[0].id, '#a');
  assert.match(read.problems[0], /picture/);
});

test('the scene the document takes is bigger than the old channel\'s: a long mask fits now', () => {
  /* a mask is an SVG of the words as a data URL — the old channel took 2000 characters of it, this one takes 16384 */
  const long = `url("data:image/svg+xml,${'x'.repeat(GRAPHIC_SCENE_LIMITS.styleValue - 40)}")`;
  assert.ok(long.length <= GRAPHIC_SCENE_LIMITS.styleValue);
  const text = sceneText([{ id: '#a', picture: picture('#a', { style: { maskImage: long } }) }]);
  assert.deepEqual(readGraphicScene(text).problems, []);
  assert.deepEqual(sceneRefusals(text), []);
});

test('a style value over the limit is refused, and the refusal says which, how big and what to do', () => {
  const long = 'x'.repeat(GRAPHIC_SCENE_LIMITS.styleValue + 1);
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { style: { maskImage: long } }) }]));
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].property, 'value');
  assert.equal(refusals[0].size, GRAPHIC_SCENE_LIMITS.styleValue + 1);
  assert.equal(refusals[0].limit, GRAPHIC_SCENE_LIMITS.styleValue);
  assert.match(refusals[0].where, /maskImage/);
  assert.match(refusalText(refusals[0]), /maskImage/);
  assert.match(refusalText(refusals[0]), /shorten/);
});

test('more style properties than the document takes are refused, and named', () => {
  /* a CSS property is written in camelCase (letters only); a custom property (--name) may hold digits */
  const style = Object.fromEntries(Array.from({ length: GRAPHIC_SCENE_LIMITS.styleProps + 1 }, (_, i) => [`--p${i}`, '1px']));
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { style }) }]));
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].property, 'picture.style');
  assert.equal(refusals[0].limit, GRAPHIC_SCENE_LIMITS.styleProps);
});

test('a style key the document does not take is refused, and named', () => {
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { style: { 'paint-order': 'stroke' } }) }]));
  assert.equal(refusals.length, 1);
  assert.match(refusals[0].where, /paint-order/);
  assert.match(refusals[0].fix, /camelCase/);
});

test('words over the limit are refused', () => {
  const words = 'w'.repeat(GRAPHIC_SCENE_LIMITS.text + 1);
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { text: words }) }]));
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].property, 'picture.text');
  assert.equal(refusals[0].limit, GRAPHIC_SCENE_LIMITS.text);
});

test('an attribute the document does not let written is refused', () => {
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { attrs: { id: 'x' } }) }]));
  assert.equal(refusals.length, 1);
  assert.match(refusals[0].where, /attrs\.id/);
});

test('an attribute that is taken off (null) is allowed', () => {
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { attrs: { class: null } }) }]));
  assert.deepEqual(refusals, []);
});

test('more attributes than the document takes are refused', () => {
  const attrs = Object.fromEntries(Array.from({ length: GRAPHIC_SCENE_LIMITS.attrs + 1 }, (_, i) => [`data-a${i}`, 'x']));
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { attrs }) }]));
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].property, 'picture.attrs');
});

test('an animation channel the runtime does not know is refused', () => {
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { anim: { blur: { keys: [[0, 0], [1, 1]] } } }) }]));
  assert.equal(refusals.length, 1);
  assert.match(refusals[0].where, /anim\.blur/);
});

test('more key points than the document takes are refused', () => {
  const keys = Array.from({ length: GRAPHIC_SCENE_LIMITS.animKeys + 1 }, (_, i) => [i / 10, 1]);
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { anim: { opacity: { keys } } }) }]));
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].limit, GRAPHIC_SCENE_LIMITS.animKeys);
});

test('a scene bigger than the document takes is refused', () => {
  const big = 'x'.repeat(GRAPHIC_SCENE_LIMITS.bytes + 1);
  const refusals = sceneRefusals(big);
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].limit, GRAPHIC_SCENE_LIMITS.bytes);
});

test('the whole scene is measured in bytes, not in characters', () => {
  /* 400 000 Chinese characters are 400 000 characters — and 1 200 000 bytes */
  const text = sceneText([{ id: '#a', picture: picture('#a'), extra: { '--big': '字'.repeat(400000) } }]);
  assert.ok(text.length < GRAPHIC_SCENE_LIMITS.bytes, 'fewer characters than the limit');
  const refusals = sceneRefusals(text);
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].limit, GRAPHIC_SCENE_LIMITS.bytes);
  assert.match(refusalText(refusals[0]), /bytes/);
});

test('what the editor could not hold is refused: no id, no address, an attribute that is not text', () => {
  /* the editor reads a layer by its id and its address, and holds its attributes as text or null: a section the gate
     takes is a section the editor reads back whole, so the gate does not take what would come back as nothing */
  const noId = sceneRefusals(sceneText([{ id: 123, picture: picture('#a') }]));
  assert.equal(noId.length, 1);
  assert.equal(noId[0].property, 'id');
  const noAt = sceneRefusals(sceneText([{ id: '#a', target: { n: 2 }, picture: picture('#a') }]));
  assert.equal(noAt.length, 1);
  assert.match(noAt[0].where, /layers\[0\]\.target/);
  const notText = sceneRefusals(sceneText([{ id: '#a', attrs: { 'data-x': 42 }, picture: picture('#a') }]));
  assert.equal(notText.length, 1);
  assert.match(notText[0].where, /layers\[0\]\.attrs/);
  /* and what it holds is taken */
  const held = sceneText([{
    id: '#a', target: { at: '#a', n: 2 }, attrs: { 'data-x': 'y', class: null }, extra: { color: 'red', opacity: 0.5 },
    picture: picture('#a', { n: 2 }),
  }]);
  assert.deepEqual(sceneRefusals(held), []);
});

test('what the editor would drop or rewrite is refused: a fill without a colour, words without content, a field it does not read', () => {
  /* the editor reads a layer back field by field (studio/ui/src/lib/graphics/upgrade.ts readLayer): what it would drop
     or rewrite is not taken, so that a section the gate takes is a section the editor reads back whole */
  const dropped = {
    'a fill without a colour': { appearance: { fill: { opacity: 0.5 } } },
    'words without content': { text: { fontSize: 12 } },
    'a stroke that is not an object': { appearance: { strokes: [42] } },
    'a field the editor does not read': { colour: 'red' },
    'a type it does not know': { type: 'sticker' },
    'an empty name': { name: '' },
    'text of a kind it does not hold': { text: { content: 'x', fontSize: '12px' } },
    'a pin edge it does not know': { responsive: { pinEdges: ['top', 'diagonal'], pinToClipTime: false } },
    'a binding without a parameter': { templateBindings: [{ value: 'x' }] },
    'a text mask that is not true': { appearance: { textMask: false } },
  };
  for (const [name, more] of Object.entries(dropped)) {
    const refusals = sceneRefusals(sceneText([{ id: '#a', ...more, picture: picture('#a') }]));
    assert.ok(refusals.length > 0, `${name}: the gate takes what the editor would drop`);
    assert.match(refusalText(refusals[0]), /layers\[0\]/, name);
  }
  /* and what it reads back whole is taken */
  const whole = sceneText([{
    id: '#a', target: { at: '#a', n: 2 }, type: 'text', name: 'Title', visible: false, locked: true,
    transform: { x: 1 },
    appearance: { fill: { color: '#ff0000', opacity: 0.5 }, strokes: [{ width: 2 }], shadows: [], background: { color: '#ffffff' }, textMask: true },
    text: { content: 'Hi', fontSize: 12, align: 'center', vertical: false, wrap: 'point' },
    resource: 'assets/a.png', extra: {}, styleRef: 'brand',
    responsive: { pinToLayerId: '#b', pinEdges: ['top', 'center'], pinToClipTime: true, clipTimeMs: 120 },
    templateBindings: [{ param: 'p', value: [1, 2] }],
    anim: { opacity: { keys: [[0, 0]] } }, attrs: { 'data-x': 'y', class: null },
    picture: picture('#a', { n: 2 }),
  }]);
  assert.deepEqual(sceneRefusals(whole), []);
});

test('the section\'s own fields the editor would drop or rewrite are refused, as its layers\' are', () => {
  /* the editor reads a section as the scene it carries (studio/ui/src/lib/graphics/upgrade.ts readSceneSection): a
     template id that is not a text that is not empty comes back as none, a model version that is not a number comes
     back as the current one, a field it does not hold comes back as nothing, and a section with no list of layers
     comes back as no scene at all — so the gate does not take what would not come back */
  const layer = { id: '#a', picture: picture('#a') };
  const section = (more) => JSON.stringify({ version: GRAPHIC_SCENE_VERSION, layers: [layer], paint: [{ layer: 0 }], ...more });
  const dropped = {
    'a template id that is not text': { templateId: 123 },
    'a template id that is empty': { templateId: '' },
    'a template id that is null': { templateId: null },
    'a model version that is not a number': { modelVersion: '1' },
    'a model version that is null': { modelVersion: null },
    'a field the editor does not hold': { zzz: 1 },
  };
  for (const [name, more] of Object.entries(dropped)) {
    const refusals = sceneRefusals(section(more));
    assert.ok(refusals.length > 0, `${name}: the gate takes what the editor would drop or rewrite`);
  }
  const noLayers = sceneRefusals(JSON.stringify({ version: GRAPHIC_SCENE_VERSION, paint: [] }));
  assert.ok(noLayers.some((one) => one.property === 'layers'),
    'a section with no list of layers is refused: the editor would read no scene at all');
  /* and what it reads back whole is taken — a field that is not written (absent) is not a field, while one written as
     `null` comes back as something else (no template id at all, the current model version) and is not taken */
  assert.deepEqual(sceneRefusals(section({ modelVersion: 1, templateId: 'brand' })), []);
  assert.deepEqual(sceneRefusals(section({ modelVersion: undefined, templateId: undefined })), [],
    'a field that is not written is not a field');
  const nulled = sceneRefusals(section({ modelVersion: null, templateId: null }));
  assert.deepEqual(nulled.map((one) => one.property).sort(), ['modelVersion', 'templateId'],
    'both are said, and each by its own name');
  assert.match(refusalText(nulled[0]), /null/, 'and what it is, is said');
});

test('everything that does not fit is said at once, not one kind after another', () => {
  /* a picture whose value is too long, and a scene that does not say in which order it is painted */
  const text = sceneText(
    [{ id: '#a', picture: picture('#a', { style: { maskImage: 'x'.repeat(GRAPHIC_SCENE_LIMITS.styleValue + 1) } }) }],
    GRAPHIC_SCENE_VERSION, { paint: undefined },
  );
  const refusals = sceneRefusals(text);
  assert.equal(refusals.length, 2);
  assert.ok(refusals.some((one) => /maskImage/.test(one.where)), 'the picture is said');
  assert.ok(refusals.some((one) => one.property === 'paint'), 'and the paint order');
  /* a layer without a picture does not hide the next layer's own trouble — and each is named by its own place */
  const two = sceneRefusals(JSON.stringify({
    version: GRAPHIC_SCENE_VERSION,
    layers: [{ id: '#a' }, { id: '#b', picture: picture('#b', { text: 'w'.repeat(GRAPHIC_SCENE_LIMITS.text + 1) }) }],
    paint: [{ layer: 1 }],
  }));
  assert.equal(two.length, 2);
  assert.ok(two.some((one) => one.where === 'layers[0]' && one.property === 'picture'));
  assert.ok(two.some((one) => one.where === 'layers[1] (#b)'), 'the second layer is named by its place in the scene');
});

test('an old document carries no scene: the old path is taken, with nothing said', () => {
  const read = readGraphicSceneAttr({ class: 'page' });
  assert.equal(read.scene, null);
  assert.deepEqual(read.problems, []);
});

test('the scene of a clip is read from its attributes', () => {
  const text = sceneText([{ id: '#a', picture: picture('#a') }]);
  const read = readGraphicSceneAttr(graphicSceneAttr(text));
  assert.deepEqual(read.problems, []);
  assert.equal(read.scene?.layers.length, 1);
  assert.equal(read.scene?.layers[0].id, '#a');
});

test('a scene attribute that is not text is said, and no scene is read', () => {
  const read = readGraphicSceneAttr({ [GRAPHIC_SCENE_ATTR]: 42 });
  assert.equal(read.scene, null);
  assert.equal(read.problems.length, 1);
});

/* ── the paint order: where the scene's pictures stand among the clip's own entries ── */

test('a clip without a scene is painted exactly as it was', () => {
  const own = [{ at: '#a', text: 'A' }, { fade: [0.2, 0.2] }];
  assert.deepEqual(graphicSceneList(null, own), own);
  assert.deepEqual(graphicSceneList({ layers: [], paint: [] }, own), own);
});

test('the pictures are painted among the clip\'s own entries, in the order the scene says', () => {
  const own = [{ at: '#kept', text: 'K' }, { fade: [0, 0] }];
  const text = sceneText([
    { id: '#under', picture: picture('#under') },
    { id: '#over', picture: picture('#over') },
  ], GRAPHIC_SCENE_VERSION, { paint: [{ layer: 0 }, { keep: 0 }, { layer: 1 }] });
  assert.deepEqual(sceneRefusals(text, own), []);
  const list = graphicSceneList(readGraphicScene(text), own);
  assert.deepEqual(list.map((one) => one.at), ['#under', '#kept', '#over']);
  /* the clip's own entry (its fades) is painted as nothing, wherever it stands */
  assert.deepEqual(graphicSceneList(readGraphicScene(text), own).length, 3);
});

test('a scene that does not say in which order it is painted is refused', () => {
  const text = JSON.stringify({ version: GRAPHIC_SCENE_VERSION, layers: [{ id: '#a', picture: picture('#a') }] });
  const refusals = sceneRefusals(text);
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].property, 'paint');
});

test('a layer that is not painted, or painted twice, is refused', () => {
  const layers = [{ id: '#a', picture: picture('#a') }, { id: '#b', picture: picture('#b') }];
  const missing = sceneRefusals(sceneText(layers, GRAPHIC_SCENE_VERSION, { paint: [{ layer: 0 }] }));
  assert.equal(missing.length, 1);
  assert.match(missing[0].where, /layers\[1\]/);
  const twice = sceneRefusals(sceneText(layers, GRAPHIC_SCENE_VERSION, { paint: [{ layer: 0 }, { layer: 0 }, { layer: 1 }] }));
  assert.equal(twice.length, 1);
  assert.match(twice[0].fix, /once/);
});

test('an entry of the clip\'s list that the paint order leaves out is refused', () => {
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: picture('#a') }]), [{ at: '#kept', text: 'K' }]);
  assert.equal(refusals.length, 1);
  assert.match(refusals[0].where, /overrides\[0\]/);
});

test('a keep that points at an entry the clip does not have is refused', () => {
  const own = [{ fade: [0, 0] }, { at: '#kept' }];
  const text = sceneText([{ id: '#a', picture: picture('#a') }], GRAPHIC_SCENE_VERSION, { paint: [{ layer: 0 }, { keep: 3 }] });
  const refusals = sceneRefusals(text, own);
  assert.ok(refusals.some((one) => one.property === 'keep'), 'the keep out of the list is said');
  assert.ok(refusals.some((one) => /overrides\[1\]/.test(one.where)), 'and the entry left out is said too');
});

test('the clip\'s own entry (its fades) may stand in the paint order or not', () => {
  const own = [{ fade: [0.5, 0] }];
  assert.deepEqual(sceneRefusals(sceneText([{ id: '#a', picture: picture('#a') }]), own), []);
  const withOwn = sceneText([{ id: '#a', picture: picture('#a') }], GRAPHIC_SCENE_VERSION, { paint: [{ keep: 0 }, { layer: 0 }] });
  assert.deepEqual(sceneRefusals(withOwn, own), []);
  assert.deepEqual(graphicSceneList(readGraphicScene(withOwn), own).map((one) => one.at), [undefined, '#a']);
});

test('a paint item that is neither a layer nor a keep is refused', () => {
  const text = sceneText([{ id: '#a', picture: picture('#a') }], GRAPHIC_SCENE_VERSION, { paint: [{ layer: 0, keep: 0 }] });
  const refusals = sceneRefusals(text);
  assert.ok(refusals.some((one) => one.property === 'item'), 'the item that is not one of the two is said');
  assert.ok(refusals.some((one) => /layers\[0\]/.test(one.where)), 'and the layer it leaves unpainted is said too');
});

/* ── what a picture may hold ── */

test('a picture that does not address an element is refused', () => {
  const refusals = sceneRefusals(sceneText([{ id: '#a', picture: { text: 'x' } }]));
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0].property, 'picture.at');
});

test('an offset, a scale, a turn or a lock that is not what the runtime reads is refused', () => {
  const at = (more) => sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', more) }]));
  assert.equal(at({ t: [1] }).length, 1);
  assert.equal(at({ s: 0 }).length, 1);
  assert.equal(at({ r: 'x' }).length, 1);
  assert.equal(at({ lock: 'yes' }).length, 1);
  assert.deepEqual(at({ t: [1, 2], s: [1.5, 2], r: 30, lock: true }), []);
});

test('a picture\'s src has to be a path inside the project or an https address', () => {
  const at = (src) => sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { src }) }]));
  assert.deepEqual(at('assets/a.png'), []);
  assert.deepEqual(at('https://example.test/a.png'), []);
  assert.equal(at('javascript:alert(1)').length, 1);
  assert.equal(at('/etc/passwd').length, 1);
  assert.equal(at(' a.png').length, 1);
});

test('an attribute value with a script address, an edge space or a control character is refused', () => {
  const at = (value) => sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { attrs: { 'data-x': value } }) }]));
  assert.equal(at('javascript:alert(1)').length, 1);
  assert.equal(at(' x').length, 1);
  assert.equal(at('a\nb').length, 1);
  assert.deepEqual(at('x'), []);
});

test('an animation channel is checked as the runtime reads it', () => {
  const at = (anim) => sceneRefusals(sceneText([{ id: '#a', picture: picture('#a', { anim }) }]));
  assert.deepEqual(at({ opacity: { keys: [[0, 0], [1, 1]], easing: 'linear' } }), []);
  assert.equal(at({ opacity: { keys: [[0, 0]] } }).length, 1, 'one key point is not a channel');
  assert.equal(at({ opacity: { keys: [[0, 2], [1, 1]] } }).length, 1, 'opacity is 0 to 1');
  assert.equal(at({ translate: { keys: [[1, 0], [0, 1]] } }).length, 1, 'the key points do not go back in time');
  assert.equal(at({ scale: { keys: [[0, 1], [1, 1]], easing: 'bounce' } }).length, 1, 'an easing the runtime does not know');
  assert.equal(at({ rotate: { keys: [[0, 1], [1, 1]], from: 1 } }).length, 1, 'a field a channel does not take');
});
