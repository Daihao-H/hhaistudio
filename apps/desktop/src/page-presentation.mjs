/** Switch native pages without exposing the empty window between their frames. No Electron dependency. */
export function createPagePresentation({ prepare, resume, present, discard, fallback = null, onError = () => {} }) {
  const pages = new Map();
  const retired = new Set();
  let current = null;
  let wanted = null;
  let request = 0;

  function remove(id) {
    const page = pages.get(id);
    pages.delete(id);
    retired.delete(id);
    if (page) discard(id, page.view);
  }
  function ensure(id) {
    let page = pages.get(id);
    if (page) return page;
    const prepared = prepare(id);
    page = { view: prepared.view, loaded: false, ready: null };
    pages.set(id, page);
    page.ready = Promise.resolve(prepared.ready).then(() => { page.loaded = true; }, (error) => {
      if (pages.get(id) === page) remove(id);
      throw error;
    });
    // A preloaded page may never be shown. Its failure must still be handled.
    void page.ready.catch(() => {});
    return page;
  }
  function commit(id, page, ticket) {
    if (ticket !== request || wanted !== id || retired.has(id) || pages.get(id) !== page) return false;
    present(id, page.view);
    current = id;
    for (const old of [...retired]) if (old !== id) remove(old);
    return true;
  }
  function failed(id, ticket, error) {
    // Closing a loading tab destroys its view and rejects loadURL. It is not a failed destination.
    if (ticket !== request || wanted !== id || retired.has(id)) return Promise.resolve(false);
    onError(error);
    if (fallback == null || id === fallback) return Promise.resolve(false);
    return show(fallback).then(() => false);
  }
  function show(id) {
    wanted = id;
    const ticket = ++request;
    let page;
    try { page = ensure(id); } catch (error) { return failed(id, ticket, error); }
    // Returning to the current page cancels a pending switch without disturbing its native surface.
    if (page.loaded && current === id && !retired.has(id)) return Promise.resolve(true);
    // A hidden native view may have lost its compositor surface, even though its document is loaded. Resume it
    // underneath the outgoing page, and wait for its new frame before exposing it.
    if (page.loaded && !resume) return Promise.resolve(commit(id, page, ticket));
    const ready = page.loaded
      ? (page.resuming ??= Promise.resolve().then(() => resume(id, page.view)).finally(() => { page.resuming = null; }))
      : page.ready;
    return ready.then(() => commit(id, page, ticket), (error) => failed(id, ticket, error));
  }
  return {
    currentId: () => current,
    wantedId: () => wanted,
    show,
    warm(id) { return ensure(id).ready.then(() => true, () => false); },
    retire(id) {
      retired.add(id);
      // The outgoing page remains until its replacement is presented.
      if (id !== current) remove(id);
    },
    drop(id) {
      if (id === current || id === wanted) return false;
      remove(id);
      return true;
    },
  };
}

/**
 * 等到页面装载有个结果：**用事件，不只信 `loadURL()` 的 promise**。
 *
 * `loadURL` 的 promise 会在 `did-finish-load` 时兑现；可它偶尔一直不兑现 —— 视图还没挂进窗口、`/open` 是
 * 302 跳转、被 `will-navigate` 挡一下，都会出现「文档明明画出来了，promise 却永远 pending」的情况。
 * 2026-12-24 实测：首页 DOM 已经是「我的项目」，`preparePage` 还在等 promise，超时后整窗留白。
 * 所以装载这件事以事件为准：`did-finish-load` 就是好了，`did-fail-load`（主框架、非 -3 中止）才是坏了。
 */
function settled(contents, timeoutMs) {
  let cancelled = false;
  let stop = () => {};
  const ready = new Promise((resolve, reject) => {
    let timer;
    const done = (error) => {
      clearTimeout(timer);
      contents.removeListener('did-finish-load', onLoad);
      contents.removeListener('did-fail-load', onFail);
      if (cancelled) { resolve(); return; }
      if (error) reject(error); else resolve();
    };
    const onLoad = () => done();
    const onFail = (_event, code, description, _url, mainFrame) => {
      /* -3 是「被停下」（另一个地址接手、页面关掉），不是装载失败 */
      if (mainFrame && code !== -3) done(new Error(`${description} (${code})`));
    };
    timer = setTimeout(() => done(new Error('Page loading timed out')), timeoutMs);
    contents.on('did-finish-load', onLoad);
    contents.on('did-fail-load', onFail);
    stop = () => done();
  });
  return { ready, cancel: () => { cancelled = true; stop(); } };
}

/** Bound the document load and, where the native view needs it, wait for a paint before showing it. */
export async function preparePage(contents, url, { loadTimeoutMs = 15_000, waitForPaint = true, ...frameOptions } = {}) {
  /* 装载以「事件」为准（见上面 settled）：`loadURL` 的 promise 不兑现也不算失败，只要文档真到了就好。
     没有事件（单测里的假 contents）时退回「只信 loadURL + 超时」。 */
  const alive = () => (typeof contents.isDestroyed === 'function' ? !contents.isDestroyed() : true);
  const wait = typeof contents.on === 'function' && typeof contents.removeListener === 'function'
    ? settled(contents, loadTimeoutMs)
    : null;
  let timer;
  if (wait) wait.ready.catch(() => {});
  try {
    await Promise.race([
      contents.loadURL(url),
      ...(wait ? [wait.ready] : [new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Page loading timed out')), loadTimeoutMs);
      })]),
    ]);
  } catch (error) {
    /* 一次装载超时就停下这次的装载，别让半个页面留在这个视图上 */
    if (/Page loading timed out/.test(String(error?.message ?? '')) && alive() && typeof contents.stop === 'function') contents.stop();
    throw error;
  } finally { clearTimeout(timer); wait?.cancel(); }
  if (!alive()) throw new Error('Page closed while loading');
  if (waitForPaint) await paintPage(contents, frameOptions);
}

/** Wait for the editor's DOM and a refreshed compositor frame, for new documents and resumed native views alike. */
export async function paintPage(contents, { paintTimeoutMs = 500, readySelector = null, readyTimeoutMs = 15_000 } = {}) {
  let timer;
  const timeout = readySelector ? readyTimeoutMs : paintTimeoutMs;
  try {
    const painted = await Promise.race([
      contents.executeJavaScript(`(${waitForPageFrame.toString()})(${timeout}, ${JSON.stringify(readySelector)})`),
      // Also bound the host-side wait if the renderer stops responding before it can run its timer.
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeout); }),
    ]);
    if (readySelector && !painted) throw new Error('Editor did not become ready');
  } finally { clearTimeout(timer); }
  if (contents.isDestroyed()) throw new Error('Page closed while painting');
  // requestAnimationFrame runs before paint. A tiny capture also waits for Chromium's submitted surface, without
  // retaining a full-window bitmap or showing the destination over the outgoing page.
  if (contents.capturePage) {
    try {
      await Promise.race([
        contents.capturePage({ x: 0, y: 0, width: 1, height: 1 }, { stayHidden: true }),
        new Promise(resolve => { timer = setTimeout(resolve, paintTimeoutMs); }),
      ]);
    } finally { clearTimeout(timer); }
    if (contents.isDestroyed()) throw new Error('Page closed while capturing its frame');
  }
}

/** Runs inside the loaded page. A hidden/throttled renderer may not produce animation frames. */
export function waitForPageFrame(timeoutMs, readySelector = null) {
  return new Promise((resolve) => {
    let frame, count = 0;
    const finish = (painted) => { clearTimeout(timer); cancelAnimationFrame(frame); resolve(painted); };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const tick = () => {
      if (readySelector && !document.querySelector(readySelector)) count = 0;
      else if (++count === 2) { finish(true); return; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  });
}

/** Show and raise the replacement before hiding any previously visible page. */
export function revealPage(parent, target, pages) {
  target.setVisible(true);
  parent.addChildView(target);
  for (const page of pages) if (page !== target) page.setVisible(false);
  target.webContents.focus();
}

/** Native views remember their old hover target while hidden. Refresh it at the real cursor before painting. */
export function syncPagePointer(contents, cursor, bounds) {
  const x = Math.round(cursor.x - bounds.x), y = Math.round(cursor.y - bounds.y);
  contents.sendInputEvent({
    type: x >= 0 && y >= 0 && x < bounds.width && y < bounds.height ? 'mouseMove' : 'mouseLeave',
    x, y, globalX: cursor.x, globalY: cursor.y,
  });
}
