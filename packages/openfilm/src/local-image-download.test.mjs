// @ts-check
/**
 * The shared download (src/local-image-download.mjs) when a line lies: the first server answers with a complete file
 * that does not match the pinned sha256, and the second has the real one. The bad copy is thrown away and the next line
 * is asked from the start — the point of the mirror list (domestic first, GitHub last).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { downloadToFile } from './local-image-download.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'hhai-dl-'));

/** One server that answers every GET with `body`, counting the range headers it saw. */
function serve(body) {
  /** @type {string[]} */
  const ranges = [];
  const server = createServer((req, res) => {
    ranges.push(String(req.headers.range ?? ''));
    res.writeHead(200, { 'content-length': String(body.length) });
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const at = /** @type {import('node:net').AddressInfo} */ (server.address());
      resolve({ url: `http://127.0.0.1:${at.port}/f.bin`, ranges, close: () => new Promise((done) => server.close(done)) });
    });
  });
}

test('a complete but wrong copy is dropped, and the next line is asked from zero', async () => {
  const good = Buffer.from('the real bytes of the runtime archive, truncated for the test');
  const bad = Buffer.from(good.toString().replace(/./g, (one) => (one === 'a' ? 'b' : 'a')));
  assert.equal(bad.length, good.length);
  const one = await serve(bad);
  const two = await serve(good);
  const dir = scratch();
  const at = join(dir, 'f.bin');
  try {
    await downloadToFile({ urls: [one.url, two.url], at, bytes: good.length, sha256: createHash('sha256').update(good).digest('hex') });
    assert.ok(existsSync(at));
    assert.deepEqual(readFileSync(at), good);
    assert.equal(one.ranges.length, 1);
    assert.equal(two.ranges.length, 1);
    /* 坏的那份被删掉了，没有 .part 残留 */
    assert.equal(existsSync(`${at}.part`), false);
  } finally {
    await one.close();
    await two.close();
  }
});

test('every line broken is one LocalError, and no file is left looking installed', async () => {
  const good = Buffer.from('0123456789');
  const one = await serve(Buffer.from('9999999999'));
  const two = await serve(Buffer.from('8888888888'));
  const dir = scratch();
  const at = join(dir, 'f.bin');
  try {
    await assert.rejects(() => downloadToFile({ urls: [one.url, two.url], at, bytes: good.length, sha256: createHash('sha256').update(good).digest('hex') }));
    assert.equal(existsSync(at), false);
    assert.equal(existsSync(`${at}.part`), false);
  } finally {
    await one.close();
    await two.close();
  }
});
