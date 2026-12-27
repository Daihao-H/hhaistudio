// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchEngineSource, patchAceWarmupRuntimes } from './patches/ace-warmup.mjs';

const VENDOR_SAMPLE = [
  'import json',
  'import os',
  'from pathlib import Path',
  'from .timeline import CONTEXT, FRAME_RATE, HOP, SAMPLES_PER_FRAME, WINDOW_FRAMES',
  '',
  'class Engine:',
  '    def warmup(self):',
  '            preset = 1',
  '            frames = WINDOW_FRAMES + HOP if self.args.fixed_window else WINDOW_FRAMES',
  '            options = validate_options(',
  '                dict(',
  '                    preset,',
  '                    duration=frames / FRAME_RATE,',
  '                    fixed_window=self.args.fixed_window,',
  '                )',
  '            )',
  '',
  '    def check_warmup(self, session):',
  '        """The models are ready only after the warm-up song produced both expected windows."""',
  '        expected = (',
  '            [(0, WINDOW_FRAMES)],',
  '        )',
  '        if not expected:',
  '            raise RuntimeError("bad warmup")',
  '',
].join('\n');

test('patchEngineSource: vendor → v2, idempotent on second run, preserves CRLF and 0=vendor fallback', () => {
  const crlf = VENDOR_SAMPLE.replace(/\n/g, '\r\n');
  const r1 = patchEngineSource(crlf);
  assert.equal(r1.changed, true);
  assert.ok(r1.text.includes('\r\n'), 'CRLF line endings preserved');
  assert.equal(/[^\r]\n/.test(r1.text), false, 'no bare LF introduced');
  assert.ok(r1.text.includes('def hhai_warmup_seconds():'));
  assert.ok(r1.text.includes('return value if 0 < value < 600 else 0.0'), '0 or out-of-range falls back to vendor full warmup');
  assert.ok(r1.text.includes('frames = max(32, int(round(warm_seconds * FRAME_RATE)))'));
  assert.ok(r1.text.includes('max_duration=frames / FRAME_RATE,'));
  assert.ok(r1.text.includes('bpm=120,'));
  assert.ok(r1.text.includes('if session.status == "complete" and decoded:'));

  const r2 = patchEngineSource(r1.text);
  assert.equal(r2.changed, false);
  assert.equal(r2.text, r1.text, 'strictly idempotent');
});

test('patchEngineSource: upgrades v1 floor (HOP+64) and missing max_duration to v2', () => {
  const v1 = patchEngineSource(VENDOR_SAMPLE).text
    .replace('frames = max(32, int(round(warm_seconds * FRAME_RATE)))  # HHAI warmup v2: real short window, not HOP+64 floor',
      'frames = max(HOP + 64, int(round(warm_seconds * FRAME_RATE)))')
    .replace('                    max_duration=frames / FRAME_RATE,\n                    bpm=120,  # HHAI warmup v2\n', '');
  assert.ok(v1.includes('HOP + 64'));
  const v2 = patchEngineSource(v1);
  assert.equal(v2.changed, true);
  assert.equal(v2.text.includes('HOP + 64'), false);
  assert.ok(v2.text.includes('max(32, int(round(warm_seconds * FRAME_RATE)))'));
  assert.ok(v2.text.includes('max_duration=frames / FRAME_RATE,'));
});

test('patchAceWarmupRuntimes: scans dynamic hash dirs in both roots, isolates broken anchors without corrupting files', () => {
  const base = mkdtempSync(join(tmpdir(), 'hh-warmup-patch-'));
  try {
    const folder = join(base, 'ACE');
    const aceHomeDir = join(base, 'local-ace');
    const p1 = join(folder, 'runtime', 'hashAAA', 'src', 'acemusic', 'engine.py');
    const p2 = join(aceHomeDir, 'runtime', 'hashBBB', 'src', 'acemusic', 'engine.py');
    const bad = join(aceHomeDir, 'runtime', 'hashBroken', 'src', 'acemusic', 'engine.py');
    for (const f of [p1, p2]) { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, VENDOR_SAMPLE, 'utf8'); }
    mkdirSync(join(bad, '..'), { recursive: true });
    writeFileSync(bad, 'print("totally different vendor version")\n', 'utf8');

    const r = patchAceWarmupRuntimes({ folder, aceHomeDir });
    assert.equal(r.seen, 3);
    assert.equal(r.patched.length, 2);
    assert.equal(r.errors.length, 1, 'broken anchor reported as error, not thrown');
    assert.equal(readFileSync(bad, 'utf8'), 'print("totally different vendor version")\n', 'broken file left untouched');

    const r2 = patchAceWarmupRuntimes({ folder, aceHomeDir });
    assert.equal(r2.patched.length, 0, 'second run patches nothing');
  } finally { rmSync(base, { recursive: true, force: true }); }
});
