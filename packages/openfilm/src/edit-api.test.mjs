import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAnim, resolveAnim, createEditApi, install, installEditApi } from './edit-api.mjs';
import { override } from './overrides.mjs';

/** 干净、可观测的 host 适配器。 */
function mockHost({ elements = [{ eid: 'e1', selector: '#title', kind: 'text', label: '标题', editable: true }], patches = {} } = {}) {
  const calls = [];
  const store = new Map(Object.entries(patches));
  return {
    calls, store, elements,
    query: (selector) => { calls.push(['query', selector]); return null; },
    apply: (patch) => { calls.push(['apply', patch]); store.set(patch.at, { ...patch }); },
    restore: (selector) => { calls.push(['restore', selector]); store.delete(selector); },
    list: () => { calls.push(['list']); return elements; },
    get: (selector) => { calls.push(['get', selector]); return store.get(selector) ?? null; },
    notify: () => { calls.push(['notify']); },
  };
}
const named = (host, name) => host.calls.filter(([n]) => n === name).map(([, arg]) => arg);
const lastApply = (host) => named(host, 'apply').at(-1);

/** override() 用的最小元素替身。 */
function elementLike() {
  const props = new Map();
  const text = { nodeType: 3, data: '旧文字' };
  return {
    childNodes: [text], children: [], props,
    ownerDocument: {
      createElement: (tag) => ({ localName: tag }),
      createTextNode: (data) => ({ nodeType: 3, data }),
    },
    style: {
      setProperty: (name, value, priority = '') => props.set(name, [value, priority]),
      removeProperty: (name) => props.delete(name),
      getPropertyValue: (name) => props.get(name)?.[0] ?? '',
      getPropertyPriority: (name) => props.get(name)?.[1] ?? '',
    },
    replaceChildren(...nodes) { this.childNodes = nodes; this.children = nodes.filter((n) => n.nodeType !== 3); },
  };
}

// ── evaluateAnim ────────────────────────────────────────────────────────

test('evaluateAnim 线性插值、多段与越界端点', () => {
  const keys = [[0, 0], [1, 10], [3, 30]];
  assert.equal(evaluateAnim(keys, 0.5, 'linear'), 5);
  assert.equal(evaluateAnim(keys, 2, 'linear'), 20, '第二段继续插值');
  assert.equal(evaluateAnim(keys, -1, 'linear'), 0, '左侧越界取首端点');
  assert.equal(evaluateAnim(keys, 99, 'linear'), 30, '右侧越界取末端点');
  assert.equal(evaluateAnim(keys, 0, 'linear'), 0);
  assert.equal(evaluateAnim(keys, 3, 'linear'), 30);
});

test('evaluateAnim 四种缓动在半程的值', () => {
  const keys = [[0, 0], [1, 1]];
  assert.equal(evaluateAnim(keys, 0.5, 'linear'), 0.5);
  assert.equal(evaluateAnim(keys, 0.5, 'easeIn'), 0.125, 'p³');
  assert.equal(evaluateAnim(keys, 0.5, 'easeOut'), 0.875, '1-(1-p)³');
  assert.equal(evaluateAnim(keys, 0.5, 'easeInOut'), 0.5, '对称');
  assert.equal(evaluateAnim(keys, 0.25, 'easeInOut'), 0.0625);
  assert.equal(evaluateAnim(keys, 0.75, 'easeInOut'), 0.9375);
  assert.equal(evaluateAnim(keys, 0.5, 'unknown'), 0.5, '未知缓动回退 linear');
});

test('evaluateAnim 数字数组逐分量插值，且不改动 keys', () => {
  const keys = [[0, [0, 100, 7]], [2, [20, 200, 7]]];
  assert.deepEqual(evaluateAnim(keys, 1, 'linear'), [10, 150, 7]);
  const out = evaluateAnim(keys, 1, 'linear');
  out[0] = 999;
  assert.deepEqual(keys[0][1], [0, 100, 7], '返回值是新数组');
  assert.deepEqual(evaluateAnim(keys, -3, 'linear'), [0, 100, 7], '越界也复制数组');
});

test('evaluateAnim 边界：空 keys、单键、同一秒的阶跃', () => {
  assert.equal(evaluateAnim([], 1), null);
  assert.equal(evaluateAnim(null, 1), null);
  assert.deepEqual(evaluateAnim([[0, [1, 2]]], 5), [1, 2]);
  assert.equal(evaluateAnim([[0, 0], [1, 1], [1, 5], [2, 7]], 1), 5, '同秒取后一个键');
});

// ── resolveAnim ─────────────────────────────────────────────────────────

test('resolveAnim 有 patch 时求值，无 patch / 无 keys 返回 null', () => {
  const win = { __filmAnim: { '#title': { opacity: { keys: [[0, 0], [2, 1]], easing: 'linear' } }, '#bad': { opacity: {} } } };
  assert.equal(resolveAnim(win, '#title', 'opacity', 1), 0.5);
  assert.equal(resolveAnim(win, '#title', 'other', 1), null, '没有该通道');
  assert.equal(resolveAnim(win, '#missing', 'opacity', 1), null, '没有该元素');
  assert.equal(resolveAnim(win, '#bad', 'opacity', 1), null, '通道没有 keys');
  assert.equal(resolveAnim(undefined, '#title', 'opacity', 1), null, 'node 下无 window');
});

test('installEditApi 挂载 window.film.edit 与 window.__resolveAnim', () => {
  const win = { __filmAnim: { '#title': { opacity: { keys: [[0, 0], [1, 1]], easing: 'easeIn' } } } };
  const host = mockHost();
  const edit = installEditApi(win, host);
  assert.equal(win.film.edit, edit);
  assert.equal(typeof win.__resolveAnim, 'function');
  assert.equal(win.__resolveAnim('#title', 'opacity', 0.5), 0.125);
  assert.deepEqual(edit.listElements(), host.elements);
});

test('install(host) 作为页面注入入口：默认挂 globalThis.window，返回门面', () => {
  const host = mockHost();
  const hadWindow = Object.hasOwn(globalThis, 'window');
  const oldWindow = globalThis.window;
  try {
    globalThis.window = { __filmAnim: { '#title': { opacity: { keys: [[0, 0], [1, 1]] } } } };
    const edit = install(host);
    assert.equal(globalThis.window.film.edit, edit);
    assert.equal(globalThis.window.__resolveAnim('#title', 'opacity', 0.5), 0.5);
    assert.equal(typeof edit.setKeyframes, 'function');
  } finally {
    if (hadWindow) globalThis.window = oldWindow;
    else delete globalThis.window;
  }
});

test('install(host) 在无 window 的 node 下只返回门面，不写 DOM', () => {
  const hadWindow = Object.hasOwn(globalThis, 'window');
  const oldWindow = globalThis.window;
  try {
    delete globalThis.window;
    const edit = install(mockHost());
    assert.equal(typeof edit.getText, 'undefined');
    assert.equal(typeof edit.setText, 'function');
  } finally {
    if (hadWindow) globalThis.window = oldWindow;
    else delete globalThis.window;
  }
});

test('install(host, win) 可显式传 win，等价于 installEditApi(win, host)', () => {
  const host = mockHost();
  const win = {};
  const edit = install(host, win);
  assert.equal(win.film.edit, edit);
  assert.equal(typeof win.__resolveAnim, 'function');
  const win2 = {};
  assert.equal(installEditApi(win2, host), win2.film.edit);
});

// ── 门面 10 个方法 ───────────────────────────────────────────────────────

test('listElements / getPatch 读操作正确且不触发 apply', () => {
  const host = mockHost({ patches: { '#title': { at: '#title', text: '旧' } } });
  const api = createEditApi(host);
  assert.deepEqual(api.listElements(), host.elements);
  assert.deepEqual(api.getPatch('e1'), { at: '#title', text: '旧' });
  assert.deepEqual(named(host, 'get'), ['#title']);
  assert.equal(named(host, 'apply').length, 0);
});

test('setText / setStyle / setGeometry / setImage 生成正确 patch', () => {
  const host = mockHost();
  const api = createEditApi(host);
  api.setText('e1', '你好');
  assert.deepEqual(lastApply(host), { at: '#title', text: '你好' });
  api.setStyle('e1', { color: 'red', fontSize: 12 });
  assert.deepEqual(lastApply(host), { at: '#title', text: '你好', style: { color: 'red', fontSize: 12 } });
  api.setStyle('e1', { background: 'blue' });
  assert.deepEqual(lastApply(host).style, { color: 'red', fontSize: 12, background: 'blue' }, 'style 逐项合并');
  api.setGeometry('e1', { t: [2, 3], s: 1.5, r: 30 });
  assert.deepEqual(lastApply(host), { at: '#title', text: '你好', style: { color: 'red', fontSize: 12, background: 'blue' }, t: [2, 3], s: 1.5, r: 30 });
  api.setImage('e1', 'img/a.png');
  assert.deepEqual(lastApply(host), { at: '#title', text: '你好', style: { color: 'red', fontSize: 12, background: 'blue' }, t: [2, 3], s: 1.5, r: 30, src: 'img/a.png' });
});

test('setGeometry 只写给出的字段', () => {
  const host = mockHost();
  createEditApi(host).setGeometry('e1', { r: 15 });
  const patch = lastApply(host);
  assert.deepEqual(patch, { at: '#title', r: 15 });
  assert.equal('t' in patch, false);
  assert.equal('s' in patch, false);
});

test('setKeyframes 生成 anim patch 并合并已有通道', () => {
  const host = mockHost({ patches: { '#title': { at: '#title', text: '旧', anim: { rotate: { keys: [[0, 0], [1, 90]], easing: 'easeOut' } } } } });
  const api = createEditApi(host);
  api.setKeyframes('e1', 'opacity', [[0, 0], [2, 1]], 'easeIn');
  assert.deepEqual(lastApply(host), {
    at: '#title', text: '旧',
    anim: {
      rotate: { keys: [[0, 0], [1, 90]], easing: 'easeOut' },
      opacity: { keys: [[0, 0], [2, 1]], easing: 'easeIn' },
    },
  });
  api.setKeyframes('e1', 'translate', [[0, [0, 0]], [1, [10, 20]]]);
  assert.deepEqual(Object.keys(lastApply(host).anim).sort(), ['opacity', 'rotate', 'translate']);
  assert.deepEqual(lastApply(host).anim.translate, { keys: [[0, [0, 0]], [1, [10, 20]]], easing: 'linear' });
});

test('setKeyframes 写入的 patch 可被 resolveAnim 求值', () => {
  const host = mockHost();
  const api = createEditApi(host);
  api.setKeyframes('e1', 'opacity', [[0, 0], [2, 1]], 'linear');
  const patch = lastApply(host);
  const win = { __filmAnim: { [patch.at]: patch.anim } };
  assert.equal(resolveAnim(win, '#title', 'opacity', 1), 0.5);
});

test('revert 走 host.restore(selector)，不调 apply', () => {
  const host = mockHost();
  const api = createEditApi(host);
  api.revert('e1');
  assert.deepEqual(named(host, 'restore'), ['#title']);
  assert.equal(named(host, 'apply').length, 0);
});

test('applyPatch 原样透传', () => {
  const host = mockHost();
  const patch = { at: '#title', text: '直接给', src: 'img/b.png' };
  createEditApi(host).applyPatch(patch);
  assert.deepEqual(named(host, 'apply'), [patch]);
  assert.equal(lastApply(host), patch, '不复制、不改写调用方传入对象');
});

test('onDirty 订阅被触发、可取消，多个订阅者都收到 patch', () => {
  const host = mockHost();
  const api = createEditApi(host);
  const got = [];
  const off = api.onDirty((p) => got.push(['a', p]));
  api.onDirty((p) => got.push(['b', p]));
  api.setText('e1', '触发');
  assert.deepEqual(got.map(([who]) => who), ['a', 'b']);
  assert.deepEqual(got[0][1], { at: '#title', text: '触发' });
  assert.deepEqual(named(host, 'notify').length, 1, '同时通知 host');
  off();
  api.setText('e1', '再次');
  assert.deepEqual(got.map(([who]) => who), ['a', 'b', 'b'], '取消后不再收到');
});

test('eid 未列入 list 时直接当作 selector 使用；每个写操作都通知 host', () => {
  const host = mockHost();
  const api = createEditApi(host);
  api.setText('#other', '直接选择器');
  assert.deepEqual(lastApply(host), { at: '#other', text: '直接选择器' });
  const mutators = [
    () => api.setText('e1', 'x'), () => api.setStyle('e1', { color: 'red' }),
    () => api.setGeometry('e1', { s: 2 }), () => api.setImage('e1', 'a.png'),
    () => api.setKeyframes('e1', 'opacity', [[0, 0], [1, 1]]), () => api.revert('e1'),
    () => api.applyPatch({ at: '#title', text: 'y' }),
  ];
  const before = named(host, 'notify').length;
  for (const mutate of mutators) mutate();
  assert.equal(named(host, 'notify').length - before, mutators.length);
});

test('门面生成的 patch 可被 override() 直接消费', () => {
  const host = mockHost();
  const api = createEditApi(host);
  api.setText('e1', '你好');
  api.setStyle('e1', { color: 'red' });
  api.setGeometry('e1', { t: [2, 3], r: 15 });
  const el = elementLike();
  const c = { win: { document: { querySelectorAll: (at) => (at === '#title' ? [el] : []) } }, touched: new Map(), found: [] };
  override(c, named(host, 'apply'));
  assert.equal(el.childNodes[0].data, '你好');
  assert.deepEqual(el.props.get('color'), ['red', 'important']);
  assert.deepEqual(el.props.get('translate'), ['2px 3px', '']);
  assert.deepEqual(el.props.get('rotate'), ['15deg', '']);
});

// ── 元素元数据 ──────────────────────────────────────────────────────────

test('setAttrs 把元数据合入 patch，保留其它字段并通知 host', () => {
  const host = mockHost({ patches: { '#title': { at: '#title', text: '旧', attrs: { 'data-a': '1' } } } });
  const api = createEditApi(host);
  api.setAttrs('e1', { 'data-b': '2', class: null });
  assert.deepEqual(lastApply(host), { at: '#title', text: '旧', attrs: { 'data-a': '1', 'data-b': '2', class: null } });
  assert.equal(named(host, 'notify').length, 1);
  assert.deepEqual(api.getAttrs('e1'), { 'data-a': '1', 'data-b': '2', class: null });
});

test('setAttrs 在没有旧 patch 时只写 at 与 attrs；getAttrs 无 patch 返回 null', () => {
  const host = mockHost();
  const api = createEditApi(host);
  api.setAttrs('#other', { 'data-x': 'y' });
  assert.deepEqual(lastApply(host), { at: '#other', attrs: { 'data-x': 'y' } });
  assert.equal(api.getAttrs('#missing'), null);
});

test('setAttrs 生成的 attr patch 可被 override() 直接消费', () => {
  const host = mockHost();
  const api = createEditApi(host);
  api.setAttrs('e1', { 'data-note': 'new', class: null });
  const attrs = new Map([['data-note', 'old'], ['class', 'kept']]);
  const el = {
    ...elementLike(), attrs,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
  };
  const c = { win: { document: { querySelectorAll: (at) => (at === '#title' ? [el] : []) } }, touched: new Map(), found: [] };
  override(c, named(host, 'apply'));
  assert.equal(el.getAttribute('data-note'), 'new');
  assert.equal(el.getAttribute('class'), null, 'null 删除属性');
});

const metadataEl = (attrs) => ({
  getAttribute: (name) => (name === 'data-eid' ? attrs['data-eid'] ?? null : null),
  attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
});

test('listMetadata 返回每个 data-eid 元素的 attrs 快照，至少含 data-*', () => {
  const host = mockHost({
    elements: [
      { eid: 'e1', selector: '#title', kind: 'text', label: '标题', editable: true },
      { eid: 'e2', selector: '[data-eid="e2"]', kind: 'image', label: '图', editable: true },
      { eid: 'plain', selector: '#plain', kind: 'text', label: '无元数据', editable: true },
    ],
  });
  const bySelector = {
    '#title': metadataEl({ 'data-eid': 'e1', id: 'title', class: 'headline', 'aria-label': '标题', 'data-note': 'hi', 'data-source': 'a.mp4', 'data-origin': '1', 'data-openfilm-copy': 'yes', src: 'x.png', onclick: 'alert(1)' }),
    '[data-eid="e2"]': metadataEl({ 'data-eid': 'e2', 'data-x': 'y', role: 'img' }),
    '#plain': metadataEl({ id: 'plain' }),
  };
  host.query = (selector) => { host.calls.push(['query', selector]); return bySelector[selector] ?? null; };
  const api = createEditApi(host);
  assert.deepEqual(api.listMetadata(), [
    { eid: 'e1', selector: '#title', attrs: { class: 'headline', 'aria-label': '标题', 'data-note': 'hi' } },
    { eid: 'e2', selector: '[data-eid="e2"]', attrs: { 'data-x': 'y', role: 'img' } },
  ], '不含没有 data-eid 的元素；不暴露 id/src/onclick 及保留键等不可编辑属性');
});

test('listMetadata 在没有 query 的 host 上返回空列表，不抛错', () => {
  const host = mockHost();
  delete host.query;
  assert.deepEqual(createEditApi(host).listMetadata(), []);
});

test('install 挂载的 window.film.edit 暴露全部元数据方法', () => {
  const win = {};
  const edit = installEditApi(win, mockHost());
  for (const name of ['setAttrs', 'getAttrs', 'listMetadata']) assert.equal(typeof edit[name], 'function', name);
  assert.equal(win.film.edit, edit);
});
