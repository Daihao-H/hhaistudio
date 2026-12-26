/**
 * Minimal CDP client for one Electron WebContentsView target.
 *
 * Why not Playwright `connectOverCDP`: desktop opens each project in its own WebContentsView
 * (`http://127.0.0.1:<port>/projects/<id>?...`). That target shows up in `/json/list`, but
 * Playwright's default context only enumerates BrowserWindow pages, so `.pages()` never sees it
 * and driving the HOME page's `goto` gets redirected back to `/`.
 *
 * This adapter implements only the page surface `scenarios.mjs` and `measure.mjs` use.
 */
import { writeFileSync } from 'node:fs';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function listTargets(cdp) {
  const base = String(cdp).startsWith('http') ? cdp : `http://127.0.0.1:${cdp}`;
  const res = await fetch(`${base}/json/list`);
  if (!res.ok) throw new Error(`/json/list failed: ${res.status}`);
  return res.json();
}

export class CdpView {
  /** @param {string} wsUrl @param {string} targetUrl */
  constructor(wsUrl, targetUrl) {
    this.wsUrl = wsUrl;
    this.targetUrl = targetUrl;
    this.seq = 0;
    /** @type {Map<number, { resolve: Function, reject: Function }>} */
    this.pending = new Map();
    /** @type {Map<string, number>} */
    this.contexts = new Map();
    this.listeners = new Map();
    this.frameHandles = [];
    this.closed = false;
  }

  static async open(wsUrl, targetUrl) {
    const view = new CdpView(wsUrl, targetUrl);
    await view.connect();
    return view;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error('CDP websocket open timeout')), 10_000);
      ws.addEventListener('open', async () => {
        clearTimeout(timer);
        try {
          await this.send('Page.enable');
          await this.send('Runtime.enable');
          await this.refreshFrames();
          resolve();
        } catch (e) { try { ws.close(); } catch { /* ignore */ } reject(e); }
      });
      ws.addEventListener('message', (event) => {
        void (async () => {
          let raw = event.data;
          if (typeof raw !== 'string') {
            raw = typeof raw?.text === 'function' ? await raw.text() : Buffer.from(raw).toString('utf8');
          }
          const msg = JSON.parse(String(raw));
          if (msg.id && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(`${p.method || 'CDP'}: ${msg.error.message ?? 'CDP error'} (${msg.error.code})`));
            else p.resolve(msg.result ?? {});
          } else if (msg.method) {
            if (msg.method === 'Page.frameNavigated' || msg.method === 'Page.loadEventFired') {
              this.contexts.clear();
            }
            if (msg.method === 'Page.frameNavigated' || msg.method === 'Page.frameAttached' || msg.method === 'Page.frameDetached') {
              void this.refreshFrames().catch(() => {});
            }
            for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params);
          }
        })();
      });
      ws.addEventListener('close', () => {
        try {
          this.closed = true;
          this.failAll(new Error('CDP websocket closed'));
        } catch (err) {
          process.stderr.write(`[cdp close handler error] ${err?.stack ?? err}\n`);
        }
      });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP websocket error')); });
    });
  }

  send(method, params = {}) {
    if (this.closed || this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP websocket not open'));
    const id = ++this.seq;
    const promise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (e) {
        this.pending.delete(id);
        reject(e);
      }
    });
    /* Mark handled at creation: callers still see rejection on await, but a socket closing with
       in-flight sends can never surface as an unhandled rejection and crash the bench runner. */
    promise.catch(() => {});
    return promise;
  }

  failAll(reason) {
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
  }

  url() { return this.targetUrl; }
  mainFrame() { return this.rootFrameHandle(); }
  frames() {
    return this.frameHandles.length ? this.frameHandles : [this.rootFrameHandle()];
  }

  async refreshFrames() {
    const tree = await this.send('Page.getFrameTree');
    const handles = [];
    const walk = (node, depth) => {
      const id = node.frame.id;
      if (depth === 0) handles.push(this.rootFrameHandle(id));
      else handles.push(this.childFrameHandle(id));
      for (const c of node.childFrames ?? []) walk(c, depth + 1);
    };
    walk(tree.frameTree, 0);
    this.frameHandles = handles;
  }

  rootFrameHandle(frameId) {
    return { evaluate: (fn, arg) => this.evaluate(fn, arg, undefined, frameId) };
  }

  childFrameHandle(frameId) {
    return {
      evaluate: async (fn, arg) => {
        let ctx = this.contexts.get(frameId);
        if (!ctx) {
          const made = await this.send('Page.createIsolatedWorld', { frameId, worldName: 'hh-bench' });
          ctx = made.executionContextId;
          this.contexts.set(frameId, ctx);
        }
        return this.evaluate(fn, arg, ctx).catch((e) => {
          this.contexts.delete(frameId);
          throw e;
        });
      },
    };
  }

  /** @param {string} selector */
  async $ (selector) {
    const found = await this.evaluate((s) => Boolean(document.querySelector(s)), selector);
    return found ? { contentFrame: async () => this.frames()[1] ?? this.rootFrameHandle() } : null;
  }

  locator(selector) {
    return {
      boundingBox: async () => this.evaluate((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      }, selector),
    };
  }

  get mouse() {
    let last = { x: 0, y: 0, buttons: 0 };
    /* CDP Input.dispatchMouseEvent 的 x/y 是 integer：标尺高度为奇数时中心 y 会带 .5，必须取整否则 -32602 */
    const send = (type, extra) => this.send('Input.dispatchMouseEvent', { type, button: 'left', buttons: last.buttons, ...extra, x: Math.round(extra.x), y: Math.round(extra.y) });
    return {
      move: async (x, y) => { last = { ...last, x, y }; await send('mouseMoved', { x: Math.round(x), y: Math.round(y) }); },
      down: async () => { last.buttons = 1; await send('mousePressed', { ...last, clickCount: 1, buttons: 1 }); },
      up: async () => { last.buttons = 0; await send('mouseReleased', { ...last, clickCount: 1, buttons: 0 }); },
    };
  }

  get keyboard() {
    const KEYS = {
      Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32, text: ' ' },
      Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' },
    };
    return {
      press: async (name) => {
        const k = KEYS[name] ?? { key: name, code: name, windowsVirtualKeyCode: 0, nativeVirtualKeyCode: 0 };
        await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...k });
        const up = { ...k };
        delete up.text;
        await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...up });
      },
      insertText: async (text) => { await this.send('Input.insertText', { text }); },
    };
  }

  async click(selector) {
    const box = await this.locator(selector).boundingBox();
    if (!box) throw new Error(`no element for ${selector}`);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await this.bringToFront();
    await this.evaluate((s) => { document.querySelector(s)?.focus(); }, selector).catch(() => {});
    await this.mouse.move(x, y);
    await this.mouse.down();
    await this.mouse.up();
    await this.evaluate((s) => { document.querySelector(s)?.focus(); }, selector).catch(() => {});
  }

  async bringToFront() {
    try { await this.send('Page.bringToFront'); } catch { /* not needed */ }
  }

  async reload() {
    this.contexts.clear();
    await this.send('Page.reload', { ignoreCache: true });
    await sleep(800);
  }

  async screenshot({ path }) {
    const shot = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path, Buffer.from(shot.data, 'base64'));
  }

  async evaluate(fn, arg, contextId) {
    const expression = typeof fn === 'string'
      ? fn
      : `(${fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`;
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
      ...(contextId ? { contextId } : {}),
    });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error(d.exception?.description || d.text || 'Runtime.evaluate failed');
    }
    return res.result?.value;
  }

  close() {
    this.closed = true;
    this.failAll(new Error('CDP websocket closed'));
    try { this.ws.close(); } catch { /* already closed */ }
  }
}

/** Find and attach to the open project's WebContentsView (`/projects/<id>`). */
export async function attachProjectView(cdp, timeoutMs = 60_000) {
  const base = String(cdp).startsWith('http') ? cdp : `http://127.0.0.1:${cdp}`;
  const end = Date.now() + timeoutMs;
  let lastError = '';
  for (;;) {
    try {
      const targets = await listTargets(base);
      const target = targets.find((t) => t.type === 'page' && (/\/projects\//.test(t.url) || /to=%2Fprojects%2F/i.test(t.url)) && t.webSocketDebuggerUrl);
      if (target) return await CdpView.open(target.webSocketDebuggerUrl, target.url);
      lastError = `targets seen: ${targets.filter((t) => t.type === 'page').map((t) => t.url).join(' | ')}`;
    } catch (err) {
      lastError = String(err?.stack ?? err?.message ?? err);
    }
    if (Date.now() > end) throw new Error(`timed out waiting for project WebContentsView in /json/list; last: ${lastError}`);
    await sleep(200);
  }
}

