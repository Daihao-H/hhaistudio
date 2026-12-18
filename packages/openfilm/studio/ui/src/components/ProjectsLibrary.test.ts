/**
 * A new project is made where the library is: one folder, the default place, no questions.
 *
 * The old flow opened a dialog for a name and a storage place before anything was written. A project *is* a folder
 * in the library now, so the place is wherever the library is standing, the name comes from the server's own
 * "Untitled 2, 3…" chain, and moving the folder later moves the whole project with it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { ja } from '../i18n/ja.ts';
import { ko } from '../i18n/ko.ts';
import { zhCN } from '../i18n/zh-CN.ts';

const library = readFileSync(new URL('./ProjectsLibrary.tsx', import.meta.url), 'utf8');

test('a new project is written straight into the library, with no name-and-place dialog', () => {
  /* no dialog, and nothing left of the two fields it carried */
  assert.doesNotMatch(library, /newAsk/, 'no pending-name state');
  assert.doesNotMatch(library, /data-new-project-name/, 'no name field');
  assert.doesNotMatch(library, /data-new-project-folder/, 'no place field');
  /* the button makes the project where the library stands (a folder, or the root when none is open) */
  assert.match(library, /function askNewProject\(folderId: string \| null\) \{\s*void createProject\(folderId\);/);
  assert.match(library, /newProjectIn\(folderId, \{ create: \(\) => api\.newProject\(t\('project\.untitled'\)/);
});

test('the default place is the library root and follows the project: nothing is asked, nothing is pinned', () => {
  /* a project is a folder of its own: the server names it "Untitled", "Untitled 2"… and the folder moves as a whole */
  assert.match(library, /move: folderApi\.move/);
  /* a failed write is offered again on the same folder, never on a second place to choose */
  const retries = [...library.matchAll(/createProject\(pending\.folderId\)/g)];
  assert.equal(retries.length, 2, 'a retry and the storage-move rebuild keep the folder');
});

test('the words of the quiet path are in every language', () => {
  const tables = { en, es, ja, ko, zhCN };
  for (const [name, table] of Object.entries(tables)) {
    assert.equal(typeof table.project?.untitled, 'string', `${name} can name an untitled project`);
  }
});

