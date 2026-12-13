// @ts-check
/**
 * ACE Music V1 Flash 的侧车契约（studio/server/ace-music.mjs）：面板请求 → `POST /api/sessions` 的字段、事件里的
 * `audio.end` → 时长、`readiness != ready` 的 503 是「还没就绪」而不是「参数错」、`service.json` 的端口与 23784
 * 回退、以及两条兜底命令的拼装。
 *
 * 全部是纯函数：不真起服务、不联网、不跑生成（本机首启要联网自举约 2.2 GB，测试里不做）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import {
  ACE_MUSIC_ID, DEFAULT_PORT, FALLBACK_PORT, buildSessionBody, durationFromEvents,
  portOfServiceJson, portsToTry, readinessError, runArgs, serviceStartArgs,
} from './ace-music.mjs';
import { LocalError } from '../../src/local-errors.mjs';

test('the model id and the service’s two ports are the ones the provider and the docs use', () => {
  assert.equal(ACE_MUSIC_ID, 'ace-music-v1-flash');
  assert.equal(DEFAULT_PORT, 23765);
  assert.equal(FALLBACK_PORT, 23784);
});

test('the session body carries the caption and only the options the first version uses', () => {
  assert.deepEqual(buildSessionBody('calm solo piano', {}), { caption: 'calm solo piano' });
  assert.deepEqual(buildSessionBody('  jazz duet  ', { lyrics: '[Verse]\nhello', duration: 30, seed: 7 }),
    { caption: 'jazz duet', lyrics: '[Verse]\nhello', duration: 30, seed: 7 });
  /* an empty lyrics box is pure music: the field is left out, not sent as "" */
  assert.deepEqual(buildSessionBody('lofi', { lyrics: '   ' }), { caption: 'lofi' });
  /* duration is clamped to the service’s own 0.08–600 s */
  assert.equal(buildSessionBody('x', { duration: 1000 }).duration, 600);
  assert.equal(buildSessionBody('x', { duration: 0.01 }).duration, 0.08);
  assert.equal(buildSessionBody('x', { duration: 0 }).duration, undefined);
  assert.equal(buildSessionBody('x', { duration: 'nope' }).duration, undefined);
  /* a seed must be an integer; -1 lets the service draw one */
  assert.equal(buildSessionBody('x', { seed: 1.5 }).seed, undefined);
  assert.equal(buildSessionBody('x', { seed: -1 }).seed, -1);
  assert.equal(buildSessionBody('x', { abc: true, music: false }).abc, true);
  assert.equal(buildSessionBody('x', { abc: true, music: false }).music, false);
  /* no caption is a bad request, said with what to do */
  assert.throws(() => buildSessionBody('   ', {}), (e) => e instanceof LocalError && e.code === 'bad-request');
});

test('the song’s length is the last audio.end over 48 000', () => {
  const at = (end) => ({ event: 'audio', start: Math.max(0, end - 4800), end, sample_rate: 48000 });
  assert.equal(durationFromEvents([at(48000)]), 1);
  assert.equal(durationFromEvents([at(48000), { event: 'lm_progress', tokens: 10 }, at(48000 * 3.5)]), 3.5);
  /* a later, smaller end does not shorten it: the last one said wins */
  assert.equal(durationFromEvents([at(48000 * 4), at(48000 * 2)]), 2);
  assert.equal(durationFromEvents([]), null);
  assert.equal(durationFromEvents(null), null);
  assert.equal(durationFromEvents([{ event: 'audio', end: 0 }]), null);
});

test('readiness is a 503 of its own kind, never a bad request', () => {
  const notReady = readinessError(503, 'model warming');
  assert.ok(notReady instanceof LocalError);
  assert.equal(notReady.code, 'engine-not-ready');
  assert.match(notReady.message, /还没就绪/);
  assert.match(notReady.action, /2\.2 GB/);
  assert.equal(readinessError(400, 'bad caption'), null);
  assert.equal(readinessError(200), null);
});

test('the service’s own service.json says the port it really took, in whichever shape it wrote', () => {
  assert.equal(portOfServiceJson({ port: 23784 }), 23784);
  assert.equal(portOfServiceJson({ port: '23790' }), 23790);
  assert.equal(portOfServiceJson({ url: 'http://127.0.0.1:23791' }), 23791);
  assert.equal(portOfServiceJson({ address: '127.0.0.1:23792' }), 23792);
  assert.equal(portOfServiceJson({ service: { port: 23793 } }), 23793);
  /* nothing usable: the caller falls back to the default, then to the last fallback */
  assert.equal(portOfServiceJson({}), null);
  assert.equal(portOfServiceJson({ port: 0 }), null);
  assert.equal(portOfServiceJson({ port: 70000 }), null);
  assert.equal(portOfServiceJson(null), null);
  assert.equal(portOfServiceJson('nonsense'), null);
  assert.deepEqual(portsToTry(null), [23765, 23784]);
  assert.deepEqual(portsToTry(23765), [23765, 23784]);
  assert.deepEqual(portsToTry(23790), [23790, 23765, 23784], 'a moved service is asked first, the fallbacks still tried');
});

test('the two fallback commands are assembled from the CLI’s own words', () => {
  const start = serviceStartArgs('D:\\ACE-Music-V1-Flash', 'C:\\data\\acemusic');
  assert.deepEqual(start.slice(0, 2), ['service', 'start']);
  assert.equal(start[start.indexOf('--models') + 1], join('D:\\ACE-Music-V1-Flash', 'models'));
  assert.equal(start[start.indexOf('--out') + 1], 'C:\\data\\acemusic');
  assert.ok(start.includes('--json'));

  const run = runArgs('calm solo piano', { duration: 30, seed: 7, lyrics: '[Verse]\nhi' }, 'C:\\out\\song.flac');
  assert.deepEqual(run.slice(0, 2), ['run', 'calm solo piano']);
  assert.equal(run[run.indexOf('-o') + 1], 'C:\\out\\song.flac');
  assert.equal(run[run.indexOf('--duration') + 1], '30');
  assert.equal(run[run.indexOf('--seed') + 1], '7');
  assert.equal(run[run.indexOf('--lyrics') + 1], '[Verse]\nhi');
  assert.ok(run.includes('--json'));
  /* no duration/seed/lyrics: only the words that were given */
  assert.deepEqual(runArgs('lofi', {}, 'o.flac'), ['run', 'lofi', '-o', 'o.flac', '--json', '--quiet']);
});
