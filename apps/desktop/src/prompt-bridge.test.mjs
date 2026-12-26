import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { runPromptOperation, requestPrompt } from './prompt-bridge.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('runPromptOperation routes only whitelisted ops to this process\'s optimizer instance', async () => {
  const calls = [];
  const fake = {
    promptState: async () => { calls.push('state'); return { running: true }; },
    promptInstall: async () => { calls.push('install'); return { phase: 'server' }; },
    stop: async () => { calls.push('stop'); return { ok: true }; },
  };
  let loads = 0;
  const load = async () => { loads += 1; return fake; };
  assert.deepEqual(await runPromptOperation('state', load), { running: true });
  assert.deepEqual(await runPromptOperation('install', load), { phase: 'server' });
  assert.deepEqual(await runPromptOperation('stop', load), { ok: true });
  assert.deepEqual(calls, ['state', 'install', 'stop']);
  await assert.rejects(runPromptOperation('chat', load), /unknown prompt operation/);
  await assert.rejects(runPromptOperation('__proto__', load), /unknown prompt operation/);
  assert.equal(loads, 3, '未知指令在加载模块前就被拒绝');
});

test('requestPrompt matches replies by id, ignores other traffic, and forwards errors', async () => {
  const child = new EventEmitter();
  child.killed = false;
  child.postMessage = (msg) => {
    queueMicrotask(() => {
      child.emit('message', { type: 'prompt:reply', id: 'other-id', result: { wrong: true } });
      child.emit('message', { type: 'account', id: msg.id, account: {} });
      if (msg.op === 'stop') child.emit('message', { type: 'prompt:reply', id: msg.id, result: { ok: true } });
      else child.emit('message', { type: 'prompt:reply', id: msg.id, error: 'boom' });
    });
  };
  assert.deepEqual(await requestPrompt(child, 'stop'), { ok: true });
  await assert.rejects(requestPrompt(child, 'state'), /boom/);
  assert.equal(child.listenerCount('message'), 0, '结束后移除 message 监听');
  assert.equal(child.listenerCount('exit'), 0, '结束后移除 exit 监听');
});

test('requestPrompt rejects on child exit, timeout, or a dead channel', async () => {
  const dying = new EventEmitter();
  dying.killed = false;
  dying.postMessage = () => queueMicrotask(() => dying.emit('exit', 1));
  await assert.rejects(requestPrompt(dying, 'state'), /Studio stopped/);

  const silent = new EventEmitter();
  silent.killed = false;
  silent.postMessage = () => {};
  await assert.rejects(requestPrompt(silent, 'state', { timeoutMs: 20 }), /did not answer/);
  assert.equal(silent.listenerCount('message'), 0);

  const dead = new EventEmitter();
  dead.killed = true;
  dead.postMessage = () => { throw new Error('should not post'); };
  await assert.rejects(requestPrompt(dead, 'stop'), /not reachable/);
  assert.rejects(requestPrompt(null, 'state'), /not reachable/);
});

test('ownership contract: main process never owns prompt-optimizer; Studio server cleans llama-server on shutdown', () => {
  const main = read('./main.mjs');
  assert.doesNotMatch(main, /from 'hhai-studio\/prompt-optimizer'/);
  assert.doesNotMatch(main, /\bpromptStop\s*\(/);
  assert.match(main, /studio\.prompt\(op\)/);
  assert.match(main, /ipcMain\.handle\('desktop:prompt:state', \(event\) => forwardPrompt\(event, 'state'\)\)/);

  const processEntry = read('./studio-process.mjs');
  assert.match(processEntry, /data\?\.type === 'prompt'/);
  assert.match(processEntry, /runPromptOperation\(data\.op, \(\) => import\('hhai-studio\/prompt-optimizer'\)\)/);

  const server = read('../../../packages/openfilm/studio/server/server.mjs');
  /* 新契约：shutDown(keepEngines=false) 真退出照旧停掉 llama-server；keepEngines=true 重启改 detach 保活，由新 Studio adopt */
  const shutdown = server.slice(server.indexOf('async function shutDown('), server.indexOf('async function shutDown(') + 2200);
  assert.match(shutdown, /if \(!keepEngines\) \{/);
  assert.match(shutdown, /import\('\.\.\/\.\.\/src\/prompt-optimizer\.mjs'\)\.then\(\(mod\) => mod\.stop\(\)\)/);
  assert.match(shutdown, /import\('\.\.\/\.\.\/src\/prompt-optimizer\.mjs'\)\.then\(\(mod\) => mod\.detach\(\)\)/);
});
