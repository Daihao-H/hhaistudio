import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { libraryProjects, migrate, report } from './migrate-library.mjs';

/** A library with a few projects in it: each a folder with a film and an id of its own. */
function makeLibrary(root, names) {
  mkdirSync(root, { recursive: true });
  for (const [name, id] of names) {
    mkdirSync(join(root, name, '.film'), { recursive: true });
    writeFileSync(join(root, name, 'film.html'), `<html>${name}</html>`);
    writeFileSync(join(root, name, '.film', 'id'), `${id}\n`);
  }
  return root;
}

const scratch = () => mkdtempSync(join(tmpdir(), 'hhai-migrate-'));

test('the projects of the upstream library are copied into the new one, and the source is left as it was', () => {
  const root = scratch();
  const from = makeLibrary(join(root, 'old'), [['One', 'id-one'], ['Two', 'id-two']]);
  const to = join(root, 'new');
  const result = migrate({ from, to });
  assert.deepEqual(result.copied, ['One', 'Two']);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(libraryProjects(to).map((p) => p.split(/[\\/]/).pop()), ['One', 'Two']);
  assert.equal(readFileSync(join(from, 'One', 'film.html'), 'utf8'), '<html>One</html>', 'the source is untouched');
  assert.ok(existsSync(join(from, 'Two', '.film', 'id')), 'the source keeps its ids');
});

test('running it again copies nothing: the same library, twice over, is the same', () => {
  const root = scratch();
  const from = makeLibrary(join(root, 'old'), [['One', 'id-one']]);
  const to = join(root, 'new');
  migrate({ from, to });
  const again = migrate({ from, to });
  assert.deepEqual(again.copied, []);
  assert.deepEqual(again.skipped, ['One']);
  assert.deepEqual(libraryProjects(to).length, 1);
});

test('a folder of the same name in the new library is never overwritten: the project takes another name', () => {
  const root = scratch();
  const from = makeLibrary(join(root, 'old'), [['One', 'id-one']]);
  const to = makeLibrary(join(root, 'new'), [['One', 'id-other']]);
  const result = migrate({ from, to });
  assert.deepEqual(result.copied, ['One']);
  assert.deepEqual(result.renamed, [{ from: 'One', to: 'One 2' }]);
  assert.equal(readFileSync(join(to, 'One', '.film', 'id'), 'utf8').trim(), 'id-other', 'the one that was there is untouched');
  assert.equal(readFileSync(join(to, 'One 2', '.film', 'id'), 'utf8').trim(), 'id-one');
});

test('the same project under another name is recognised by its id, and not copied twice', () => {
  const root = scratch();
  const from = makeLibrary(join(root, 'old'), [['Renamed', 'id-one']]);
  const to = makeLibrary(join(root, 'new'), [['One', 'id-one']]);
  const result = migrate({ from, to });
  assert.deepEqual(result.copied, []);
  assert.deepEqual(result.skipped, ['Renamed']);
  assert.deepEqual(libraryProjects(to).length, 1);
});

test('a dry run says what would happen and changes nothing', () => {
  const root = scratch();
  const from = makeLibrary(join(root, 'old'), [['One', 'id-one']]);
  const to = join(root, 'new');
  const result = migrate({ from, to, dryRun: true });
  assert.deepEqual(result.copied, ['One']);
  assert.deepEqual(libraryProjects(to), [], 'nothing was copied');
  assert.ok(report(result, { dryRun: true }).some((l) => l.includes('would be copied')));
});

test('a library that is not there is not an error: nothing to migrate', () => {
  const root = scratch();
  const result = migrate({ from: join(root, 'nowhere'), to: join(root, 'new') });
  assert.deepEqual(result.copied, []);
  assert.deepEqual(result.failed, []);
});

test('a folder without a film is not a project and is left alone', () => {
  const root = scratch();
  const from = join(root, 'old');
  mkdirSync(join(from, 'NotAFilm'), { recursive: true });
  writeFileSync(join(from, 'NotAFilm', 'notes.txt'), 'hello');
  const to = join(root, 'new');
  const result = migrate({ from, to });
  assert.deepEqual(result.copied, []);
  assert.deepEqual(libraryProjects(to), []);
});

test('a project whose name is not in ASCII is copied too', () => {
  /* the copy is done file by file on purpose: fs.cpSync dies with a native crash (0xC0000409) on Windows
     when a path holds a non-ASCII character, and a project named in the person's own language is the rule,
     not the exception */
  const root = scratch();
  const from = makeLibrary(join(root, 'old'), [['未命名', 'id-cjk']]);
  const to = join(root, 'new');
  const result = migrate({ from, to });
  assert.deepEqual(result.copied, ['未命名']);
  assert.deepEqual(result.failed, []);
  assert.equal(readFileSync(join(to, '未命名', '.film', 'id'), 'utf8').trim(), 'id-cjk');
  assert.equal(readFileSync(join(from, '未命名', 'film.html'), 'utf8'), '<html>未命名</html>', 'the source is untouched');
});

test('a folder of the same name that is not a project is left alone: the copy is given another name', () => {
  /* a folder the person made themselves is theirs: nothing in the library is ever deleted to make room for a
     copy, so the copy steps over the name instead of replacing it */
  const root = scratch();
  const from = makeLibrary(join(root, 'old'), [['One', 'id-one']]);
  const to = join(root, 'new');
  mkdirSync(join(to, 'One'), { recursive: true });
  writeFileSync(join(to, 'One', 'notes.txt'), 'the persons own folder');
  const result = migrate({ from, to });
  assert.deepEqual(result.copied, ['One']);
  assert.deepEqual(result.renamed, [{ from: 'One', to: 'One 2' }]);
  assert.equal(readFileSync(join(to, 'One', 'notes.txt'), 'utf8'), 'the persons own folder', 'the folder that was there is untouched');
  assert.ok(existsSync(join(to, 'One 2', 'film.html')), 'the copy landed beside it');
  assert.ok(existsSync(join(to, 'One 2', '.film', 'id')));
});

test('run without --apply it writes nothing: the safe default, like the other migration script', () => {
  const root = scratch();
  const from = makeLibrary(join(root, 'old'), [['One', 'id-one']]);
  const to = join(root, 'new');
  const script = fileURLToPath(new URL('./migrate-library.mjs', import.meta.url));
  const out = execFileSync(process.execPath, [script, '--from', from, '--to', to], { encoding: 'utf8' });
  assert.match(out, /Dry run/, 'it says it is a dry run');
  assert.match(out, /would be copied/, 'it says what would be copied');
  assert.equal(existsSync(to), false, 'nothing was written');
  const applied = execFileSync(process.execPath, [script, '--from', from, '--to', to, '--apply'], { encoding: 'utf8' });
  assert.match(applied, /1 project copied/, 'with --apply it copies');
  assert.ok(existsSync(join(to, 'One', 'film.html')));
});
