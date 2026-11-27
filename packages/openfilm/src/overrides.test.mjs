import { test } from 'node:test';
import assert from 'node:assert/strict';
import { override, restore, linesOf } from './overrides.mjs';

/** An element as override() uses it: its inline style, set and read back by name. */
function element(localName, { childNodes = [], children = [] } = {}) {
  const props = new Map();
  const attrs = new Map();
  return {
    localName,
    childNodes, children,
    style: {
      setProperty: (name, value, priority = '') => props.set(name, [value, priority]),
      removeProperty: (name) => props.delete(name),
      getPropertyValue: (name) => props.get(name)?.[0] ?? '',
      getPropertyPriority: (name) => props.get(name)?.[1] ?? '',
    },
    props, attrs,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
    replaceChildren(...nodes) {
      this.childNodes = nodes;
      this.children = nodes.filter((n) => n.nodeType !== 3);
    },
  };
}

const textNode = (data) => ({ nodeType: 3, data });
const br = () => ({ nodeType: 1, localName: 'br' });
const clip = (win) => ({ win, touched: new Map(), found: [] });
const winWith = (dom) => ({ document: { querySelectorAll: (at) => dom[at] ?? [] } });

test('a custom property is set as it is named, its value as it is; a camelCase one as CSS names it', () => {
  const root = element();
  const c = clip(winWith({ ':root': [root] }));
  override(c, [{ at: ':root', style: { '--accentColor': '#ff5746', '--count': 3, fontSize: 48 } }]);
  assert.deepEqual(root.props.get('--accentColor'), ['#ff5746', 'important'], 'case kept: custom properties are case-sensitive');
  assert.deepEqual(root.props.get('--count'), ['3', 'important'], 'no unit added');
  assert.deepEqual(root.props.get('font-size'), ['48px', 'important']);
  restore(c);
  assert.equal(root.props.size, 0, 'taken away, nothing left behind');
});

test('an image src is applied as an attribute, restored, and can be applied again', () => {
  const img = element('img');
  img.setAttribute('src', 'before.jpg');
  const c = clip(winWith({ 'img.hero': [img] }));
  const list = [{ at: 'img.hero', src: 'after.jpg' }];

  override(c, list);
  assert.equal(img.getAttribute('src'), 'after.jpg');
  assert.equal(c.found[0], true);
  assert.deepEqual([...c.touched.get(img).attrs], [['src', 'before.jpg']], 'original attribute saved');

  restore(c);
  assert.equal(img.getAttribute('src'), 'before.jpg');
  assert.equal(c.touched.size, 0);

  override(c, list);
  assert.equal(img.getAttribute('src'), 'after.jpg');
  restore(c);
  assert.equal(img.getAttribute('src'), 'before.jpg');
});

test('restoring an image src that was absent removes the attribute', () => {
  const img = element('img');
  const c = clip(winWith({ 'img': [img] }));
  override(c, [{ at: 'img', src: 'only.jpg' }]);
  assert.equal(img.getAttribute('src'), 'only.jpg');
  restore(c);
  assert.equal(img.getAttribute('src'), null, 'attribute taken away');
  assert.equal(img.attrs.size, 0);
});

test('a video src is treated like an image src', () => {
  const video = element('video');
  video.setAttribute('src', 'old.mp4');
  const c = clip(winWith({ 'video': [video] }));
  override(c, [{ at: 'video', src: 'new.mp4' }]);
  assert.equal(video.getAttribute('src'), 'new.mp4');
  restore(c);
  assert.equal(video.getAttribute('src'), 'old.mp4');
});

test('a non-image element carries src as a --hhai-src custom property', () => {
  const box = element('div');
  const c = clip(winWith({ '.box': [box] }));
  override(c, [{ at: '.box', src: 'https://example.test/a.png' }]);
  assert.deepEqual(box.props.get('--hhai-src'), ['https://example.test/a.png', 'important']);
  assert.equal(box.attrs.size, 0, 'no attribute written on a normal element');
  restore(c);
  assert.equal(box.props.size, 0);
});

test('anim is written to __filmAnim as a copy and its key removed on restore', () => {
  const win = winWith({});
  const c = clip(win);
  const anim = { from: { opacity: 0 }, to: { opacity: 1 } };
  override(c, [{ at: '.card', anim }]);
  assert.ok(win.__filmAnim, '__filmAnim created');
  assert.deepEqual(win.__filmAnim['.card'], anim);
  assert.notStrictEqual(win.__filmAnim['.card'], anim, 'stored is a copy');
  anim.added = 'later';
  assert.equal(win.__filmAnim['.card'].added, undefined, 'later top-level source changes do not leak in (shallow copy)');
  restore(c);
  assert.equal(win.__filmAnim['.card'], undefined, 'key removed');
});

test('anim restores a pre-existing key and leaves unrelated keys alone', () => {
  const win = winWith({});
  win.__filmAnim = Object.create(null);
  win.__filmAnim['.card'] = { keep: 'original' };
  win.__filmAnim['.other'] = { keep: 'untouched' };
  const c = clip(win);
  override(c, [{ at: '.card', anim: { keep: 'changed' } }]);
  assert.deepEqual(win.__filmAnim['.card'], { keep: 'changed' });
  restore(c);
  assert.deepEqual(win.__filmAnim['.card'], { keep: 'original' }, 'exact old value restored');
  assert.deepEqual(win.__filmAnim['.other'], { keep: 'untouched' }, 'other patches untouched');
  assert.equal(c.animTouched.size, 0);
});

test('anim that created __filmAnim leaves an empty object after restore', () => {
  const win = winWith({});
  const c = clip(win);
  override(c, [{ at: '#x', anim: {} }]);
  restore(c);
  assert.ok(win.__filmAnim, 'empty map may remain');
  assert.deepEqual(Object.keys(win.__filmAnim), []);
});

test('transform, style and text overrides still apply and restore unchanged', () => {
  const heading = element('h2', {
    childNodes: [textNode('Original'), { nodeType: 1, localName: 'em' }],
    children: [{ nodeType: 1, localName: 'em' }],
  });
  const c = clip(winWith({ 'h2': [heading] }));
  override(c, [{ at: 'h2', t: [10, 20], s: [1.5, 0.5], r: 30, style: { opacity: 0.4, '--accent': 'red' }, text: 'Changed' }]);
  assert.deepEqual(heading.props.get('translate'), ['10px 20px', '']);
  assert.deepEqual(heading.props.get('scale'), ['1.5 0.5', '']);
  assert.deepEqual(heading.props.get('rotate'), ['30deg', '']);
  assert.deepEqual(heading.props.get('opacity'), ['0.4', 'important']);
  assert.deepEqual(heading.props.get('--accent'), ['red', 'important']);
  assert.equal(heading.childNodes[0].data, 'Changed');
  restore(c);
  assert.equal(heading.props.size, 0);
  assert.equal(heading.childNodes[0].data, 'Original');
});

test('text over <br> lines still applies and restores', () => {
  const doc = {
    createElement: (name) => ({ nodeType: 1, localName: name }),
    createTextNode: (data) => textNode(data),
  };
  const para = element('p', { childNodes: [textNode('A'), br(), textNode('B')], children: [br()] });
  para.ownerDocument = doc;
  const c = clip(winWith({ 'p': [para] }));
  override(c, [{ at: 'p', text: 'X\nY' }]);
  assert.equal(linesOf(para), 'X\nY');
  restore(c);
  assert.equal(linesOf(para), 'A\nB');
});

test('an override without at (the clip’s own fade) is ignored, including anim', () => {
  const win = winWith({});
  const c = clip(win);
  override(c, [{ t: [1, 2], s: 2, r: 5, src: 'x.png', anim: { opacity: 1 }, text: 'x' }]);
  assert.equal(win.__filmAnim, undefined, 'no anim written');
  assert.equal(c.touched.size, 0);
  assert.equal(c.found.length, 0);
  restore(c);
});

test('src, anim and style in one override are applied and restored independently', () => {
  const img = element('img');
  img.setAttribute('src', 'old.jpg');
  const win = winWith({ 'img': [img] });
  const c = clip(win);
  override(c, [{ at: 'img', src: 'new.jpg', anim: { from: { opacity: 0 } }, style: { opacity: 0.5 } }]);
  assert.equal(img.getAttribute('src'), 'new.jpg');
  assert.deepEqual(win.__filmAnim['img'], { from: { opacity: 0 } });
  assert.deepEqual(img.props.get('opacity'), ['0.5', 'important']);
  restore(c);
  assert.equal(img.getAttribute('src'), 'old.jpg');
  assert.equal(win.__filmAnim['img'], undefined);
  assert.equal(img.props.size, 0);
});
