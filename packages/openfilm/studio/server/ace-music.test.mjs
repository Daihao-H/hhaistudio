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
  ACE_MUSIC_ID, DEFAULT_PORT, FALLBACK_PORT, SERVICE_BACKEND_ARGS, SERVICE_ENV, buildSessionBody, durationFromEvents,
  portOfServiceJson, portsToTry, readinessError, runArgs, serviceStartArgs, songRecordPath,
} from './ace-music.mjs';
import { LocalError } from '../../src/local-errors.mjs';

test('the model id and the service’s two ports are the ones the provider and the docs use', () => {
  assert.equal(ACE_MUSIC_ID, 'ace-music-v1-flash');
  assert.equal(DEFAULT_PORT, 23765);
  assert.equal(FALLBACK_PORT, 23784);
});

test('the session body carries the caption and only the options the first version uses', () => {
  /* abc is always said, false unless asked for: the service's default costs about a minute a song */
  assert.deepEqual(buildSessionBody('calm solo piano', {}), { caption: 'calm solo piano', abc: false });
  assert.deepEqual(buildSessionBody('  jazz duet  ', { lyrics: '[Verse]\nhello', duration: 30, seed: 7 }),
    { caption: 'jazz duet', lyrics: '[Verse]\nhello', duration: 30, seed: 7, abc: false });
  /* an empty lyrics box is pure music: the field is left out, not sent as "" */
  assert.deepEqual(buildSessionBody('lofi', { lyrics: '   ' }), { caption: 'lofi', abc: false });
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
  /* anything that is not a real "yes" is the cheap path: false, not left for the service's own default */
  assert.equal(buildSessionBody('x', { abc: 'yes' }).abc, false);
  assert.equal(buildSessionBody('x', {}).abc, false);
  /* no caption is a bad request, said with what to do */
  assert.throws(() => buildSessionBody('   ', {}), (e) => e instanceof LocalError && e.code === 'bad-request');
});

test('max_duration is a ceiling of its own: absent unless asked, clamped like duration', () => {
  assert.equal('max_duration' in buildSessionBody('x', {}), false, '不传就别在请求里出现这个键');
  assert.equal(buildSessionBody('x', { maxDuration: 90 }).max_duration, 90);
  assert.equal(buildSessionBody('x', { maxDuration: 90 }).duration, undefined, '上限不是目标：不能顺手发 duration');
  assert.equal(buildSessionBody('x', { maxDuration: 9999 }).max_duration, 600);
  assert.equal(buildSessionBody('x', { maxDuration: 0.01 }).max_duration, 0.08);
  assert.equal(buildSessionBody('x', { maxDuration: 0 }).max_duration, undefined);
  assert.equal(buildSessionBody('x', { maxDuration: 'nope' }).max_duration, undefined);
  assert.deepEqual(buildSessionBody('x', { maxDuration: 90, duration: 90 }),
    { caption: 'x', duration: 90, max_duration: 90, abc: false }, '两个都给了就各自如实发（正常只会给一个）');
  /* 下一步 retake / cover 要拿 song id：留一个按 id 可查的记录 */
  assert.match(songRecordPath('song/abc?123'), /[\\/]acemusic[\\/]songs[\\/]song_abc_123\.json$/);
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
  /* 实测的后端：pytorch + transformers，两半都在显卡上（vLLM/int8 那一版要另下 232 MB wheel，本轮不做） */
  for (const [flag, value] of [['--backend', 'pytorch'], ['--lm-backend', 'transformers'], ['--lm-device', 'cuda'], ['--audio-device', 'cuda']]) {
    assert.equal(start[start.indexOf(flag) + 1], value, flag);
  }
  assert.deepEqual(SERVICE_BACKEND_ARGS, ['--backend', 'pytorch', '--lm-backend', 'transformers', '--lm-device', 'cuda', '--audio-device', 'cuda']);
  /* 这台机器上 --staged 会让 worker 秒崩（退出码 5），所以永远不传；输出走 Studio 自己的日志，不再 --quiet */
  assert.equal(start.includes('--staged'), false, 'never staged');
  assert.equal(start.includes('--quiet'), false, 'its words are worth keeping in the log');
  /* 手搭的运行时不被改写；12 GB 显卡走低显存档 */
  assert.deepEqual(SERVICE_ENV, { ACEMUSIC_AUTO_CONFIG: '0', ACEMUSIC_LOW_VRAM: '1' });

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
