import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get } from 'node:http';
import { test } from 'node:test';

import { createFeedServer } from './feed-server.mjs';

function rawGet(port, path) {
  return new Promise((resolve, reject) => {
    const req = get({ hostname: '127.0.0.1', port, path }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
  });
}

test('feed-server：非法百分号编码路径回 400，服务不崩且后续请求正常', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhai-feed-srv-'));
  const installer = 'HHAI-Studio-v1.2.3-setup.exe';
  writeFileSync(join(dir, installer), 'MZfake');
  const server = createFeedServer({ dir, version: '1.2.3', installer, sha512: 'QUJD', log: () => {} });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const { port } = server.address();
    const bad = await rawGet(port, '/%E0%A4%A');
    assert.equal(bad.status, 400);
    assert.equal(bad.body, 'bad request');
    const ok = await rawGet(port, '/latest.yml');
    assert.equal(ok.status, 200);
    assert.match(ok.body, /version: 1\.2\.3/);
    const traversal = await rawGet(port, '/..%2fpackage.json');
    assert.equal(traversal.status, 404, '解码后的路径穿越仍被拒');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
