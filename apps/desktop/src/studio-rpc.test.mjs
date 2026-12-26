import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createRpcClient } from './studio-rpc.mjs';

function fakeChild() {
  const emitter = new EventEmitter();
  const sent = [];
  return Object.assign(emitter, {
    sent,
    postMessage(msg) { sent.push(msg); },
    emitReply(msg) { emitter.emit('message', msg); },
  });
}

test('createRpcClient：按 id 配对乱序回复、错误码透传、超时清理与进程退出全部拒绝', async () => {
  const child = fakeChild();
  const rpc = createRpcClient(child, { timeoutMs: 500 });

  // 两个并发请求：后发先回
  const p1 = rpc.call('projects:list', {});
  const p2 = rpc.call('prefs:get', { fresh: 1 });
  assert.equal(child.sent.length, 2);
  assert.equal(child.sent[0].type, 'rpc');
  const id1 = child.sent[0].id;
  const id2 = child.sent[1].id;
  assert.notEqual(id1, id2);

  child.emit('message', { type: 'account', data: 'ignore-me' }); // 非 rpc:reply 忽略
  child.emitReply({ type: 'rpc:reply', id: id2, ok: true, result: { prefs: true } });
  child.emitReply({ type: 'rpc:reply', id: id1, ok: true, result: { projects: [1] } });
  assert.deepEqual(await p2, { prefs: true });
  assert.deepEqual(await p1, { projects: [1] });
  assert.equal(rpc.pendingCount(), 0);

  // 服务端报错带 code 透传
  const pErr = rpc.call('unknown');
  child.emitReply({ type: 'rpc:reply', id: child.sent.at(-1).id, ok: false, error: 'not allowed', code: 'METHOD_NOT_FOUND' });
  await assert.rejects(pErr, (e) => e.message === 'not allowed' && e.code === 'METHOD_NOT_FOUND');

  // 超时拒绝且从挂起表移除
  await assert.rejects(rpc.call('slow', {}, { timeoutMs: 60 }), /timed out/);
  assert.equal(rpc.pendingCount(), 0);

  // 进程退出拒绝全部未决请求
  const p3 = rpc.call('pending1');
  const p4 = rpc.call('pending2');
  assert.equal(rpc.pendingCount(), 2);
  child.emit('exit', 1);
  await assert.rejects(p3, /Studio stopped during RPC/);
  await assert.rejects(p4, /Studio stopped during RPC/);
  assert.equal(rpc.pendingCount(), 0);
  assert.equal(child.listenerCount('message'), 0); // 退出时自动解绑 message 监听
});

test('createRpcClient：postMessage 同步抛错时清理定时器与挂起项', async () => {
  const child = fakeChild();
  child.postMessage = () => { throw new Error('port closed'); };
  const rpc = createRpcClient(child);
  await assert.rejects(rpc.call('x'), /port closed/);
  assert.equal(rpc.pendingCount(), 0);
});
