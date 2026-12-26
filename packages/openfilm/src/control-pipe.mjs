// @ts-check
/**
 * 桌面控制管道（Windows Named Pipe / Unix domain socket）共享传输层：
 * - 桌面主进程起服务端（`startControlPipe`），外部 `openfilm open`（client.mjs）优先直连它，不再绕 HTTP + 多页广播。
 * - 简单 JSON 行协议：`{ id, token, method, params }` → `{ id, ok, result | error }`，支持并发多客户端与请求 id 匹配。
 * - 鉴权：token 保存在用户 profile 下 `<sharedHome>/control-token`（0600），不知道 token 的本地进程连上管道也调不动。
 * - 无第三方依赖；服务端 `close()` 同步清理连接与 socket 文件，可在 Electron `will-quit` 里直接调用。
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const FORBIDDEN_METHODS = new Set(['__proto__', 'prototype', 'constructor']);

/** 计算默认共享 home（必须与 CLI 默认一致：优先 SHARED_HOME，其次 OPENFILM_HOME，最后 ~/.hhai-studio）。 */
export function defaultControlHome() {
  return process.env.OPENFILM_SHARED_HOME || process.env.OPENFILM_HOME || join(homedir(), '.hhai-studio');
}

/** 计算控制管道地址（同名哈希在不同机器/用户 profile 下隔离，可用 OPENFILM_CONTROL_PIPE 覆盖）。 @param {string} [home] */
export function controlPipeAddress(home = defaultControlHome()) {
  if (process.env.OPENFILM_CONTROL_PIPE) return process.env.OPENFILM_CONTROL_PIPE;
  const hash = createHash('sha256').update(resolve(home).toLowerCase()).digest('hex').slice(0, 16);
  return process.platform === 'win32' ? `\\\\.\\pipe\\hhai-studio-${hash}` : join(tmpdir(), `hhai-studio-${hash}.sock`);
}

/** token 文件位置。 @param {string} [home] */
export function controlTokenFile(home = defaultControlHome()) {
  return join(home, 'control-token');
}

/** 读取已有 token（不存在或太短返回 ''）。 @param {string} [home] */
export function readControlToken(home = defaultControlHome()) {
  try { return String(readFileSync(controlTokenFile(home), 'utf8')).trim(); } catch { return ''; }
}

/** 确保 control-token 存在（首次生成 48 位十六进制随机 token，0600）。 @param {string} [home] */
export function ensureControlToken(home = defaultControlHome()) {
  const existing = readControlToken(home);
  if (existing.length >= 32) return existing;
  mkdirSync(home, { recursive: true });
  const token = randomBytes(24).toString('hex');
  const file = controlTokenFile(home);
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* Windows 上 chmod 忽略即可 */ }
  return token;
}

/**
 * 启动控制管道服务端。
 * @param {{ address?: string, token: string, handlers?: Record<string, (params?: any) => any>, maxLineBytes?: number, log?: (line: string) => void }} opts
 * @returns {Promise<{ address: string, close: () => void, activeConnections: () => number }>}
 */
export function startControlPipe(opts) {
  const address = opts.address || controlPipeAddress();
  const token = String(opts.token || '');
  if (token.length < 32) throw new Error('control pipe token must be at least 32 chars');
  const maxLine = Number(opts.maxLineBytes) > 1024 ? Number(opts.maxLineBytes) : 65_536;
  const handlers = opts.handlers || {};
  const log = opts.log || (() => {});
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set();

  const server = createServer((sock) => {
    sockets.add(sock);
    let buffer = '';
    sock.setEncoding('utf8');
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => { /* 客户端中途断开：忽略，close 事件会清集合 */ });
    sock.on('data', (chunk) => {
      buffer += String(chunk);
      if (buffer.length > maxLine && !buffer.includes('\n')) { sock.destroy(); return; }
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        if (!line.trim()) continue;
        void handleLine(sock, line);
      }
    });
  });

  async function handleLine(/** @type {import('node:net').Socket} */ sock, /** @type {string} */ line) {
    /** @type {any} */
    let msg = null;
    try { msg = JSON.parse(line); } catch { writeReply(sock, { id: null, ok: false, error: 'invalid JSON' }); return; }
    const id = msg && (typeof msg.id === 'string' || typeof msg.id === 'number') ? msg.id : null;
    if (!msg || typeof msg !== 'object' || !token || msg.token !== token) {
      writeReply(sock, { id, ok: false, error: 'unauthorized' });
      return;
    }
    const method = typeof msg.method === 'string' ? msg.method : '';
    if (!method || FORBIDDEN_METHODS.has(method) || !Object.prototype.hasOwnProperty.call(handlers, method) || typeof handlers[method] !== 'function') {
      writeReply(sock, { id, ok: false, error: `unknown method: ${method}` });
      return;
    }
    try {
      const result = await handlers[method](msg.params ?? {});
      writeReply(sock, { id, ok: true, result: result === undefined ? null : result });
    } catch (e) {
      writeReply(sock, { id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  function writeReply(/** @type {import('node:net').Socket} */ sock, /** @type {any} */ payload) {
    try {
      if (sock.writable && !sock.destroyed) sock.write(`${JSON.stringify(payload)}\n`);
    } catch (e) { log(`control pipe write failed: ${e instanceof Error ? e.message : String(e)}`); }
  }

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    if (process.platform !== 'win32' && !address.startsWith('\\\\.\\pipe\\')) {
      try { if (existsSync(address)) rmSync(address, { force: true }); } catch { /* 忽略 */ }
    }
    server.listen(address, () => {
      server.removeListener('error', reject);
      let closed = false;
      resolvePromise({
        address,
        activeConnections: () => sockets.size,
        close: () => {
          if (closed) return;
          closed = true;
          for (const sock of sockets) { try { sock.destroy(); } catch { /* 忽略 */ } }
          sockets.clear();
          try { server.close(); } catch { /* 已关 */ }
          if (process.platform !== 'win32' && !address.startsWith('\\\\.\\pipe\\')) {
            try { rmSync(address, { force: true }); } catch { /* 忽略 */ }
          }
        },
      });
    });
  });
}

/** 通过控制管道发一个请求并等对应 id 的响应（超时/连不上/鉴权失败都 reject，由调用方决定是否回退 HTTP）。 */
/**
 * @param {{ address?: string, token?: string, method: string, params?: any, timeoutMs?: number }} opts
 * @returns {Promise<any>}
 */
export function callControlPipe(opts) {
  const { address = controlPipeAddress(), token = readControlToken(), method, params = {}, timeoutMs = 2500 } = opts;
  if (!token) return Promise.reject(new Error('control token missing'));
  return new Promise((resolvePromise, reject) => {
    const id = randomBytes(12).toString('hex');
    let buffer = '';
    let settled = false;
    /** @param {Error | null} err @param {any} [value] */
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch { /* 忽略 */ }
      if (err) reject(err); else resolvePromise(value);
    };
    const timer = setTimeout(() => finish(new Error(`control pipe timeout after ${timeoutMs} ms`)), timeoutMs);
    const sock = createConnection({ path: address });
    sock.setEncoding('utf8');
    sock.on('connect', () => {
      sock.write(`${JSON.stringify({ id, token, method, params })}\n`);
    });
    sock.on('data', (chunk) => {
      buffer += String(chunk);
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg?.id !== id) continue;
        if (msg.ok) finish(null, msg.result);
        else finish(new Error(msg.error || 'control pipe request failed'));
        return;
      }
    });
    sock.on('error', (err) => finish(err));
    sock.on('end', () => { if (!settled) finish(new Error('control pipe closed before reply')); });
  });
}
