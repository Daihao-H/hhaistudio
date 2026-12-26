// @ts-check
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  callControlPipe, controlPipeAddress, ensureControlToken, readControlToken, startControlPipe,
} from './control-pipe.mjs';
import { openInStudio, openViaControlPipe } from '../studio/client.mjs';

const pipeAddr = (tag) => process.platform === 'win32'
  ? `\\\\.\\pipe\\hhai-unit-${process.pid}-${tag}`
  : join(tmpdir(), `hhai-unit-${process.pid}-${tag}.sock`);

test('control pipe：token 幂等生成、请求按 id 匹配、鉴权与原型方法拦截、超时与关闭', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'hhai-pipe-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const token = ensureControlToken(home);
  assert.match(token, /^[0-9a-f]{48}$/);
  assert.equal(ensureControlToken(home), token);
  assert.equal(readControlToken(home), token);

  const address = pipeAddr(`main-${Date.now()}`);
  const server = await startControlPipe({
    address, token,
    handlers: {
      echo: (params) => ({ echo: params, okId: params?.n }),
      slow: () => new Promise((r) => setTimeout(() => r('late'), 500)),
      boom: () => { throw new Error('handler-exploded'); },
    },
  });
  t.after(() => server.close());

  // 并发 12 个请求乱序返回也能各自拿到自己的响应
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    callControlPipe({ address, token, method: 'echo', params: { n: i } })));
  assert.deepEqual(results.map((r) => r.echo.n), Array.from({ length: 12 }, (_, i) => i));
  assert.equal(server.activeConnections() <= 12, true);

  await assert.rejects(callControlPipe({ address, token: 'x'.repeat(48), method: 'echo' }), /unauthorized/);
  await assert.rejects(callControlPipe({ address, token, method: 'constructor', params: {} }), /unknown method/);
  await assert.rejects(callControlPipe({ address, token, method: '__proto__' }), /unknown method/);
  await assert.rejects(callControlPipe({ address, token, method: 'missing' }), /unknown method/);
  await assert.rejects(callControlPipe({ address, token, method: 'boom' }), /handler-exploded/);
  await assert.rejects(callControlPipe({ address, token, method: 'slow', timeoutMs: 80 }), /timeout/);

  // 长数据分包发送（>1MB 的合法短行之外，先测试超过单行上限被切断或正常拼接 <64KB 数据）
  const bigPayload = 'x'.repeat(30_000);
  const bigRes = await callControlPipe({ address, token, method: 'echo', params: { big: bigPayload } });
  assert.equal(bigRes.echo.big.length, 30_000);

  server.close();
  await assert.rejects(callControlPipe({ address, token, method: 'echo', timeoutMs: 400 }));
});

test('openViaControlPipe 与 openInStudio 优先走管道，管道不可用时返回 null 回退', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'hhai-pipe-open-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const token = ensureControlToken(home);
  const address = pipeAddr(`open-${Date.now()}`);
  const seen = [];
  const server = await startControlPipe({
    address, token,
    handlers: {
      'project.open': (params) => {
        seen.push(params);
        return { project: { id: 'proj-1', path: params.path }, url: 'http://127.0.0.1:9999/open?key=k&to=%2Fprojects%2Fproj-1', pages: 1, to: '/projects/proj-1' };
      },
    },
  });
  t.after(() => server.close());

  const via = await openViaControlPipe('X:\\projects\\demo', { fallback: 15, now: false }, { address, token });
  assert.deepEqual(via, { project: { id: 'proj-1', path: 'X:\\projects\\demo' }, url: 'http://127.0.0.1:9999/open?key=k&to=%2Fprojects%2Fproj-1', pages: 1 });

  // 直接跑 openInStudio：显式设 env 管道地址后应直接命中假桌面管道，不启动真实 Studio
  const prevAddr = process.env.OPENFILM_CONTROL_PIPE;
  const prevHome = process.env.OPENFILM_HOME;
  process.env.OPENFILM_CONTROL_PIPE = address;
  process.env.OPENFILM_HOME = home;
  t.after(() => {
    if (prevAddr === undefined) delete process.env.OPENFILM_CONTROL_PIPE; else process.env.OPENFILM_CONTROL_PIPE = prevAddr;
    if (prevHome === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = prevHome;
  });
  const direct = await openInStudio('X:\\projects\\demo');
  assert.equal(direct.project.id, 'proj-1');
  assert.equal(seen.length, 2);

  server.close();
  assert.equal(await openViaControlPipe('X:\\projects\\demo', {}, { address, token, timeoutMs: 400 }), null);
});
