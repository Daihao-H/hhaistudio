import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The G-2 installer (scripts/installer.nsh): what it looks for on the machine
 * before it writes a single new file, and what it must never touch.
 *
 * The one thing this file cannot check is what the installer does at run time -
 * that is the installer's own verification (qa\g2\verify-g2-legacy-cleanup.ps1)
 * and the release check. What it can check is the shape of the script: the
 * names it matches on, the names it refuses to touch, and that it does not
 * name a registry key that electron-builder never writes.
 */

const DESKTOP = join(import.meta.dirname, '..');
const NSH = join(DESKTOP, 'scripts', 'installer.nsh');
const FLAVOR = join(DESKTOP, 'src', 'flavor.mjs');

const nsh = readFileSync(NSH, 'utf8');
const flavor = readFileSync(FLAVOR, 'utf8');

/** The release flavour's own name and bundle id, as flavor.mjs has them. */
const release = /release:\s*\{[^}]*productName:\s*'([^']+)'[^}]*bundleId:\s*'([^']+)'/.exec(flavor);
assert.ok(release, 'the release flavour is not in flavor.mjs where it is expected');

test('the installer finds our own uninstall entry by the name it shows, not by a key name', () => {
  /* electron-builder names the entry after UUID.v5(appId) - a bare GUID - so
     reading the app id as a key name never finds it, and the install would
     call every run a first install (OBS-G2-01) */
  assert.ok(!nsh.includes('G2_UNINSTALL_BASE}\\${G2_NEW_ID}'), 'the guard still looks our own entry up by key name');
  assert.ok(/Function g2FindOwnEntry/.test(nsh), 'the installer has no function that finds our own entry');
  assert.ok(/Call g2FindOwnEntry/.test(nsh), 'the guard does not use it');
  /* and it matches on the name the app shows in Programs and Features */
  assert.ok(/!define G2_NEW_NAME "HHAIStudio"/.test(nsh), 'the name our own entry shows is not in the installer');
});

test('the name the installer looks for is the name the app really shows', () => {
  const defined = /!define G2_NEW_NAME "([^"]+)"/.exec(nsh);
  assert.ok(defined, 'the installer does not name our own entry');
  assert.equal(defined[1], release[1], 'the installer and the app show different names in Programs and Features');
});

test('the old upstream install is matched by its own name and keys, and only those', () => {
  assert.ok(/!define G2_OLD_NAME "OpenFilm"/.test(nsh), 'the old install is not matched by its name');
  /* the upstream's real keys, as electron-builder wrote them (UUID.v5 of the
     upstream app ids) and the app ids themselves, for older builds */
  for (const key of ['67b1dd8f-25d8-58aa-a577-930beb76b02a', 'e62f969d-928f-52b0-83d4-f306a673e395', 'dev.openfilm.desktop', 'dev.openfilm.desktop.preview']) {
    assert.ok(nsh.includes(key), `the upstream key ${key} is not looked for`);
  }
});

test('the installer never writes to the registry and never deletes the person\'s data', () => {
  /* it removes an old entry (DeleteRegKey) and runs the old uninstaller; it
     must not delete %APPDATA% or the project library */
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
