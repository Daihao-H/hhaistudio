import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { installBundledFonts, planFontInstall, fontDestDir, registryName } from './bundled-fonts.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'hhai-fonts-'));
const digest = (text) => createHash('sha256').update(text).digest('hex');

const FONT = {
  file: 'NotoSansSC-Variable.ttf',
  sha256: digest('font-body'),
  bytes: 9,
  family: 'Noto Sans SC',
  full: 'Noto Sans SC',
  style: 'Regular',
};

/** 一个假的 <resources>/fonts：manifest.json 加上几个字体文件的字节。 */
function pack(fonts) {
  const root = dir();
  const at = join(root, 'fonts');
  mkdirSync(at, { recursive: true });
  for (const font of fonts) writeFileSync(join(at, font.file), 'font-body');
  writeFileSync(join(at, 'manifest.json'), JSON.stringify({ version: 1, fonts }));
  return { root, at };
}

test('plan: 记着装过、文件也在 → 跳过', () => {
  const destDir = join(dir(), 'Fonts');
  const plan = planFontInstall({ fonts: [FONT], destDir, installed: { [FONT.file]: { sha256: FONT.sha256 } }, exists: () => true });
  assert.deepEqual(plan.kept, [FONT.file]);
  assert.equal(plan.copies.length, 0);
});

test('plan: 记着装过、文件被删 → 重装', () => {
  const destDir = join(dir(), 'Fonts');
  const plan = planFontInstall({ fonts: [FONT], destDir, installed: { [FONT.file]: { sha256: FONT.sha256 } }, exists: () => false });
  assert.equal(plan.kept.length, 0);
  assert.equal(plan.copies.length, 1);
  assert.equal(plan.copies[0].to, join(destDir, FONT.file));
});

test('plan: 哈希变了（新版本字体）→ 重装那一条', () => {
  const destDir = join(dir(), 'Fonts');
  const plan = planFontInstall({ fonts: [FONT], destDir, installed: { [FONT.file]: { sha256: 'old' } }, exists: () => true });
  assert.equal(plan.copies.length, 1);
});

test('registryName: 按扩展名写 TrueType / OpenType，没全名时用家族名', () => {
  assert.equal(registryName(FONT), 'Noto Sans SC (TrueType)');
  assert.equal(registryName({ file: 'a.otf', family: 'Anton', full: 'Anton' }), 'Anton (OpenType)');
  assert.equal(registryName({ file: 'b.ttf', family: '霞鹜文楷', full: null }), '霞鹜文楷 (TrueType)');
});

test('fontDestDir: 三个平台各自的用户字体目录', () => {
  assert.match(fontDestDir('win32'), /Microsoft[\\/]Windows[\\/]Fonts$/);
  assert.match(fontDestDir('darwin'), /Library[\\/]Fonts$/);
  assert.match(fontDestDir('linux'), /fonts$/);
});

test('installBundledFonts: 装一次、记一笔，第二次就跳过', async () => {
  const { root } = pack([FONT]);
  const dataDir = dir();
  const lines = [];
  const first = await installBundledFonts({ resources: root, dataDir, platform: 'linux', log: (line) => lines.push(line) });
  assert.equal(first.state, 'installed');
  assert.equal(first.copied, 1);
  assert.ok(existsSync(join(first.dir, FONT.file)));
  const marker = JSON.parse(readFileSync(join(dataDir, 'fonts-installed.json'), 'utf8'));
  assert.equal(marker.files[FONT.file].sha256, FONT.sha256);

  const second = await installBundledFonts({ resources: root, dataDir, platform: 'linux', log: (line) => lines.push(line) });
  assert.equal(second.state, 'ready');
  assert.equal(second.kept, 1);
});

test('installBundledFonts: 文件被删掉后补回来', async () => {
  const { root } = pack([FONT]);
  const dataDir = dir();
  const first = await installBundledFonts({ resources: root, dataDir, platform: 'linux' });
  rmSync(join(first.dir, FONT.file));
  const again = await installBundledFonts({ resources: root, dataDir, platform: 'linux' });
  assert.equal(again.state, 'installed');
  assert.ok(existsSync(join(again.dir, FONT.file)));
});

test('installBundledFonts: 包外大小不对的旧文件按缺失处理（重新复制）', async () => {
  const { root } = pack([FONT]);
  const dataDir = dir();
  const first = await installBundledFonts({ resources: root, dataDir, platform: 'linux' });
  /* 截断：比清单里的字节数短（同一长度的坏文件只看大小是查不出的，那一层由清单的 sha256 兜） */
  writeFileSync(join(first.dir, FONT.file), 'trunc');
  const again = await installBundledFonts({ resources: root, dataDir, platform: 'linux' });
  assert.equal(again.state, 'installed');
  assert.equal(readFileSync(join(again.dir, FONT.file), 'utf8'), 'font-body');
});

test('installBundledFonts: 没带字体（开发时的旧目录）→ absent，不报错', async () => {
  const empty = dir();
  const result = await installBundledFonts({ resources: empty, dataDir: dir(), platform: 'linux' });
  assert.equal(result.state, 'absent');
});

test('installBundledFonts: 包里缺 manifest 说的文件 → failed，但不抛', async () => {
  const { root } = pack([]);
  writeFileSync(join(root, 'fonts', 'manifest.json'), JSON.stringify({ version: 1, fonts: [FONT] }));
  const lines = [];
  const result = await installBundledFonts({ resources: root, dataDir: dir(), platform: 'linux', log: (line) => lines.push(line) });
  assert.equal(result.state, 'failed');
  assert.match(result.message, /字体不在包里/);
  assert.match(lines.join(''), /fonts: not installed/);
});

test('installBundledFonts: 其中一个字体缺失只跳过它，后面的照装、marker 记下已装的', async () => {
  const GOOD = { ...FONT, file: 'GoodFont.ttf' };
  const { root } = pack([GOOD]);
  const manifest = { version: 1, fonts: [{ ...FONT, file: 'Missing.ttf' }, GOOD] };
  const dataDir = dir();
  const lines = [];
  const result = await installBundledFonts({ resources: root, dataDir, platform: 'linux', manifest, log: (l) => lines.push(l) });
  assert.equal(result.state, 'installed');
  assert.equal(result.copied, 1);
  assert.equal(result.failed, 1);
  const marker = JSON.parse(readFileSync(join(dataDir, 'fonts-installed.json'), 'utf8'));
  assert.equal(marker.files['GoodFont.ttf'].sha256, GOOD.sha256);
  assert.equal(marker.files['Missing.ttf'], undefined);
});
