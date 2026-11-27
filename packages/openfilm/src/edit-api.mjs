/**
 * 编辑门面与关键帧求值：纯模块，零 DOM 依赖，可在 node 下直接单测。
 * P1D 注入页面时调用 installEditApi(win, host)；host 是页面提供的适配器，门面只把调用翻译成 EditPatch。
 *
 * 缓动选择：经典三次缓动（与 CSS ease 家族同形）——easeIn = p³，easeOut = 1-(1-p)³，
 * easeInOut = p<0.5 ? 4p³ : 1-(-2p+2)³/2；未知名字回退 linear。
 */

const EASINGS = {
  linear: (p) => p,
  easeIn: (p) => p * p * p,
  easeOut: (p) => 1 - (1 - p) ** 3,
  easeInOut: (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2),
};

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const copy = (v) => (Array.isArray(v) ? [...v] : v);
/** The attributes listMetadata offers for editing: the same set an override's `attrs` may write. */
const METADATA_ATTR = /^(?:data-[a-z0-9-]+|aria-[a-z]+|class|alt|title|role)$/;
/** data-eid addresses an element; data-source/data-origin and data-openfilm-* drive the editor itself. */
const RESERVED_ATTR = (k) => k === 'data-eid' || k === 'data-source' || k === 'data-origin' || k.startsWith('data-openfilm-');

/** 在两端之间插值：数字直接插，数字数组逐分量插（长度不齐的分量保持原值）。 */
function mix(a, b, p) {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.map((v, i) => (b[i] === undefined ? v : v + (b[i] - v) * p));
  }
  return a + (b - a) * p;
}

/**
 * keys 为 [[秒, value], ...]，秒单调不减；t 落在两端之外取端点值；
 * 同一秒上的相邻键取后一个（阶跃）。返回新值，不改动 keys。
 */
export function evaluateAnim(keys, t, easing = 'linear') {
  if (!Array.isArray(keys) || keys.length === 0) return null;
  if (Number.isNaN(t) || t <= keys[0][0]) return copy(keys[0][1]);
  const last = keys[keys.length - 1];
  if (t >= last[0]) return copy(last[1]);
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1][0] <= t) i++;
  const [t0, v0] = keys[i];
  const [t1, v1] = keys[i + 1];
  const span = t1 - t0;
  const raw = span > 0 ? (t - t0) / span : 1;
  const f = EASINGS[easing] ?? EASINGS.linear;
  return mix(v0, v1, f(clamp01(raw)));
}

/** 读 win.__filmAnim[selector][channel]（形如 { keys, easing }），无 keys 返回 null。 */
export function resolveAnim(win, selector, channel, t) {
  const entry = win?.__filmAnim?.[selector]?.[channel];
  if (!entry) return null;
  const keys = Array.isArray(entry) ? entry : entry.keys;
  if (!Array.isArray(keys) || keys.length === 0) return null;
  return evaluateAnim(keys, t, Array.isArray(entry) ? 'linear' : (entry.easing ?? 'linear'));
}

/**
 * host 适配器契约（由 P1D 注入）：
 *   query(selector) -> Element|null、apply(patch)、restore(selector)、
 *   list() -> [{ eid, selector, kind, label, editable }]、get(selector) -> EditPatch|null、notify()
 * host.apply 以 patch.at 为键替换该元素的 patch（门面在调用前已自行合并旧字段）。
 * eid 不在 list() 中时直接当作 selector 使用。
 */
export function createEditApi(host) {
  const listeners = new Set();
  let listCache = null;

  const entries = () => {
    if (listCache === null) {
      const list = host.list?.();
      listCache = Array.isArray(list) ? list : [];
    }
    return listCache;
  };
  const selectorFor = (eid) => entries().find((x) => x?.eid === eid)?.selector ?? eid;
  const baseFor = (at) => host.get?.(at) ?? {};
  const changed = (patch) => {
    host.notify?.();
    for (const cb of [...listeners]) cb(patch);
  };
  const apply = (patch) => {
    host.apply(patch);
    changed(patch);
  };

  return {
    listElements() {
      const list = host.list?.();
      listCache = Array.isArray(list) ? list : [];
      return listCache;
    },
    getPatch(eid) {
      return host.get?.(selectorFor(eid)) ?? null;
    },
    setText(eid, text) {
      const at = selectorFor(eid);
      apply({ ...baseFor(at), at, text });
    },
    setStyle(eid, css) {
      const at = selectorFor(eid);
      const base = baseFor(at);
      apply({ ...base, at, style: { ...(base.style ?? {}), ...(css ?? {}) } });
    },
    setGeometry(eid, geometry = {}) {
      const at = selectorFor(eid);
      const patch = { ...baseFor(at), at };
      for (const k of ['t', 's', 'r']) if (geometry?.[k] !== undefined) patch[k] = geometry[k];
      apply(patch);
    },
    setImage(eid, src) {
      const at = selectorFor(eid);
      apply({ ...baseFor(at), at, src });
    },
    setAttrs(eid, attrs) {
      const at = selectorFor(eid);
      const base = baseFor(at);
      apply({ ...base, at, attrs: { ...(base.attrs ?? {}), ...(attrs ?? {}) } });
    },
    getAttrs(eid) {
      return host.get?.(selectorFor(eid))?.attrs ?? null;
    },
    /**
     * Every data-eid element's editable attributes as the page drew them: [{ eid, selector, attrs }, …]. The
     * reserved keys (data-eid, data-source, data-origin, data-openfilm-*) are left out, as are id/src/style —
     * they address an element or drive the editor. Unlike getPatch (the person's edits), this reads the live DOM —
     * the host already exposes query() for that, so the facade stays DOM-free and works identically in playback
     * and thumbnails.
     */
    listMetadata() {
      const out = [];
      for (const entry of entries()) {
        let el;
        try { el = host.query?.(entry.selector); } catch { continue; }
        if (!el || el.getAttribute?.('data-eid') == null) continue;
        const attrs = {};
        for (const attr of el.attributes ?? []) {
          if (!RESERVED_ATTR(attr.name) && METADATA_ATTR.test(attr.name)) attrs[attr.name] = attr.value;
        }
        out.push({ eid: entry.eid, selector: entry.selector, attrs });
      }
      return out;
    },
    setKeyframes(eid, channel, keys, easing = 'linear') {
      const at = selectorFor(eid);
      const base = baseFor(at);
      // 合并：该元素已有其它通道的 anim 必须保留
      apply({ ...base, at, anim: { ...(base.anim ?? {}), [channel]: { keys, easing } } });
    },
    revert(eid) {
      const at = selectorFor(eid);
      host.restore?.(at);
      listCache = null;
      changed({ at, revert: true });
    },
    applyPatch(patch) {
      apply(patch);
    },
    onDirty(cb) {
      if (typeof cb === 'function') listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

/**
 * P1D 页面注入入口：install(host) 把门面与求值器挂到当前页面的 window，
 * 即 win.film.edit 与 win.__resolveAnim，返回门面对象。
 * 省略 win 时取 globalThis.window；node 下没有 window 则只返回门面、不碰 DOM。
 */
export function install(host, win = globalThis.window) {
  const edit = createEditApi(host);
  if (win) {
    win.film ??= {};
    win.film.edit = edit;
    win.__resolveAnim = (selector, channel, t) => resolveAnim(win, selector, channel, t);
  }
  return edit;
}

/** 显式传 win 的等价入口（node 单测或注入方已持有 win 时用）。 */
export function installEditApi(win, host) {
  return install(host, win);
}
