import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import mozartai from './mozartai.mjs';

const KEY = 'mzk_test_key_0123456789';
/** A fake Mozart AI on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
let server;
let reply = () => [404, {}];
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers, body: Buffer.concat(chunks) };
    seen.push(call);
    const [status, body] = await reply(call);
    if (Buffer.isBuffer(body)) res.writeHead(status, { 'content-type': 'audio/mpeg' }).end(body);
    else res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  process.env.OPENFILM_MOZART_URL = `http://127.0.0.1:${server.address().port}/v1`;
});
after(() => server.close());

const ctx = () => ({ key: KEY, root: '/project', signal: new AbortController().signal, say: () => {}, read: async () => new Uint8Array() });

/** The service as it answers a song: a job, then the settled job, then the song's address. */
const singing = () => {
  reply = (call) => {
    if (call.url.pathname === '/v1/songs') return [202, { job: { id: 'job-1', kind: 'song', status: 'queued', song_ids: [] } }];
    if (call.url.pathname === '/v1/jobs/wait') {
      return [200, { all_settled: true, jobs: [{ id: 'job-1', status: 'succeeded', song_ids: ['song-1', 'song-2'],
        outputs: [{ type: 'audio', song_id: 'song-1', duration_seconds: 93 }] }] }];
    }
    if (call.url.pathname === '/v1/songs/song-1/download') {
      return [200, { url: `http://127.0.0.1:${server.address().port}/file.mp3`, url_expires_at: '2026-12-01T00:00:00Z' }];
    }
    if (call.url.pathname === '/file.mp3') return [200, Buffer.alloc(32000, 1)];
    return [404, {}];
  };
};

test('a song: a job is started, waited for, and the first take lands in the project', async () => {
  singing();
  const result = await mozartai.run('music', { out: 'bed', prompt: 'warm synth pop' }, ctx());
  const started = seen.find((c) => c.url.pathname === '/v1/songs');
  assert.equal(started.headers.authorization, `Bearer ${KEY}`);
  assert.ok(started.headers['idempotency-key'], 'every write carries its own idempotency key');
  assert.deepEqual(JSON.parse(started.body), { prompt: 'warm synth pop', model: 'hans-2' });
  assert.equal(seen.some((c) => c.url.pathname === '/v1/jobs/wait'), true, 'the job is waited for');
  assert.deepEqual(JSON.parse(seen.find((c) => c.url.pathname === '/v1/jobs/wait').body), { job_ids: ['job-1'], until: 'complete', wait_seconds: 25 });
  assert.equal(result.files[0].path, 'assets/audio/music/bed.mp3');
  assert.equal(result.files[0].bytes.length, 32000);
  assert.equal(result.index[0].dur, 93, 'the length the service says the song has');
  assert.deepEqual(result.index[0].from, { mode: 'generate', prompt: 'warm synth pop', provider: 'mozartai', model: 'hans-2' });
  assert.match(result.receipt.notes.join(' '), /made 2 takes/);
  assert.equal(result.cost.note, 'billed by Mozart AI to your key');
});

test('without vocals or with words, and the style folded into the prompt', async () => {
  singing();
  await mozartai.run('music', { out: 'a', prompt: 'lo-fi piano', instrumental: true }, ctx());
  const started = seen.filter((c) => c.url.pathname === '/v1/songs').at(-1);
  assert.deepEqual(JSON.parse(started.body), { prompt: 'lo-fi piano', model: 'hans-2', instrumental: true });
  await mozartai.run('music', { out: 'b', prompt: 'a chorus', lyrics: '[Verse]\nwe go', style: '90s eurodance' }, ctx());
  const second = seen.filter((c) => c.url.pathname === '/v1/songs').at(-1);
  assert.deepEqual(JSON.parse(second.body), { prompt: 'a chorus (90s eurodance)', model: 'hans-2', lyrics: '[Verse]\nwe go' });
  await assert.rejects(mozartai.run('music', { out: 'c', prompt: 'x', instrumental: true, lyrics: 'y' }, ctx()), /cannot both be given/);
});

test('the length asked is not sent: the model makes songs of its own length, and says so', async () => {
  singing();
  const result = await mozartai.run('music', { out: 'bed', prompt: 'calm', sec: 30 }, ctx());
  const started = seen.filter((c) => c.url.pathname === '/v1/songs').at(-1);
  assert.equal('duration_seconds' in JSON.parse(started.body), false);
  assert.match(result.receipt.notes.join(' '), /of its own length/);
});

test('a failed job says what the service said; no credits left is a balance problem', async () => {
  reply = (call) => {
    if (call.url.pathname === '/v1/songs') return [202, { job: { id: 'job-1', status: 'queued' } }];
    return [200, { all_settled: true, jobs: [{ id: 'job-1', status: 'failed', error: { code: 'X', message: 'the model was busy' } }] }];
  };
  await assert.rejects(mozartai.run('music', { out: 'x', prompt: 'y' }, ctx()), /the model was busy/);
  reply = () => [402, { error: { type: 'insufficient_credits', code: 'INSUFFICIENT_CREDITS', message: 'Insufficient credits.' } }];
  await assert.rejects(mozartai.run('music', { out: 'x', prompt: 'y' }, ctx()), (e) => e.code === 'balance' && /doesn't have enough balance/.test(e.message));
  reply = () => [401, { error: { type: 'authentication', code: 'PUBLIC_API_CREDENTIALS_MISSING', message: 'Send an API key.' } }];
  await assert.rejects(mozartai.run('music', { out: 'x', prompt: 'y' }, ctx()), /did not accept your key/);
});

test('a key that is not a Mozart AI key is refused where it is pasted', () => {
  assert.throws(() => mozartai.checkKey('xi-something'), /starts with mzk_/);
  assert.doesNotThrow(() => mozartai.checkKey(KEY));
});
