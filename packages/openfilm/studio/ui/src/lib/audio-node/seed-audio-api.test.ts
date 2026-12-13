import assert from 'node:assert/strict';
import test from 'node:test';
import {
  errorKindOfStatus, GENERATE_TIMEOUT_MS, isRetryable, referenceAudioProblem, resultOf, retryDelayMs,
  seedAudioCall, seedAudioProblem, seedAudioRequest, SeedAudioError, SEED_AUDIO_PATHS, setSeedAudioTransport,
  TTS_TIMEOUT_MS, type SeedAudioCall, type SeedAudioConfig, type SeedAudioResult, type SeedAudioTransport,
} from './seed-audio-api.ts';

const config: SeedAudioConfig = { endpoint: 'https://audio.example', apiKey: 'k-123', model: 'seedaudio-1.5' };

const made = (over: Partial<SeedAudioResult> = {}): SeedAudioResult => ({
  taskId: 't-1', duration: 3, sampleRate: 44100, channels: 2, model: 'seedaudio-1.5', ...over,
});

/** A transport that answers from a script, and remembers what it was sent. */
function scripted(answers: Array<SeedAudioResult | Error>) {
  const calls: SeedAudioCall[] = [];
  let index = 0;
  const transport: SeedAudioTransport = {
    async send(call) {
      calls.push(call);
      const next = answers[Math.min(index, answers.length - 1)];
      index += 1;
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { transport, calls, tries: () => index };
}

test('seed audio: each mode has its own path and its own time allowance', () => {
  assert.deepEqual(SEED_AUDIO_PATHS, {
    generate: '/v1/audio/generate', tts: '/v1/audio/tts', dub: '/v1/audio/dub', music: '/v1/audio/music',
  });
  assert.equal(seedAudioCall('generate', { prompt: 'rain', duration: 5 }).timeoutMs, GENERATE_TIMEOUT_MS);
  assert.equal(seedAudioCall('music', { genre: 'lo-fi', duration: 30 }).timeoutMs, GENERATE_TIMEOUT_MS);
  assert.equal(seedAudioCall('tts', { text: ['hi'], voiceId: 'v' }).timeoutMs, TTS_TIMEOUT_MS);
  assert.equal(seedAudioCall('dub', { segments: [{ text: 'hi', start: 0, end: 1 }], voiceId: 'v' }).timeoutMs, GENERATE_TIMEOUT_MS);
});

test('seed audio: a generation is sent with the service field names, and only what was asked for', () => {
  const call = seedAudioCall('generate', {
    prompt: 'rain on a tin roof', negativePrompt: 'voices', duration: 12, loop: true,
    referenceAudio: 'assets/ref.wav', sampleRate: 48000,
  });
  assert.equal(call.path, '/v1/audio/generate');
  assert.deepEqual(call.body, {
    prompt: 'rain on a tin roof', duration: 12, sample_rate: 48000,
    negative_prompt: 'voices', loop: true, reference_audio: 'assets/ref.wav',
  });
});

test('seed audio: a read-aloud sends one entry per paragraph and the dials it was given', () => {
  const call = seedAudioCall('tts', { text: ['one', '  ', 'two'], voiceId: 'v-9', speed: 1.2, pauseStrength: 0.5 });
  assert.deepEqual(call.body, { text: ['one', 'two'], voice_id: 'v-9', speed: 1.2, pause_strength: 0.5 });
  assert.equal(call.body.pitch, undefined, 'a dial left alone is not sent');
});

test('seed audio: dubbing sends each piece with its times and aligns by default', () => {
  const call = seedAudioCall('dub', { segments: [{ text: 'hi', start: 0, end: 1.5 }], voiceId: 'v' });
  assert.deepEqual(call.body, { segments: [{ text: 'hi', start: 0, end: 1.5 }], voice_id: 'v', align: true });
  const off = seedAudioCall('dub', { segments: [{ text: 'hi', start: 0, end: 1.5 }], voiceId: 'v', align: false });
  assert.equal(off.body.align, false);
});

test('seed audio: music sends its genre, tempo and structure as the service names them', () => {
  const call = seedAudioCall('music', {
    genre: 'cinematic', mood: 'tense', bpm: 96, key: 'Am', duration: 60,
    withDrums: false, withVocals: true, structure: ['intro', 'verse', 'chorus'],
  });
  assert.deepEqual(call.body, {
    genre: 'cinematic', duration: 60, mood: 'tense', bpm: 96, key: 'Am',
    with_drums: false, with_vocals: true, structure: ['intro', 'verse', 'chorus'],
  });
});

test('seed audio: a request that cannot be made is refused before anything is sent', () => {
  assert.match(String(seedAudioProblem('generate', { prompt: '  ', duration: 5 })), /声音/);
  assert.match(String(seedAudioProblem('generate', { prompt: 'x', duration: 0.1 })), /时长/);
  assert.match(String(seedAudioProblem('generate', { prompt: 'x', duration: 61 })), /时长/);
  assert.match(String(seedAudioProblem('tts', { text: [], voiceId: 'v' })), /朗读/);
  assert.match(String(seedAudioProblem('tts', { text: ['hi'], voiceId: '' })), /音色/);
  assert.match(String(seedAudioProblem('tts', { text: ['hi'], voiceId: 'v', speed: 3 })), /语速/);
  assert.match(String(seedAudioProblem('dub', { segments: [], voiceId: 'v' })), /片段/);
  assert.match(String(seedAudioProblem('dub', { segments: [{ text: 'hi', start: 1, end: 0 }], voiceId: 'v' })), /起止时间/);
  assert.match(String(seedAudioProblem('music', { genre: '', duration: 30 })), /曲风/);
  assert.match(String(seedAudioProblem('music', { genre: 'x', duration: 2 })), /时长/);
  assert.match(String(seedAudioProblem('music', { genre: 'x', duration: 30, bpm: 300 })), /BPM/);
  assert.equal(seedAudioProblem('generate', { prompt: 'x', duration: 0.5 }), null);
  assert.equal(seedAudioProblem('music', { genre: 'x', duration: 180, bpm: 40 }), null);
  assert.throws(() => seedAudioCall('generate', { prompt: '', duration: 5 }), SeedAudioError);
});

test('seed audio: a reference sound is checked before a request is made', () => {
  assert.equal(referenceAudioProblem(null), null);
  assert.equal(referenceAudioProblem(undefined), null);
  assert.equal(referenceAudioProblem({ name: 'ref.wav', duration: 12 }), null);
  assert.equal(referenceAudioProblem({ name: 'REF.MP3', duration: 30 }), null);
  assert.equal(referenceAudioProblem({ name: 'ref.flac', duration: 0.5 }), null);
  assert.match(String(referenceAudioProblem({ name: 'ref.aac', duration: 5 })), /wav、mp3 或 flac/);
  assert.match(String(referenceAudioProblem({ name: 'ref', duration: 5 })), /wav、mp3 或 flac/);
  assert.match(String(referenceAudioProblem({ name: 'ref.wav', duration: 30.5 })), /30 秒/);
  assert.match(String(referenceAudioProblem({ name: 'ref.wav', duration: Number.NaN })), /时长/);
});

test('seed audio: an HTTP status is grouped the way the interface shows it', () => {
  assert.equal(errorKindOfStatus(401), 'auth');
  assert.equal(errorKindOfStatus(403), 'auth');
  assert.equal(errorKindOfStatus(402), 'quota');
  assert.equal(errorKindOfStatus(429), 'quota');
  assert.equal(errorKindOfStatus(422), 'moderation');
  assert.equal(errorKindOfStatus(451), 'moderation');
  assert.equal(errorKindOfStatus(408), 'timeout');
  assert.equal(errorKindOfStatus(504), 'timeout');
  assert.equal(errorKindOfStatus(500), 'service');
  assert.equal(errorKindOfStatus(503), 'service');
  assert.equal(errorKindOfStatus(400), 'unknown');
});

test('seed audio: only a network failure or a server error is tried again', () => {
  assert.equal(isRetryable(new SeedAudioError('network', 'x')), true);
  assert.equal(isRetryable(new SeedAudioError('service', 'x')), true);
  assert.equal(isRetryable(new SeedAudioError('timeout', 'x')), false);
  assert.equal(isRetryable(new SeedAudioError('quota', 'x')), false);
  assert.equal(isRetryable(new SeedAudioError('moderation', 'x')), false);
  assert.equal(isRetryable(new SeedAudioError('auth', 'x')), false);
  assert.equal(isRetryable(new Error('plain')), false);
});

test('seed audio: a content-review refusal and a bad key say the same request would not help', () => {
  assert.equal(new SeedAudioError('moderation', 'x').retryable, false);
  assert.equal(new SeedAudioError('auth', 'x').retryable, false);
  assert.equal(new SeedAudioError('quota', 'x').retryable, true);
});

test('seed audio: a failed call is tried twice more, backing off, and then given up', async () => {
  const { transport, tries } = scripted([
    new SeedAudioError('network', 'socket hang up'),
    new SeedAudioError('service', 'bad gateway', 502),
    made(),
  ]);
  setSeedAudioTransport(transport);
  try {
    const result = await seedAudioRequest('generate', { prompt: 'rain', duration: 5 }, config);
    assert.equal(tries(), 3, 'the first try and two retries');
    assert.equal(result.taskId, 't-1');
  } finally { setSeedAudioTransport(null); }
});

test('seed audio: a third failure is the answer — no fourth try', async () => {
  const { transport, tries } = scripted([new SeedAudioError('service', 'down', 500)]);
  setSeedAudioTransport(transport);
  try {
    await assert.rejects(
      () => seedAudioRequest('generate', { prompt: 'rain', duration: 5 }, config),
      (e: unknown) => e instanceof SeedAudioError && e.kind === 'service',
    );
    assert.equal(tries(), 3);
  } finally { setSeedAudioTransport(null); }
});

test('seed audio: a refusal by content review is never sent again', async () => {
  const { transport, tries } = scripted([new SeedAudioError('moderation', '内容审核未通过', 422)]);
  setSeedAudioTransport(transport);
  try {
    await assert.rejects(
      () => seedAudioRequest('generate', { prompt: 'rain', duration: 5 }, config),
      (e: unknown) => e instanceof SeedAudioError && e.kind === 'moderation' && e.retryable === false,
    );
    assert.equal(tries(), 1);
  } finally { setSeedAudioTransport(null); }
});

test('seed audio: a timeout or a quota refusal is not sent again either', async () => {
  for (const kind of ['timeout', 'quota'] as const) {
    const { transport, tries } = scripted([new SeedAudioError(kind, 'x')]);
    setSeedAudioTransport(transport);
    try {
      await assert.rejects(() => seedAudioRequest('generate', { prompt: 'rain', duration: 5 }, config));
      assert.equal(tries(), 1, `${kind} is not retried`);
    } finally { setSeedAudioTransport(null); }
  }
});

test('seed audio: the backoff doubles for each retry', () => {
  assert.equal(retryDelayMs(1), 500);
  assert.equal(retryDelayMs(2), 1000);
  assert.equal(retryDelayMs(3), 2000);
});

test('seed audio: a cancelled request is not sent again', async () => {
  const { transport, tries } = scripted([new SeedAudioError('network', 'x')]);
  setSeedAudioTransport(transport);
  const controller = new AbortController();
  controller.abort();
  try {
    await assert.rejects(() => seedAudioRequest('generate', { prompt: 'rain', duration: 5 }, config, controller.signal));
    assert.equal(tries(), 0, 'nothing was sent at all');
  } finally { setSeedAudioTransport(null); }
});

test('seed audio: what the service answers is read as the one shape, and a missing duration is refused', () => {
  const result = resultOf({
    taskId: 't-9', audioUrl: 'https://x/a.wav', localPath: 'C:/p/cache/a.wav', duration: 4.5,
    sampleRate: 48000, channels: 1, model: 'seedaudio-1.5', meta: { seed: 7, bpm: 90, loudnessLufs: -15 },
  }, 'fallback');
  assert.deepEqual(result, {
    taskId: 't-9', duration: 4.5, sampleRate: 48000, channels: 1, model: 'seedaudio-1.5',
    audioUrl: 'https://x/a.wav', localPath: 'C:/p/cache/a.wav', meta: { seed: 7, bpm: 90, loudnessLufs: -15 },
  });
  assert.throws(() => resultOf({ taskId: 't' }, 'm'), SeedAudioError);
  assert.throws(() => resultOf(null, 'm'), SeedAudioError);
});

test('seed audio: an answer with no task id or model still has both', () => {
  const result = resultOf({ duration: 1 }, 'seedaudio-1.5');
  assert.match(result.taskId, /^seed-/);
  assert.equal(result.model, 'seedaudio-1.5');
  assert.equal(result.sampleRate, 44100);
  assert.equal(result.channels, 2);
  assert.equal(result.meta, undefined);
});

test('seed audio: with no endpoint or key the built-in transport says so instead of looking ready', async () => {
  await assert.rejects(
    () => seedAudioRequest('generate', { prompt: 'rain', duration: 5 }, { endpoint: '', apiKey: '', model: 'm' }),
    (e: unknown) => e instanceof SeedAudioError && e.kind === 'auth' && e.retryable === false,
  );
});
