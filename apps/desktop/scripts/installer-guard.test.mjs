import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * installer.nsh 静态守卫（2026-11-18 P0-2 定位变更后）。
 *
 * 安装包不再检测、读取、清理上游 OpenFilm。本守卫确认旧态识别代码没回来、
 * 本产品自己的卸载项标识还在，且文件仍是 electron-builder 接入的 NSIS include。
 * 运行时行为不在本文件验证范围（原 G-2 假旧态脚本已停用）。
 */

const DESKTOP = join(import.meta.dirname, '..');
const NSH = join(DESKTOP, 'scripts', 'installer.nsh');

const nsh = readFileSync(NSH, 'utf8');

test('the installer no longer detects or removes the upstream OpenFilm install', () => {
  for (const marker of [
    'dev.openfilm.desktop',
    'G2_OLD_NAME',
    'G2_UNINSTALL_BASE',
    'g2TryLegacy',
    'g2FindOldUninstaller',
    'g2FindOwnEntry',
    'g2ScanForOld',
    'g2RemoveLegacyInstall',
    'g2CopyUninstaller',
    'g2RunInPlace',
    '$PLUGINSDIR\\g2-old-uninstaller.exe',
  ]) {
    assert.ok(!nsh.includes(marker), `the installer still references the upstream cleanup: ${marker}`);
  }
  assert.ok(!/!macro\s+customInit/.test(nsh), 'the installer still wires a customInit hook');
  assert.ok(!/ReadRegStr|EnumRegKey|DeleteRegKey/.test(nsh), 'the installer still touches the Uninstall registry keys');
});

test('the installer keeps our own uninstall entry identifier', () => {
  assert.ok(nsh.includes('dev.hhai.studio'), 'our own app id / uninstall entry is missing from the installer');
});

test('the installer never writes to the registry and never deletes the person\'s data', () => {
  assert.ok(!/RMDir\s+"?\$APPDATA/i.test(nsh), 'the installer must not remove the person\'s app data');
  assert.ok(!/RMDir\s+"?\$USERPROFILE/i.test(nsh), 'the installer must not remove the person\'s home folder');
  assert.ok(!/Delete\s+"?\$DOCUMENTS/i.test(nsh), 'the installer must not remove the person\'s documents');
});

test('the installer is a NSIS include that electron-builder wires in', () => {
  const releaseSource = readFileSync(join(DESKTOP, 'scripts', 'release.mjs'), 'utf8');
  assert.ok(/include:\s*join\(desktop, 'scripts', 'installer\.nsh'\)/.test(releaseSource), 'release.mjs does not include the installer');
  /* the whole file stays out of the uninstaller pass: electron-builder takes
     every NSIS warning as an error, and the functions would be unreferenced */
  assert.ok(/!ifndef BUILD_UNINSTALLER/.test(nsh), 'the installer is not kept out of the uninstaller build');
});
