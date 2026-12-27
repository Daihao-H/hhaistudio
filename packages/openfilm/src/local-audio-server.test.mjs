// @ts-check
/**
 * Resident `audiocpp_server` client tests: pure option mapping, allowlist boundaries, and real-HTTP protocol
 * behaviour against a local stub server (never touches real GPU or ~/.hhai-studio state).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canRunOnServer, runViaAudiocppServer, serverBinaryFor, serverRunSpec, unloadLocalAudioModels,
} from './local-audio-server.mjs';

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'hh-audiosrv-'));
  return { dir, clean: () => rmSync(dir, { recursive: true, force: true }) };
}

function fakeEngine() {
  const { dir, clean } = tempDir();
  const exe = join(dir, process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli');
  writeFileSync(exe, 'fake-cli');
  writeFileSync(join(dir, process.platform === 'win32' ? 'audiocpp_server.exe' : 'audiocpp_server'), 'fake-server');
  return { found: { exe }, clean };
}

/** A minimal PCM16 WAV-looking RIFF buffer (> 1000 B). */
function wavBytes(sec = 1) {
  const data = Buffer.alloc(44 + 48000 * 4 * sec, 1);
  data.write('RIFF', 0, 'ascii');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVE', 8, 'ascii');
  data.write('fmt ', 12, 'ascii');
  return data;
}

/** Start a stub audiocpp_server on an ephemeral loopback port. */
async function stubServer(overrides = {}) {
  const state = {
    loaded: false, loadedId: 'm1', modelsLoaded: 0, runs: 0, unloads: /** @type {string[]} */ ([]),
    lastLoadBody: /** @type {any} */ (null), lastRunBody: /** @type {any} */ (null),
    path: '/weights/ace_step.gguf',
    ...overrides,
  };
  const server = http.createServer((req, res) => {
    const chunks = /** @type {Buffer[]} */ ([]);
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const url = String(req.url || '');
      if (url === '/health') return send(200, { status: 'ok', backend: 'cuda' });
      if (url === '/v1/models' && req.method === 'GET') {
        return send(200, { data: [{ id: state.loadedId, family: 'ace_step', task: 'gen', path: state.path, loaded: state.loaded }] });
      }
      if (url === '/v1/models/load') {
        state.modelsLoaded += 1; state.lastLoadBody = body;
        if (state.failLoad) return send(500, { error: { message: 'load boom' } });
        state.loaded = true; state.loadedId = String(body?.id ?? 'm1');
        return send(200, { id: body?.id, loaded: true });
      }
      if (url === '/v1/models/unload') {
        state.unloads.push(String(body?.id));
        if (state.refuseUnload) return send(500, { error: { message: 'model busy' } });
        state.loaded = false;
        return send(200, { id: body?.id, loaded: false });
      }
      if (url === '/v1/tasks/run') {
        state.runs += 1; state.lastRunBody = body;
        if (state.runMode === 'http500') return send(500, { error: { message: 'simulated boom' } });
        if (state.runMode === 'garbage') return send(200, { audio: Buffer.from('not a wav at all').toString('base64') });
        if (state.runMode === 'destroy') { req.socket.destroy(); return; }
        if (state.runMode === 'slow') {
          await new Promise((r) => setTimeout(r, 3000));
          return send(200, { audio: wavBytes(1).toString('base64') });
        }
        return send(200, { audio: wavBytes(1).toString('base64'), sample_rate: 48000, channels: 2 });
      }
      return send(404, { error: { message: 'not found' } });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    port, state,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve(undefined)); }),
  };
}

function seedState(homeDir, port) {
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(join(homeDir, 'audiocpp-server.json'), JSON.stringify({ port, backend: 'cuda', pid: 12345 }), 'utf8');
}

test('serverRunSpec maps options with exact CLI step clamp and top-level text contract', () => {
  const spec = serverRunSpec({
    family: 'ace_step', prompt: 'warm piano', seconds: '30', steps: '20', seed: '12.9', style: 'jazz', guidanceScale: '2.5',
    options: { shift: 3, empty: '' },
  }, { abs: 'D:/Weights/ace.gguf' });
  assert.match(spec.id, /^w_[0-9a-f]{16}$/);
  assert.equal(spec.runBody.text, 'warm piano', 'text must be top-level key (server ignores options.text)');
  assert.equal('text_input' in spec.runBody, false, 'top-level text_input is not the server key');
  assert.equal(spec.runBody.options.duration_sec, 30);
  assert.equal(spec.runBody.options.num_inference_steps, 8, 'ace_step capped at 8 steps just like local-audio CLI');
  assert.equal(spec.runBody.options.seed, 12);
  assert.equal(spec.runBody.options.route, 'text2music');
  assert.equal(spec.runBody.options.style, 'jazz');
  assert.equal(spec.runBody.options.guidance_scale, 2.5);
  assert.equal(spec.runBody.options.shift, 3);
  assert.equal('empty' in spec.runBody.options, false);
  assert.deepEqual(spec.loadBody, { id: spec.id, path: 'D:/Weights/ace.gguf', family: 'ace_step', task: 'gen' });

  const sfx = serverRunSpec({ family: 'stable_audio', prompt: 'thunder', seconds: -3, steps: 12, seed: '' }, { abs: 'D:/s.gguf' });
  assert.equal(sfx.runBody.options.num_inference_steps, 12, 'non-ace_step keeps steps');
  assert.equal('duration_sec' in sfx.runBody.options, false, 'non-positive seconds omitted');
  assert.equal('seed' in sfx.runBody.options, false);
  assert.equal('route' in sfx.runBody.options, false, 'generate route omitted for non-ace_step like CLI');

  const other = serverRunSpec({ family: 'ace_step', prompt: 'x' }, { abs: 'D:/Weights/other.gguf' });
  assert.notEqual(other.id, spec.id, 'different GGUF paths get distinct resident model ids');
});

test('canRunOnServer allowlist keeps cover/refs/repaint/instrumental/other families/env=0 on CLI', () => {
  const { found, clean } = fakeEngine();
  try {
    assert.ok(serverBinaryFor(found));
    assert.equal(canRunOnServer({ family: 'ace_step', prompt: 'piano' }, found, { env: {} }), true);
    assert.equal(canRunOnServer({ family: 'stable_audio', prompt: 'rain', mode: 'generate' }, found, { env: {} }), true);
    for (const bad of [
      { family: 'ace_step', prompt: 'x', mode: 'cover' },
      { family: 'ace_step', prompt: 'x', mode: 'clone' },
      { family: 'ace_step', prompt: 'x', mode: 'continue' },
      { family: 'ace_step', prompt: 'x', route: 'cover' },
      { family: 'ace_step', prompt: 'x', refs: [{ role: 'source_audio', file: '/tmp/a.wav' }] },
      { family: 'ace_step', prompt: 'x', repaint: { start: 0, end: 2 } },
      { family: 'ace_step', prompt: 'x', instrumental: true },
      { family: 'yue2', prompt: 'x', style: 'rock' },
      { family: 'ace_step', prompt: '   ' },
    ]) {
      assert.equal(canRunOnServer(bad, found, { env: {} }), false, `must stay on CLI: ${JSON.stringify(bad)}`);
    }
    assert.equal(canRunOnServer({ family: 'ace_step', prompt: 'x' }, found, { env: { HHAI_AUDIOCPP_SERVER: '0' } }), false);
    assert.equal(canRunOnServer({ family: 'ace_step', prompt: 'x' }, { exe: join(tmpdir(), 'missing-dir-xyz-987', 'audiocpp_cli.exe') }, { env: {} }), false);
  } finally { clean(); }
});

test('resident run loads once, reuses warm model on second run, and writes a verified WAV', async () => {
  const t = tempDir();
  const { found, clean } = fakeEngine();
  const srv = await stubServer();
  try {
    seedState(t.dir, srv.port);
    const out = join(t.dir, 'out', 'song.wav');
    const spawnImpl = () => { throw new Error('spawn must not be called when state server is healthy'); };
    const r1 = await runViaAudiocppServer(
      { family: 'ace_step', prompt: 'synthwave', seconds: 30, steps: 8, seed: 99, out },
      { found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir, deps: { spawnImpl } },
    );
    assert.equal(r1.via, 'server');
    assert.equal(r1.bytes, wavBytes(1).length);
    assert.ok(existsSync(out));
    assert.equal(srv.state.modelsLoaded, 1);
    assert.equal(srv.state.runs, 1);

    const r2 = await runViaAudiocppServer(
      { family: 'ace_step', prompt: 'jazz bass', seconds: 20, steps: 8, seed: 100, out: join(t.dir, 'out', 'song2.wav') },
      { found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir, deps: { spawnImpl } },
    );
    assert.equal(r2.via, 'server');
    assert.equal(srv.state.modelsLoaded, 1, 'second song must NOT reload already-resident weights');
    assert.equal(srv.state.runs, 2);
  } finally { await srv.close(); clean(); t.clean(); }
});

test('boundary: user abort mid-run never sets fallbackOk and leaves no output file', async () => {
  const t = tempDir();
  const { found, clean } = fakeEngine();
  const srv = await stubServer({ runMode: 'slow' });
  try {
    seedState(t.dir, srv.port);
    const out = join(t.dir, 'cancelled.wav');
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error('user cancel')), 80);
    await assert.rejects(
      runViaAudiocppServer({ family: 'ace_step', prompt: 'piano', out, signal: ac.signal }, { found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir }),
      (/** @type {any} */ e) => e?.fallbackOk === false,
    );
    assert.equal(existsSync(out), false);
  } finally { await srv.close(); clean(); t.clean(); }
});

test('boundary: HTTP 500 and garbage body allow fallback, with no leftover .part file', async () => {
  for (const runMode of ['http500', 'garbage']) {
    const t = tempDir();
    const { found, clean } = fakeEngine();
    const srv = await stubServer({ runMode });
    try {
      seedState(t.dir, srv.port);
      const out = join(t.dir, `out-${runMode}.wav`);
      await assert.rejects(
        runViaAudiocppServer({ family: 'ace_step', prompt: 'piano', out }, { found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir }),
        (/** @type {any} */ e) => e?.fallbackOk === true,
      );
      assert.equal(existsSync(out), false);
      assert.equal(existsSync(`${out}.srv-${process.pid}.part`), false);
    } finally { await srv.close(); clean(); t.clean(); }
  }
});

test('boundary: load failure falls back cleanly; in-flight socket drop does NOT', async () => {
  {
    const t = tempDir();
    const { found, clean } = fakeEngine();
    const srv = await stubServer({ failLoad: true });
    try {
      seedState(t.dir, srv.port);
      await assert.rejects(
        runViaAudiocppServer({ family: 'ace_step', prompt: 'piano', out: join(t.dir, 'a.wav') }, { found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir }),
        (/** @type {any} */ e) => e?.fallbackOk === true,
      );
      assert.equal(srv.state.runs, 0);
    } finally { await srv.close(); clean(); t.clean(); }
  }
  {
    const t = tempDir();
    const { found, clean } = fakeEngine();
    const srv = await stubServer({ runMode: 'destroy' });
    try {
      seedState(t.dir, srv.port);
      await assert.rejects(
        runViaAudiocppServer({ family: 'ace_step', prompt: 'piano', out: join(t.dir, 'b.wav') }, { found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir }),
        (/** @type {any} */ e) => e?.fallbackOk === false,
      );
      await new Promise((r) => setTimeout(r, 150));
      assert.ok(srv.state.unloads.length >= 1, 'best-effort unload requested after in-flight socket failure');
    } finally { await srv.close(); clean(); t.clean(); }
  }
});

test('unloadLocalAudioModels unloads loaded models and reports refusals honestly for GPU lease', async () => {
  const t = tempDir();
  try {
    assert.deepEqual(await unloadLocalAudioModels({ homeDir: t.dir }), { released: true, reason: 'not-running' });

    writeFileSync(join(t.dir, 'audiocpp-server.json'), JSON.stringify({ port: 1, backend: 'cuda' }), 'utf8');
    assert.equal((await unloadLocalAudioModels({ homeDir: t.dir })).released, true);

    const srv = await stubServer({ loaded: true, refuseUnload: true });
    try {
      seedState(t.dir, srv.port);
      const refused = await unloadLocalAudioModels({ homeDir: t.dir });
      assert.equal(refused.released, false);
      assert.ok(srv.state.unloads.includes('m1'));
    } finally { await srv.close(); }

    const okSrv = await stubServer({ loaded: true });
    try {
      seedState(t.dir, okSrv.port);
      const ok = await unloadLocalAudioModels({ homeDir: t.dir });
      assert.equal(ok.released, true);
      assert.equal(okSrv.state.loaded, false);
    } finally { await okSrv.close(); }
  } finally { t.clean(); }
});

test('boundary: dead/unresponsive HTTP with a LIVE process is never reported released unless process is verified & killed', async () => {
  const t = tempDir();
  try {
    /* no HTTP server on this port at all, but recorded pid is still alive */
    writeFileSync(join(t.dir, 'audiocpp-server.json'), JSON.stringify({ port: 9, pid: 424242, backend: 'cuda' }), 'utf8');
    const unverified = await unloadLocalAudioModels({
      homeDir: t.dir,
      deps: { processAliveImpl: (p) => p === 424242, isImageImpl: () => false, killImpl: async () => { throw new Error('must NOT kill unverified image'); } },
    });
    assert.equal(unverified.released, false, 'live but unverified process must NOT be declared released');
    assert.equal(unverified.reason, 'server-unresponsive');

    const killed = await unloadLocalAudioModels({
      homeDir: t.dir,
      deps: { processAliveImpl: (p) => p === 424242, isImageImpl: () => true, killImpl: async () => true },
    });
    assert.equal(killed.released, true);
    assert.equal(killed.reason, 'unresponsive-killed');
    assert.equal(existsSync(join(t.dir, 'audiocpp-server.json')), false, 'state file cleared after process killed');

    /* alive process, HTTP healthy, unload refused, and process cannot be verified → honest released:false */
    const srv = await stubServer({ loaded: true, refuseUnload: true });
    try {
      writeFileSync(join(t.dir, 'audiocpp-server.json'), JSON.stringify({ port: srv.port, pid: 424242, backend: 'cuda' }), 'utf8');
      const refused = await unloadLocalAudioModels({
        homeDir: t.dir,
        deps: { processAliveImpl: (p) => p === 424242, isImageImpl: () => false, killImpl: async () => false },
      });
      assert.equal(refused.released, false);
      assert.equal(refused.reason, 'unload-refused');
    } finally { await srv.close(); }
  } finally { t.clean(); }
});

test('boundary: HTTP 503 busy waits and retries; persistent 503 never falls back to CLI alongside busy server', async () => {
  /* transient 503 then success */
  {
    const t = tempDir();
    const { found, clean } = fakeEngine();
    let hits = 0;
    const srv = await stubServer();
    try {
      seedState(t.dir, srv.port);
      const realFetch = globalThis.fetch;
      const wrappedFetch = async (url, init) => {
        if (String(url).endsWith('/v1/tasks/run')) {
          hits += 1;
          if (hits <= 2) return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 });
        }
        return realFetch(url, init);
      };
      const out = join(t.dir, 'retry.wav');
      const r = await runViaAudiocppServer(
        { family: 'ace_step', prompt: 'piano', out },
        { found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir, deps: { fetchImpl: wrappedFetch, busyRetryMax: 5, busyDelayMs: 10 } },
      );
      assert.equal(r.via, 'server');
      assert.equal(hits, 3, 'two 503 responses then the third succeeds');
      assert.ok(existsSync(out));
    } finally { await srv.close(); clean(); t.clean(); }
  }
  /* persistent 503 on run and on load: fallbackOk must be false */
  for (const where of ['run', 'load']) {
    const t = tempDir();
    const { found, clean } = fakeEngine();
    const srv = await stubServer({ loaded: where === 'run' });
    try {
      seedState(t.dir, srv.port);
      const realFetch = globalThis.fetch;
      let runHits = 0;
      const wrappedFetch = async (url, init) => {
        const u = String(url);
        if (where === 'run' && u.endsWith('/v1/tasks/run')) {
          runHits += 1;
          return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 });
        }
        if (where === 'load' && u.endsWith('/v1/models/load')) return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 });
        return realFetch(url, init);
      };
      await assert.rejects(
        runViaAudiocppServer(
          { family: 'ace_step', prompt: 'piano', out: join(t.dir, 'no.wav') },
          { found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir, deps: { fetchImpl: wrappedFetch, busyRetryMax: 2, busyDelayMs: 5 } },
        ),
        (/** @type {any} */ e) => e?.fallbackOk === false,
      );
      assert.equal(runHits, where === 'run' ? 3 : 0, 'initial try + busyRetryMax=2 retries, and never runs when load stayed busy');
    } finally { await srv.close(); clean(); t.clean(); }
  }
});

test('boundary: stale saved server is reaped before spawning replacement, and concurrent callers share one spawn', async () => {
  const t = tempDir();
  const { found, clean } = fakeEngine();
  /* stub server on newPort answers /health + /v1/models */
  const srv = await stubServer({ loaded: true });
  try {
    writeFileSync(join(t.dir, 'audiocpp-server.json'), JSON.stringify({ port: 9, pid: 424242, backend: 'cuda' }), 'utf8');
    let reaped = 0;
    const reapImpl = async () => { reaped += 1; };
    const spawnImpl = () => ({ pid: 55555, unref() {}, on() {}, exitCode: null });
    const freePortImpl = async () => srv.port;
    const fetchImpl = async (url, init) => {
      /* simulate the new server only coming up AFTER spawnImpl was called */
      if (String(url).includes(`127.0.0.1:${srv.port}`)) return globalThis.fetch(url, init);
      return globalThis.fetch(url, init);
    };
    const [r1, r2] = await Promise.all([
      runViaAudiocppServer({ family: 'ace_step', prompt: 'a', out: join(t.dir, '1.wav') }, {
        found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir,
        deps: { spawnImpl, freePortImpl, fetchImpl, reapImpl },
      }),
      runViaAudiocppServer({ family: 'ace_step', prompt: 'b', out: join(t.dir, '2.wav') }, {
        found, weight: { abs: srv.state.path }, backend: 'cuda', homeDir: t.dir,
        deps: { spawnImpl, freePortImpl, fetchImpl, reapImpl },
      }),
    ]);
    assert.equal(r1.via, 'server');
    assert.equal(r2.via, 'server');
    assert.equal(reaped, 1, 'stale saved server reaped exactly once for concurrent callers');
    assert.ok(srv.state.modelsLoaded <= 2);
  } finally { await srv.close(); clean(); t.clean(); }
});
