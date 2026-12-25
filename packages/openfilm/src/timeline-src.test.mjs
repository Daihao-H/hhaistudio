import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from './film-doc.mjs';
import { open } from './shared.mjs';

function removeTemp(dir) {
  for (let attempt = 0; ; attempt++) {
    try { rmSync(dir, { recursive: true, force: true }); return; }
    catch (error) {
      if ((error.code !== 'EPERM' && error.code !== 'EBUSY') || attempt === 19) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

function silence(seconds) {
  const data = Math.round(8000 * seconds) * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + data, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(data, 40);
  return wav;
}

test('load() resolves beside-assets src without mutating row, and keeps() uses the exact same key on edit', () => {
  const source = readFileSync(new URL('./timeline.mjs', import.meta.url), 'utf8');
  const loadBody = /async function load\(row, track, ti, el\) \{[\s\S]*?\n\}/.exec(source)?.[0] ?? '';
  assert.ok(loadBody, 'load body found');
  assert.equal(/row\.src\s*=/.test(loadBody), false, 'load never writes row.src');
  assert.match(loadBody, /resolveTimelineSrc\(row\.src\)/, 'load resolves src through the shared helper');
  assert.match(source, /c\.src === src && c\.kind === kindOf\(row\)/, 'kept compares against the resolved src key');
});

test('an absolute-path clip mapped to assets/ keeps its node, state and mixed file across in-place edits', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-src-keep-'));
  const external = mkdtempSync(join(tmpdir(), 'of-src-lib-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'assets', 'imported.wav'), silence(4));
    writeFileSync(join(dir, 'plain.wav'), silence(4));
    writeFileSync(join(external, 'imported.wav'), silence(4));
    const absoluteSrc = join(external, 'imported.wav');
    assert.ok(existsSync(absoluteSrc) && /^(?:[a-zA-Z]:[\\/]|\\\\)/.test(absoluteSrc), 'an absolute path src');
    const value = { stage: { w: 320, h: 180 }, tracks: [{ clips: [
      { id: 'abs', src: absoluteSrc, time: [0, 4], volume: 0.6 },
      { id: 'rel', src: 'plain.wav', time: [0, 4] },
    ] }] };
    writeFileSync(join(dir, 'film.html'), filmHtml(value));
    const s = await open(dir);
    try {
      await s.film.seek(1);
      const before = await s.film.page.evaluate(() => {
        const records = window.__filmEditor.stage.clips();
        window.__savedRecords = records.map((c) => ({ record: c, node: c.node, state: { hits: 7 } }));
        window.__savedRecords[0].node.dataset.customState = 'untouched';
        return {
          rowSrcs: records.map((c) => c.row?.src),
          sounds: window.__filmSounds().map((s) => s.src),
        };
      });
      assert.equal(before.rowSrcs[0], 'assets/imported.wav', 'runtime row points at the readable assets/ copy');

      const next = structuredClone(value);
      next.tracks[0].clips[0].volume = 0.25;
      next.tracks[0].clips[1].volume = 0.4;
      assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), next), true);

      const after = await s.film.page.evaluate(() => {
        const records = window.__filmEditor.stage.clips();
        return {
          sameRecords: records.map((c, i) => c === window.__savedRecords[i]?.record),
          sameNodes: records.map((c, i) => c.node === window.__savedRecords[i]?.node),
          customState: records[0].node.dataset.customState ?? null,
          rowSrcs: records.map((c) => c.row?.src),
          volumes: records.map((c) => c.volume),
          sounds: window.__filmSounds().map((s) => s.src),
        };
      });
      assert.deepEqual(after.sameRecords, [true, true], 'neither clip record was rebuilt by an unrelated edit');
      assert.deepEqual(after.sameNodes, [true, true], 'neither element was recreated (selection / local state survive)');
      assert.equal(after.customState, 'untouched', 'state attached to the element survived');
      assert.deepEqual(after.rowSrcs, ['assets/imported.wav', 'plain.wav'], 'settle kept the resolved src on c.row');
      assert.deepEqual(after.volumes, [0.25, 0.4], 'the edit itself still took effect');
      assert.ok(after.sounds[0].endsWith('/assets/imported.wav'), `sound still mixed from assets copy: ${after.sounds[0]}`);
      assert.equal(next.tracks[0].clips[0].src, absoluteSrc, 'caller\'s next value is not rewritten either');
    } finally { await s.close(); }
  } finally { removeTemp(dir); removeTemp(external); }
});
